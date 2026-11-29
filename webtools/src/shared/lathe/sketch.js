/*
 * The sketched profile of Turning and Boring: the half outline drawn point by point from the face
 * toward the chuck, each piece a straight line or an arc, with a fillet or chamfer on any corner.
 * Turned into the same contour pieces as the steps (contour.js), so the roughing and finishing passes
 * work on it unchanged. No DOM access here, so it also loads in Node.
 *
 * Stored as text (JSON) in the page's settings:
 *   { pts: [{ z, d, arc?, fil?, cham? }] }
 *     z     along the spindle, 0 at the face, negative toward the chuck; never rising along the list
 *     d     diameter
 *     arc   the piece from this point to the next is an arc of radius |arc|: > 0 bulges away from
 *           the part (convex), < 0 into it (concave)
 *     fil   round this corner with a radius;  cham  cut this corner with a chamfer (along each side)
 * The first point sits on the face (z = 0); its corner is the edge of the face. After the last point
 * the outline runs straight up (or down, inside) to the stock, and that corner can be rounded too.
 *
 * In (z, q) with q = side × radius, as contour.js works: the part lies below the outline.
 */
import { fmt } from './program.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };

export const DEFAULT_SKETCH = {
  1: { pts: [{ z: 0, d: 14, cham: 0.5 }, { z: -8, d: 14 }, { z: -8, d: 18, cham: 0.5 }, { z: -20, d: 18, fil: 1 }, { z: -26, d: 24, arc: 0 }, { z: -34, d: 24 }] },
  [-1]: { pts: [{ z: 0, d: 30, cham: 0.5 }, { z: -6, d: 30 }, { z: -6, d: 24 }, { z: -20, d: 24 }] }
};

/** The sketch from its stored text; a broken text gives the default for the side. */
export function parseSketch(text, side = 1) {
  try {
    const o = typeof text === 'string' ? JSON.parse(text) : text;
    if (o && Array.isArray(o.pts) && o.pts.length) {
      const pts = o.pts.map((p) => {
        const q = { z: Number(p.z), d: Number(p.d) };
        if (Number(p.arc)) q.arc = Number(p.arc);
        if (Number(p.fil) > 0) q.fil = Number(p.fil);
        else if (Number(p.cham) > 0) q.cham = Number(p.cham);
        return q;
      });
      if (pts.every((p) => isFinite(p.z) && isFinite(p.d))) return { pts };
    }
  } catch (e) { /* fall through to the default */ }
  return JSON.parse(JSON.stringify(DEFAULT_SKETCH[side] || DEFAULT_SKETCH[1]));
}

const r4 = (v) => Math.round(v * 1e4) / 1e4;
export function sketchText(sk) {
  return JSON.stringify({ pts: sk.pts.map((p) => {
    const o = { z: r4(p.z), d: r4(p.d) };
    if (p.arc) o.arc = r4(p.arc);
    if (p.fil > 0) o.fil = r4(p.fil); else if (p.cham > 0) o.cham = r4(p.cham);
    return o;
  }) });
}

/**
 * The arc from a to b (in (z, q)) with radius |r|: r > 0 bulges away from the part, r < 0 into it.
 * The part lies below the outline, which runs from the face toward the chuck, so "away" is to the
 * right of the direction of travel. Returns { c, r } or null when the radius is under half the chord.
 */
export function arcThrough(a, b, r) {
  const ch = sub(b, a), cl = len(ch), h = cl / 2, R = Math.abs(r);
  if (!(R > h + 1e-9) || cl < 1e-9) return null;
  const out = [ch[1] / cl, -ch[0] / cl];            // to the right of travel: away from the part
  const m = add(a, mul(ch, 0.5)), k = Math.sqrt(R * R - h * h);
  return { c: add(m, mul(out, r > 0 ? -k : k)), r: R };
}

