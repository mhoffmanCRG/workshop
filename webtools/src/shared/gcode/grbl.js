/*
 * Rewrites a LinuxCNC program for stock GRBL 1.1 (a 3-axis mill, or a lathe on X and Z). Plain text
 * in, plain text out, so it works for every generator; no DOM access, so it also loads in Node.
 *
 *   canned drilling cycles  G81 / G82 / G83 / G73 (with G98 / G99) are written out as the G0 / G1 /
 *                           G4 moves LinuxCNC makes for them (interp_cycles.cc): GRBL has no cycles
 *   tool change             T.. M6 becomes M5, a comment and M0 (GRBL has no tool changer)
 *   tool length offset      G43 H.. is left out (GRBL has no tool table; touch off each tool)
 *   lathe                   diameter mode (G7): X is written as the radius, GRBL having no diameter
 *                           mode; feed per revolution (G95): written in mm/min (G94) at the spindle
 *                           speed; constant surface speed (G96 D.. S..): an S word on each feed move
 *                           sets the speed for that move's diameter, up to D; G97 S.. is a plain S
 *   anything else GRBL cannot run (G76 / G33 threading, G33.1 rigid tapping, M19 spindle orient,
 *   a 4th axis, ...) is reported as an error, with what to do about it.
 *
 * Returns { gcode, lineMap, errors, warnings }. lineMap[i] is the line of the new program where line
 * i of the old one starts, so the preview's moves can be pointed at the new lines.
 */
import { fmt } from '../toolpath/program.js';

const SUPPORTED_G = new Set(['0', '1', '2', '3', '4', '10', '17', '18', '19', '20', '21', '28', '28.1', '30', '30.1',
  '38.2', '38.3', '38.4', '38.5', '40', '43.1', '49', '53', '54', '55', '56', '57', '58', '59', '61', '80',
  '90', '91', '91.1', '92', '92.1', '93', '94']);
const SUPPORTED_M = new Set(['0', '1', '2', '3', '4', '5', '7', '8', '9', '30', '56']);
const CYCLES = new Set(['73', '81', '82', '83']);
const AXES = new Set(['X', 'Y', 'Z']);
const BACKOFF = 0.254;     // LinuxCNC's peck back-off (0.010 in): G73 lifts this far, G83 comes back down to it

const LATHE_G = new Set(['7', '8', '95', '96', '97']);    // converted below

const SYNC = 'GRBL cannot keep the tool in step with the spindle, so single-point threading needs LinuxCNC.';
const WHY = {
  G76: ['the threading cycle', SYNC], G33: ['spindle-synchronised motion', SYNC], 'G33.1': ['rigid tapping', 'Pick a drilling cycle instead, or switch the G-code to LinuxCNC.'],
  G41: ['cutter compensation', ''], G42: ['cutter compensation', ''], G64: ['path blending', ''],
  M19: ['spindle orient', 'Untick spindle orient and lock the spindle by hand.']
};

function num(v) { return fmt(v, 4); }

