/*
 * G-code builder for the lathe pages. Like shared/toolpath/program.js it writes the program text and
 * records every move the control makes, so the preview can play it back and the time calculator can
 * time it. No DOM access here, so it also loads in Node.
 *
 * Positions are given as { X, Z } with X the RADIUS (distance from the spindle centre line), which
 * is also what LinuxCNC reports. The G-code is written in diameter mode (G7), so X words are twice
 * that. Feeds are per revolution (G95); the time of each move follows the spindle speed, which under
 * constant surface speed (G96) changes with X.
 *
 * Moves: { line, kind, X, Y: 0, Z, dt, feat, done, arc? } as on the milling pages, so the shared engine
 * plays them back. arc: { plane: 'xz', cx, cz, r, a0, turn } with angles measured from +Z toward +X
 * (positive = G3 in G18).
 */
import { fmt } from '../toolpath/program.js';

export { fmt };

/**
 * p: { rapidRate, feedOverride } from the time calculator.
 * spindle: { mode: 'rpm', rpm } or { mode: 'css', vc (m/min), max (rpm) }; change it later with b.spindle().
 */
export function createLatheProgram(p, spindle) {
  const lines = [], moves = [];
  const time = {}, dist = {};
  const feedScale = p.feedOverride / 100;
  let pos = { X: undefined, Z: undefined };
  let txt = {}, feedWord = null, sp = spindle;

  const b = { phase: 'cut', feat: -1, done: 0 };

  function add(bucket, minutes, len) {
    time[bucket] = (time[bucket] || 0) + minutes;
    dist[bucket] = (dist[bucket] || 0) + len;
  }
  const known = (q) => q.X !== undefined && q.Z !== undefined;
  const resolve = (t) => ({ X: t.X !== undefined ? t.X : pos.X, Z: t.Z !== undefined ? t.Z : pos.Z });

  /** Spindle speed at radius r. */
  function rpmAt(r) {
    if (sp.mode !== 'css') return sp.rpm;
    const rr = Math.max(Math.abs(r), 1e-3);
    return Math.min(sp.max, sp.vc * 1000 / (2 * Math.PI * rr));
  }
  b.rpmAt = rpmAt;

  // Minutes for a feed move of F mm/rev along points rs (radii at equal steps) covering len mm.
  function feedMinutes(len, F, r0, r1, noOverride) {
    if (!(len > 0)) return 0;
    let inv = 0;
    const n = sp.mode === 'css' && Math.abs(r1 - r0) > 1e-6 ? 12 : 1;
    for (let i = 0; i < n; i++) inv += 1 / rpmAt(r0 + (r1 - r0) * (i + 0.5) / n);
    return len * inv / n / (F * (noOverride ? 1 : feedScale));
  }

  function kindOf(F) {
    if (!F) return 'rapid';
    return b.phase === 'move' ? 'move' : b.phase === 'finish' ? 'finish' : 'cut';
  }

  function record(to, F, len, minutes, arc) {
    const kind = kindOf(F);
    if (known(pos)) add(F ? b.phase : 'rapid', minutes, len);
    const m = { line: lines.length, kind, X: to.X, Y: 0, Z: to.Z, dt: known(pos) ? minutes : 0, feat: b.feat, done: b.done, deep: Infinity };
    if (arc) m.arc = arc;
    moves.push(m);
    pos = to;
    return m;
  }

  function words(t, all) {
    const ws = [];
    if (t.X !== undefined) { const s = fmt(2 * t.X, 4); if (all || txt.X !== s) { txt.X = s; ws.push('X' + s); } }
    if (t.Z !== undefined) { const s = fmt(t.Z, 4); if (all || txt.Z !== s) { txt.Z = s; ws.push('Z' + s); } }
    return ws;
  }
  function feedText(F) {
    if (feedWord === F) return '';
    feedWord = F;
    return ' F' + fmt(F, 4).replace(/0+$/, '').replace(/\.$/, '');
  }

  b.raw = (s) => { lines.push(s); };
  b.comment = (s) => { lines.push('(' + String(s).replace(/[()]/g, '') + ')'); };
  b.pos = () => ({ ...pos });
  /** Change the spindle model used for timing (the page writes the G96 / G97 line itself). */
  b.spindle = (s) => { sp = s; };

  b.rapid = (t) => {
    const to = resolve(t), ws = words(t);
    if (!ws.length) return;
    const len = known(pos) ? Math.hypot(to.X - pos.X, to.Z - pos.Z) : 0;
    record(to, 0, len, len / p.rapidRate);
    lines.push('G0 ' + ws.join(' '));
  };

  /** Feed move at F mm/rev. */
  b.line = (t, F) => {
    const to = resolve(t), ws = words(t);
    if (!ws.length) return;
    const len = Math.hypot(to.X - pos.X, to.Z - pos.Z);
    record(to, F, len, feedMinutes(len, F, pos.X, to.X));
    lines.push('G1 ' + ws.join(' ') + feedText(F));
  };

  /**
   * Arc from the current position to `to` about the centre { X, Z }, the short way round (under 180°),
   * written as G2 / G3 with R so diameter mode cannot change its meaning.
   */
  b.arc = (to, centre, F) => {
    const r = Math.hypot(pos.X - centre.X, pos.Z - centre.Z);
    const a0 = Math.atan2(pos.X - centre.X, pos.Z - centre.Z), a1 = Math.atan2(to.X - centre.X, to.Z - centre.Z);
    let turn = a1 - a0;
    while (turn > Math.PI) turn -= 2 * Math.PI;
    while (turn < -Math.PI) turn += 2 * Math.PI;
    if (Math.abs(turn) < 1e-6 || r < 1e-4) { b.line(to, F); return; }
    const ws = words(to, true), len = Math.abs(turn) * r;
    record({ X: to.X, Z: to.Z }, F, len, feedMinutes(len, F, pos.X, to.X), { plane: 'xz', cx: centre.X, cz: centre.Z, r, a0, turn });
    lines.push((turn > 0 ? 'G3 ' : 'G2 ') + ws.join(' ') + ' R' + fmt(r, 4) + feedText(F));
  };

  /**
   * A move the control makes inside a cycle (G76): recorded and timed, but writes no line.
   * F is mm/rev; sync: true for a spindle-synchronised move, which feed override does not touch.
   */
  b.sim = (t, F, sync) => {
    const to = resolve(t);
    const len = known(pos) ? Math.hypot(to.X - pos.X, to.Z - pos.Z) : 0;
    if (known(pos) && len < 1e-9) return;
    record(to, F, len, F ? feedMinutes(len, F, pos.X, to.X, sync) : len / p.rapidRate);
  };

  b.pause = (seconds, bucket) => {
    moves.push({ line: lines.length, kind: 'dwell', X: pos.X, Y: 0, Z: pos.Z, dt: seconds / 60, feat: b.feat, done: b.done, deep: Infinity });
    add(bucket || 'dwell', seconds / 60, 0);
  };

  /** After a cycle the written words and feed are no longer known. */
  b.forget = () => { txt = {}; feedWord = null; };

  b.finish = () => {
    const first = moves.find((m) => known(m)) || { X: 0, Z: 0 };
    let last = { X: first.X, Z: first.Z }, clock = 0;
    const out = moves.map((m, i) => {
      ['X', 'Z'].forEach((k) => { if (m[k] === undefined) m[k] = last[k]; });
      const o = { ...m, i, t0: clock, t1: clock + m.dt };
      last = m; clock += m.dt;
      return o;
    });
    let minutes = 0;
    Object.keys(time).forEach((k) => { minutes += time[k]; });
    return {
      gcode: lines.join('\n') + '\n',
      program: { start: { X: first.X, Y: 0, Z: first.Z }, moves: out, total: clock },
      stats: { lines: lines.length, minutes, time, dist }
    };
  };

  return b;
}