/** Points along an arc piece { a, b, c, r } (the short way round), every `step` radians. */
function arcPoints(g, step) {
  const a0 = Math.atan2(g.a[1] - g.c[1], g.a[0] - g.c[0]);
  let turn = Math.atan2(g.b[1] - g.c[1], g.b[0] - g.c[0]) - a0;
  while (turn > Math.PI) turn -= 2 * Math.PI;
  while (turn < -Math.PI) turn += 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(turn) / step)), out = [];
  for (let k = 1; k <= n; k++) { const t = a0 + turn * k / n; out.push([g.c[0] + g.r * Math.cos(t), g.c[1] + g.r * Math.sin(t)]); }
  return out;
}

/**
 * The contour pieces of a sketch. o: { side, qStock, maxDown (degrees) }.
 * Returns { segs, errors, warnings, zEnd, bad: [index of the piece from point i that breaks a rule],
 * marks: [(z, q) where each broken rule breaks, for drawing] }.
 */
export function sketchContour(sk, o) {
  const s = o.side, errors = [], warnings = [], bad = new Set();
  const P = sk.pts.map((p) => [p.z, s * p.d / 2]);
  const fail = (msg) => { if (errors.indexOf(msg) < 0) errors.push(msg); };
  if (P.length < 2) return { segs: [], errors: ['The sketch needs at least two points.'], warnings, zEnd: 0, bad: [] };
  if (Math.abs(P[0][0]) > 1e-9) fail('The sketch must start on the face, at Z0.');
  for (let i = 1; i < P.length; i++) {
    if (P[i][0] > P[i - 1][0] + 1e-9) { bad.add(i - 1); fail('The outline must run from the face toward the ' + (s > 0 ? 'chuck' : 'bottom') + ': point ' + (i + 1) + ' goes back toward the face.'); }
    if (len(sub(P[i], P[i - 1])) < 1e-6) { bad.add(i - 1); fail('Points ' + i + ' and ' + (i + 1) + ' are in the same place.'); }
  }
  sk.pts.forEach((p, i) => {
    if (s > 0 && p.d < -1e-9) fail('Diameters cannot be negative.');
    if (s * p.d / 2 > o.qStock + 1e-9) { bad.add(i); fail(s > 0 ? 'The sketch goes outside the stock.' : 'The sketch is smaller than the drilled hole.'); }
  });
  if (errors.length) return { segs: [], errors, warnings, zEnd: P[P.length - 1][0], bad: [...bad] };

  // the chain: down the face toward the centre, the points, then up to the stock
  const last = P[P.length - 1];
  const chain = [[P[0][0], P[0][1] - 1e6]].concat(P);
  // open: the outline runs off the end (o.runOff further) instead of up to the stock (a left-hand tool leaving past the face)
  const toStock = !o.open && last[1] < o.qStock - 1e-9;
  // a neutral tool (o.maxUp under 90°) cannot cut a square shoulder: the end climbs to the stock at the steepest slope it follows
  const maxUp = o.maxUp === undefined ? 90 : o.maxUp, slope = maxUp < 90 - 1e-9;
  if (toStock) {
    const run = slope ? (o.qStock - last[1]) / Math.tan(Math.max(1, maxUp) * Math.PI / 180) : 0;
    chain.push([last[0] - run, o.qStock]);
    if (run > 1e-9) warnings.push('The tool cannot cut a square shoulder, so the end of the cut climbs to the stock at ' + fmt(maxUp, 1) + '°, reaching it ' + fmt(run, 1) + ' mm past the last point, at Z' + fmt(last[0] - run, 2) + '.');
  }
  if (o.open && o.runOff > 0) chain.push([last[0] - o.runOff, last[1]]);
  // the pieces between chain points: k from chain[k] to chain[k+1]; user point i is chain[i + 1]
  const piece = (k) => {
    const i = k - 1, arc = i >= 0 && i < P.length - 1 ? sk.pts[i].arc : 0;
    if (arc) {
      const g = arcThrough(chain[k], chain[k + 1], arc);
      if (!g) { bad.add(i); fail('The arc from point ' + (i + 1) + ' has a radius under half its length (' + fmt(len(sub(chain[k + 1], chain[k])) / 2, 2) + ' mm).'); return { type: 'line' }; }
      return { type: 'arc', c: g.c, r: g.r };
    }
    return { type: 'line' };
  };
  const kinds = [];
  for (let k = 0; k < chain.length - 1; k++) kinds.push(piece(k));
  if (errors.length) return { segs: [], errors, warnings, zEnd: last[0], bad: [...bad] };

  // corners: a fillet or chamfer where both pieces beside it are straight
  const ends = chain.map((p) => ({ in: p, out: p, arc: null }));     // where each piece really starts and ends
  let shrunk = false;
  for (let i = 0; i < P.length; i++) {
    const k = i + 1, pt = sk.pts[i];
    const corner = pt.fil > 0 ? 'fil' : pt.cham > 0 ? 'cham' : '';
    if (!corner || k >= chain.length - 1) continue;
    if (kinds[k - 1].type !== 'line' || kinds[k].type !== 'line') { warnings.push('Point ' + (i + 1) + ': a fillet or chamfer needs straight lines on both sides, so it was left off.'); continue; }
    const A = ends[k - 1].out, C = chain[k], B = chain[k + 1];
    const uIn = unit(sub(C, A)), uOut = unit(sub(B, C));
    const turn = Math.acos(Math.max(-1, Math.min(1, uIn[0] * uOut[0] + uIn[1] * uOut[1])));
    if (turn < 0.01) continue;
    let room = Math.min(len(sub(C, A)) * (k === 1 ? 1 : 0.5), len(sub(B, C)) * (k + 1 === chain.length - 1 ? 1 : 0.5));
    if (k === 1 && s > 0) room = Math.min(room, C[1]);
    if (corner === 'cham') {
      let c = pt.cham;
      if (c > room) { c = room; shrunk = true; }
      ends[k] = { in: add(C, mul(uIn, -c)), out: add(C, mul(uOut, c)), arc: null };
    } else {
      const alpha = Math.PI - turn;
      let rf = pt.fil, d = rf / Math.tan(alpha / 2);
      if (d > room) { d = room; rf = d * Math.tan(alpha / 2); shrunk = true; }
      const T1 = add(C, mul(uIn, -d)), T2 = add(C, mul(uOut, d));
      const bis = unit(add(mul(uIn, -1), uOut)), cc = add(C, mul(bis, rf / Math.sin(alpha / 2)));
      ends[k] = { in: T1, out: T2, arc: { c: cc, r: rf } };
    }
  }
  if (shrunk) warnings.push('A fillet or chamfer is bigger than the lines beside it allow, so it was made smaller.');

  // from the edge of the face: each corner as rounded or cut, then the piece to the next point
  const segs = [];
  for (let k = 1; k < chain.length; k++) {
    const e = ends[k];
    if (len(sub(e.out, e.in)) > 1e-9) segs.push(e.arc ? { type: 'arc', a: e.in, b: e.out, c: e.arc.c, r: e.arc.r } : { type: 'line', a: e.in, b: e.out });
    if (k === chain.length - 1) break;
    const a = e.out, b = ends[k + 1].in, kd = kinds[k];
    if (len(sub(b, a)) < 1e-9) continue;
    segs.push(kd.type === 'arc' ? { type: 'arc', a, b, c: kd.c, r: kd.r, from: k - 1 } : { type: 'line', a, b, from: k - 1 });
  }

  // rules along the finished outline: never back toward the face, no undercut, no fall steeper than the tool clears
  const maxDown = o.maxDown || 0, flat = maxDown >= 90;     // 90°: a flat-fronted (grooving) tool, drops allowed
  // a broken rule: the piece marked, the spot it breaks at kept for drawing (marks, in (z, q)), and where it is said in the message,
  // in the sketch's own numbering and Z (o.mirror: a left-hand tool's mirrored frame, z -> M - z, the points in reverse)
  const n = P.length, M = o.mirror, zOwn = (z) => (M === undefined ? z : M - z);
  const marks = [];
  const broke = (who, at, msg) => {
    if (who !== null) bad.add(who);
    marks.push(at);
    const i = who === null ? null : M === undefined ? who : n - 2 - who;
    fail(msg + ' Where: ' + (i === null ? 'a corner' : 'points ' + (i + 1) + ' to ' + (i + 2)) + ', near Z' + fmt(zOwn(at[0]), 2) + ' \u00d8' + fmt(2 * Math.abs(at[1]), 2) + ' (ringed in red).');
  };
  segs.forEach((g) => {
    const pts = [g.a].concat(g.type === 'arc' ? arcPoints(g, Math.PI / 90) : [g.b]);
    for (let j = 1; j < pts.length; j++) {
      const dz = pts[j - 1][0] - pts[j][0], dq = pts[j - 1][1] - pts[j][1];
      const who = g.from !== undefined && g.from < P.length - 1 ? g.from : null;
      const mid = [(pts[j - 1][0] + pts[j][0]) / 2, (pts[j - 1][1] + pts[j][1]) / 2];
      if (dz < -1e-6) { broke(who, mid, 'An arc bulges back toward the face; make its radius bigger or turn it the other way.'); break; }
      if (dq < -1e-6 && slope) {
        // a rise toward the chuck: no steeper than a neutral tool's main edge clears
        const up = dz <= 1e-6 * Math.max(1, Math.abs(dq)) ? 90 : Math.atan2(-dq, dz) * 180 / Math.PI;
        if (up > maxUp + 0.05) {
          broke(who, mid, 'The outline gets bigger toward the chuck ' + (up >= 89.95 ? 'with a square shoulder' : 'at ' + fmt(up, 0) + '°') + ', steeper than the neutral tool follows (' + fmt(maxUp, 1) + '°): its main edge leans toward the chuck. Slope the rise, or use a right-hand tool.');
          break;
        }
      }
      if (dq > 1e-6) {
        if (dz <= 1e-6 * Math.max(1, Math.abs(dq))) {
          if (flat) continue;
          broke(who, mid, s > 0 ? 'The outline drops straight down toward the centre: an undercut a turning tool cannot cut. Slope it, or use Grooving.'
            : 'The bore widens straight out going deeper: an undercut a boring bar cannot cut. Use Grooving (inside).');
          break;
        }
        const ang = Math.atan2(dq, dz) * 180 / Math.PI;
        if (ang > maxDown + 0.05) {
          broke(who, mid, (s > 0 ? 'The outline gets smaller toward the chuck at ' : 'The bore gets wider going deeper in at ') + fmt(ang, 0) + '°, steeper than the ' + (s > 0 ? 'tool' : 'bar') + ' clears (' + fmt(maxDown, 0) + '°, from the tool under Tool and spindle).');
          break;
        }
      }
    }
  });
  return { segs: errors.length ? [] : segs, errors, warnings, zEnd: last[0], bad: [...bad], marks };
}

