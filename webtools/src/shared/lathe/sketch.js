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
 * The contour pieces of a sketch. o: { side, qStock, maxDown (degrees, outside only) }.
 * Returns { segs, errors, warnings, zEnd, bad: [index of the piece from point i that breaks a rule] }.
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
  const toStock = last[1] < o.qStock - 1e-9;
  if (toStock) chain.push([last[0], o.qStock]);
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
  const maxDown = s > 0 ? (o.maxDown || 0) : 0;
  segs.forEach((g) => {
    const pts = [g.a].concat(g.type === 'arc' ? arcPoints(g, Math.PI / 90) : [g.b]);
    for (let j = 1; j < pts.length; j++) {
      const dz = pts[j - 1][0] - pts[j][0], dq = pts[j - 1][1] - pts[j][1];
      const who = g.from !== undefined && g.from < P.length - 1 ? g.from : null;
      if (dz < -1e-6) { if (who !== null) bad.add(who); fail('An arc bulges back toward the face; make its radius bigger or turn it the other way.'); break; }
      if (dq > 1e-6) {
        if (dz <= 1e-6 * Math.max(1, Math.abs(dq))) {
          if (who !== null) bad.add(who);
          fail(s > 0 ? 'The outline drops straight down toward the centre: an undercut a turning tool cannot cut. Slope it, or use Grooving.'
            : 'The bore widens straight out going deeper: an undercut a boring bar cannot cut. Use Grooving (inside).');
          break;
        }
        const ang = Math.atan2(dq, dz) * 180 / Math.PI;
        if (s < 0 || ang > maxDown + 0.05) {
          if (who !== null) bad.add(who);
          fail(s > 0 ? 'The outline gets smaller toward the chuck at ' + fmt(ang, 0) + '°, steeper than the tool clears (' + fmt(maxDown, 0) + '°, under Tool and spindle).'
            : 'The bore must narrow (or stay the same) going deeper in: a boring bar cannot cut it wider further in.');
          break;
        }
      }
    }
  });
  return { segs: errors.length ? [] : segs, errors, warnings, zEnd: last[0], bad: [...bad] };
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