export function toGrbl(gcode) {
  const src = String(gcode || '').replace(/\n$/, '').split('\n');
  const out = [], lineMap = [], errors = [], warnings = [];
  const bad = new Map();                 // unsupported code -> first line number
  const pos = { X: undefined, Y: undefined, Z: undefined };
  let incremental = false;
  let motion = null;                     // '0'..'3', a cycle code, or null after G80
  let cyc = {};                          // sticky cycle words: Z R Q P F
  let retract = 98;                      // G98 is LinuxCNC's default
  let feed = null;
  let expanded = false, toolChange = false, lengthOffset = false;
  // lathe
  let diameter = false, perRev = false, css = null, rpm = 0, lastS = null, fRev = null, lastF = null;
  let usedDiameter = false, usedPerRev = false, usedCss = null;

  // Worth a new S word: a change of more than 2% (GRBL may pause at each), or reaching the limit.
  function newSpeed(s) {
    return lastS === null || Math.abs(s - lastS) > Math.max(10, 0.02 * lastS) || (css && s === Math.round(css.max) && lastS !== s);
  }

  // Spindle speed at radius r: the set speed, or under constant surface speed vc*1000/(2*pi*r) up to the limit.
  function rpmAt(r) {
    if (!css) return rpm;
    const rr = Math.abs(r);
    return rr < 1e-3 ? css.max : Math.min(css.max, css.vc * 1000 / (2 * Math.PI * rr));
  }

  function rapid(t) {
    const ws = [];
    ['X', 'Y', 'Z'].forEach((k) => {
      if (t[k] === undefined || (pos[k] !== undefined && Math.abs(pos[k] - t[k]) < 1e-9)) return;
      ws.push(k + num(t[k]));
      pos[k] = t[k];
    });
    if (ws.length) out.push('G0 ' + ws.join(' '));
  }
  function feedTo(z) {
    out.push('G1 Z' + num(z) + ' F' + fmt(feed, 0));
    pos.Z = z;
  }

  // One hole of a canned cycle at (x, y), as LinuxCNC moves for it.
  function hole(code, x, y) {
    const R = cyc.R, bottom = cyc.Z, Q = cyc.Q;
    let start = pos.Z;
    if (start === undefined || start < R) { rapid({ Z: R }); start = R; }
    const clear = retract === 99 ? R : start;
    rapid({ X: x, Y: y });
    rapid({ Z: R });
    if (code === '83' || code === '73') {
      for (let d = R - Q; d > bottom + 1e-9; d -= Q) {
        feedTo(d);
        if (code === '83') rapid({ Z: R });
        rapid({ Z: d + BACKOFF });
      }
    }
    feedTo(bottom);
    if (code === '82' && cyc.P > 0) out.push('G4 P' + fmt(cyc.P, 2));
    rapid({ Z: clear });
    expanded = true;
  }

  src.forEach((text, i) => {
    lineMap[i] = out.length;
    const code = text.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '');
    const words = [];
    code.replace(/([A-Za-z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g, (_, l, v) => { words.push([l.toUpperCase(), v]); return ''; });
    if (!words.length) { out.push(text); return; }       // a comment or a blank line

    const gs = words.filter((w) => w[0] === 'G').map((w) => String(Number(w[1])));
    const ms = words.filter((w) => w[0] === 'M').map((w) => String(Number(w[1])));
    const val = (l) => { const w = words.find((x) => x[0] === l); return w ? Number(w[1]) : undefined; };
    const has = (l) => words.some((x) => x[0] === l);

    gs.forEach((g) => { if (!SUPPORTED_G.has(g) && !CYCLES.has(g) && !LATHE_G.has(g) && g !== '98' && g !== '99' && g !== '43' && !bad.has('G' + g)) bad.set('G' + g, i + 1); });
    ms.forEach((m) => { if (!SUPPORTED_M.has(m) && m !== '6' && !bad.has('M' + m)) bad.set('M' + m, i + 1); });
    words.forEach(([l]) => { if ('ABCUVW'.indexOf(l) >= 0 && !bad.has(l)) bad.set(l, i + 1); });

    if (gs.indexOf('91') >= 0) incremental = true;
    if (gs.indexOf('90') >= 0) incremental = false;
    if (gs.indexOf('98') >= 0) retract = 98;
    if (gs.indexOf('99') >= 0) retract = 99;
    if (has('F')) feed = val('F');

    // tool change: GRBL stops at M0 so the tool can be swapped and touched off by hand
    if (ms.indexOf('6') >= 0) {
      const t = val('T');
      out.push('M5');
      out.push('(Change to tool' + (t !== undefined ? ' ' + t : '') + ', set Z zero for it, then cycle start)');
      out.push('M0');
      toolChange = true;
      return;
    }
    // tool length offset: no tool table on GRBL
    if (gs.indexOf('43') >= 0) {
      lengthOffset = true;
      const rest = words.filter(([l, v]) => !(l === 'G' && String(Number(v)) === '43') && l !== 'H');
      out.push(rest.length ? rest.map(([l, v]) => l + v).join(' ') : '(' + code.trim() + ' left out: GRBL has no tool table)');
      return;
    }

    // lathe modes and spindle speed: GRBL has none of them, so they become plain G94 and S
    if (gs.some((g) => LATHE_G.has(g))) {
      if (gs.indexOf('7') >= 0) { diameter = true; usedDiameter = true; }
      if (gs.indexOf('8') >= 0) diameter = false;
      if (gs.indexOf('95') >= 0) { perRev = true; usedPerRev = true; }
      if (gs.indexOf('94') >= 0) perRev = false;
      const spindleSet = gs.indexOf('96') >= 0 || gs.indexOf('97') >= 0;
      if (gs.indexOf('96') >= 0) { css = { vc: val('S'), max: has('D') ? val('D') : Infinity }; usedCss = css; }
      if (gs.indexOf('97') >= 0) { css = null; if (has('S')) rpm = val('S'); }
      const rest = words.filter(([l, v]) => !(l === 'G' && LATHE_G.has(String(Number(v)))) && l !== 'D' && !(spindleSet && l === 'S'))
        .map(([l, v]) => l + v);
      if (gs.indexOf('95') >= 0 && gs.indexOf('94') < 0) rest.push('G94');
      if (spindleSet && (css || has('S'))) {
        const s = Math.round(rpmAt(pos.X !== undefined ? pos.X : 0));
        rest.push('S' + s);
        lastS = s;
      }
      out.push(rest.length ? rest.join(' ') : '(' + code.trim() + ': nothing for GRBL)');
      if (gs.indexOf('80') >= 0) { motion = null; cyc = {}; }
      return;
    }
    if (has('S')) { rpm = val('S'); lastS = rpm; }

    // lathe moves: X as the radius, feeds in mm/min at the speed for this move, S following the diameter
    const mv0 = gs.find((g) => g === '0' || g === '1' || g === '2' || g === '3');
    if ((diameter || perRev) && (mv0 || (motion && !CYCLES.has(motion) && (has('X') || has('Z'))))) {
      if (mv0) motion = mv0;
      const to = { ...pos };
      const ws = words.filter(([l]) => l !== 'F' && l !== 'S').map(([l, v]) => {
        if (l === 'X' && diameter) { to.X = Number(v) / 2; return 'X' + num(to.X); }
        if (AXES.has(l)) to[l] = Number(v);
        return l + v;
      });
      if (has('F')) fRev = val('F');
      // a straight feed move across diameters under constant surface speed: in steps, each with its
      // own speed (LinuxCNC changes it continuously), so the cutting speed stays close to the set one
      if (css && perRev && fRev && motion === '1' && pos.X !== undefined && Math.abs(to.X - pos.X) > 1e-6) {
        const s0 = rpmAt(pos.X), s1 = rpmAt(to.X);
        const n = Math.min(24, Math.max(1, Math.ceil(Math.abs(Math.log(s1 / s0)) / Math.log(1.08))));
        const from = { ...pos };
        let txt = { X: num(pos.X), Z: pos.Z !== undefined ? num(pos.Z) : '' };
        for (let k = 1; k <= n; k++) {
          const q = { X: from.X + (to.X - from.X) * k / n, Z: from.Z !== undefined ? from.Z + (to.Z - from.Z) * k / n : to.Z };
          const sp = Math.round(rpmAt(from.X + (to.X - from.X) * (k - 0.5) / n));
          const seg = ['G1'];
          ['X', 'Z'].forEach((a) => { const t = num(q[a]); if (t !== txt[a]) { seg.push(a + t); txt[a] = t; } });
          if (newSpeed(sp)) { seg.push('S' + sp); lastS = sp; }
          const f = fmt(fRev * lastS, 1);
          if (f !== lastF) { seg.push('F' + f); lastF = f; }
          out.push(seg.join(' '));
        }
        Object.assign(pos, to);
        return;
      }
      if (motion !== '0' && perRev && fRev) {
        const r = pos.X !== undefined ? (Math.abs(pos.X) + Math.abs(to.X)) / 2 : Math.abs(to.X);
        const s = Math.round(rpmAt(r));
        if (css && newSpeed(s)) { ws.push('S' + s); lastS = s; }
        const f = fmt(fRev * (css ? lastS : rpm), 1);
        if (f !== lastF) { ws.push('F' + f); lastF = f; }
      } else if (has('F')) { lastF = words.find((w) => w[0] === 'F')[1]; ws.push('F' + lastF); }
      out.push(ws.join(' '));
      Object.assign(pos, to);
      return;
    }

    const cycleCode = gs.find((g) => CYCLES.has(g));
    if (cycleCode) {
      motion = cycleCode;
      ['Z', 'R', 'Q', 'P'].forEach((l) => { if (has(l)) cyc[l] = val(l); });
    } else if (gs.indexOf('80') >= 0) {
      motion = null;
      cyc = {};
    } else {
      const mv = gs.find((g) => g === '0' || g === '1' || g === '2' || g === '3');
      if (mv) motion = mv;
    }

    if (motion && CYCLES.has(motion) && (cycleCode || has('X') || has('Y'))) {
      const x = has('X') ? val('X') : pos.X, y = has('Y') ? val('Y') : pos.Y;
      hole(motion, x, y);
      return;
    }
    // G98 / G99 on their own mean nothing to GRBL
    const rest = words.filter(([l, v]) => !(l === 'G' && (String(Number(v)) === '98' || String(Number(v)) === '99')));
    if (!rest.length) { out.push('(' + code.trim() + ')'); return; }
    out.push(rest.length === words.length ? text : rest.map(([l, v]) => l + v).join(' '));
    words.forEach(([l, v]) => {
      if (!AXES.has(l)) return;
      const n = Number(v);
      pos[l] = incremental && pos[l] !== undefined ? pos[l] + n : n;
    });
  });

  bad.forEach((line, c) => {
    if ('ABCUVW'.indexOf(c) >= 0) {
      errors.push('GRBL drives X, Y and Z only, and this program moves the ' + c + ' axis (line ' + line + '). Switch the G-code to LinuxCNC.');
      return;
    }
    const why = WHY[c];
    errors.push('GRBL cannot run ' + c + (why ? ' (' + why[0] + ')' : '') + ', used on line ' + line + '. ' +
      (why && why[1] ? why[1] : 'Switch the G-code to LinuxCNC to use it.'));
  });
  if (expanded) warnings.push('GRBL has no canned drilling cycles, so each hole is written out as plain G0 / G1 moves (the same moves LinuxCNC makes).');
  if (toolChange) warnings.push('GRBL has no tool changer: the program stops (M0) at the tool change; fit the tool and set Z zero for it, then cycle start.');
  if (usedDiameter) warnings.push('GRBL has no diameter mode, so X is written as the radius: the X values in the G-code are half the diameters on this page.');
  if (usedPerRev) warnings.push('GRBL has no feed per revolution, so feeds are written in mm/min at the spindle speed (feed per rev × rpm).');
  if (usedCss) warnings.push('GRBL has no constant surface speed, so the spindle speed is set on the moves (S) to keep about ' + fmt(usedCss.vc, 0) + ' m/min' +
    (isFinite(usedCss.max) ? ', up to ' + fmt(usedCss.max, 0) + ' rpm' : '') + '. GRBL may pause for a moment at each speed change.');
  if (lengthOffset) warnings.push('Tool length offsets (G43) are left out, since GRBL has no tool table: set Z zero with the tool in the spindle.');

  return { gcode: out.join('\n') + '\n', lineMap, errors, warnings };
}