/**
 * The contour for the tool's hand. A right-hand tool: sketchContour. A left-hand tool (o.hand 'L')
 * cuts from the chuck end of the sketch out past the face, so the sketch is mirrored end for end
 * (z -> M - z, M the Z of its last point) and worked as a right-hand job in that frame, with the
 * far end open. Returns the same as sketchContour, in the mirrored frame, plus mirror: M, and
 * view: the pieces back in the sketch's own frame for drawing. bad and the point numbers in the
 * messages are the sketch's own.
 */
export function sketchContourHand(sk, o) {
  if (o.hand !== 'L') return sketchContour(sk, o);
  const n = sk.pts.length, M = n ? sk.pts[n - 1].z : 0;
  const pts = sk.pts.map((p) => { const q = { z: M - p.z, d: p.d }; if (p.fil) q.fil = p.fil; if (p.cham) q.cham = p.cham; return q; }).reverse();
  for (let i = 0; i < n - 1; i++) if (sk.pts[i].arc) pts[n - 2 - i].arc = sk.pts[i].arc;
  if (n && Math.abs(sk.pts[0].z) > 1e-9) return { segs: [], errors: ['The sketch must start on the face, at Z0.'], warnings: [], zEnd: M, bad: [], mirror: M, view: [] };
  const r = sketchContour({ pts }, { ...o, open: true, mirror: M });
  const un = (q) => [M - q[0], q[1]];
  return {
    ...r, mirror: M, marks: (r.marks || []).map(un),
    view: r.segs.map((g) => (g.type === 'arc' ? { type: 'arc', a: un(g.b), b: un(g.a), c: un(g.c), r: g.r } : { type: 'line', a: un(g.b), b: un(g.a) })).reverse(),
    bad: [...new Set(r.bad.map((i) => Math.max(0, n - 2 - i)))],
    errors: r.errors.map((t) => leftWords(t, n))
  };
}

/** A rule message written for a right-hand job, reworded for a left-hand tool's mirrored one (n: points in the sketch). */
export function leftWords(t, n = 0) {
  let s = t.replace(/arc from point (\d+)/g, (m, k) => 'arc from point ' + Math.max(1, n - Number(k)))
    .replace(/: point (\d+) goes back/g, (m, k) => ': point ' + Math.max(1, n + 1 - Number(k)) + ' goes back');
  s = s.replace('gets smaller toward the chuck', 'gets bigger toward the chuck')
    .replace('drops straight down toward the centre: an undercut a turning tool cannot cut', 'steps straight up toward the chuck: a shoulder a left-hand tool cannot cut from behind')
    .replace('A step starts smaller than the one before ends: that is an undercut, which a turning tool cannot cut. Make the drop a taper (Taper to), or use Grooving.',
      'A step starts bigger than the one before ends: a left-hand tool cuts from the chuck end toward the face, so diameters may only get smaller toward the chuck. Make the rise a taper (Taper to), or use a right-hand tool.')
    .replace('A taper gets smaller toward the chuck', 'A taper gets bigger toward the chuck');
  return 'Left-hand tool: ' + s;
}

/** The sketch as drawn, in (z, r) with r the radius, arcs in short pieces: for showing a shape that has an error. */
export function sketchOutline(sk, side = 1) {
  const out = [];
  sk.pts.forEach((p, i) => {
    const a = [p.z, p.d / 2];
    out.push(a);
    const nx = sk.pts[i + 1], g = nx && p.arc ? arcThrough(a, [nx.z, nx.d / 2], p.arc * side) : null;
    if (g) arcPoints({ a, b: [nx.z, nx.d / 2], c: g.c, r: g.r }, Math.PI / 36).slice(0, -1).forEach((q) => out.push(q));
  });
  return out;
}

/** Facts for the tiles, like contourFacts: total length, smallest and largest diameter, and whether any piece is shaped. */
export function sketchFacts(sk, segs) {
  const ds = sk.pts.map((p) => p.d);
  const shaped = segs.some((g) => g.type === 'arc' || (Math.abs(g.a[0] - g.b[0]) > 1e-9 && Math.abs(g.a[1] - g.b[1]) > 1e-9));
  return { total: -sk.pts[sk.pts.length - 1].z, dMin: Math.min(...ds), dMax: Math.max(...ds), shaped };
}

export function sketchSummary(sk) {
  return 'sketch of ' + sk.pts.length + ' points, Ø' + fmt(Math.min(...sk.pts.map((p) => p.d)), 2) + ' to Ø' + fmt(Math.max(...sk.pts.map((p) => p.d)), 2) +
    ', ' + fmt(-sk.pts[sk.pts.length - 1].z, 2) + ' mm long';
}
