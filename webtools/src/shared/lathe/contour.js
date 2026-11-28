/*
 * Turned outlines for Turning (outside) and Boring (inside): the finished contour from a list of steps,
 * and the roughing and finishing passes along it. No DOM access.
 *
 * The work is done in (z, q) with q = side × radius, side 1 outside and -1 inside. In q both cases look
 * alike: the stock surface is at qStock, the finished contour lies below it, q never falls going
 * deeper (away from the face, toward the chuck), and the tool takes off what lies at q above the level
 * it cuts at. Outside, q may also fall going deeper along a taper no steeper than the tool's trailing
 * edge allows (o.maxDown); inside, the bore must narrow (or stay the same) deeper in.
 */
import { fmt } from './program.js';

/** "16 10; 20 15; 22 26 12": diameter and length, or start and end diameter and length, per step. */
export function parseSteps(text) {
  const rows = String(text || '').split(/[;\n]+/).map((t) => t.trim()).filter(Boolean);
  if (!rows.length) return { error: 'Give at least one step: a diameter and a length.' };
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const words = rows[i].split(/[\s,x×*]+/i).filter(Boolean);
    if (words[0] === '?') return { error: 'Step ' + (i + 1) + ': enter its diameter.' };
    if (words[words.length - 1] === '?') return { error: 'Step ' + (i + 1) + ': enter its length.' };
    const nums = words.map(Number);
    if (!(nums.length === 2 || nums.length === 3) || nums.some((v) => !isFinite(v))) {
      return { error: 'Step ' + (i + 1) + ' ("' + rows[i] + '") should be a diameter and a length, or two diameters and a length.' };
    }
    const [dA, dB, L] = nums.length === 2 ? [nums[0], nums[0], nums[1]] : nums;
    if (!(dA >= 0 && dB >= 0 && L > 0)) return { error: 'Step ' + (i + 1) + ': diameters cannot be negative and the length must be greater than zero.' };
    out.push({ dA, dB, L });
  }
  return { steps: out };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };

/**
 * The finished contour in (z, q), from the face edge to where the last shoulder meets the stock.
 * o: { side, zFace, steps: [{ dA, dB, L }], qStock, chamfer (on the edges), fillet (in the inside corners) }
 * Returns { segs: [{ type: 'line', a, b } | { type: 'arc', a, b, c, r }], errors, warnings, zEnd }.
 */
export function buildContour(o) {
  const errors = [], warnings = [], s = o.side, q = (d) => s * d / 2;
  const pts = [[o.zFace, q(o.steps[0].dA)]];
  let z = o.zFace;
  o.steps.forEach((st, i) => {
    z -= st.L;
    pts.push([z, q(st.dB)]);
    const next = o.steps[i + 1];
    if (next && Math.abs(q(next.dA) - q(st.dB)) > 1e-9) pts.push([z, q(next.dA)]);
  });
  const qLast = pts[pts.length - 1][1];
  if (qLast < o.qStock - 1e-9) pts.push([z, o.qStock]);
  // q may not fall going deeper, except outside along a taper the tool's trailing edge can follow
  const maxDown = s > 0 ? (o.maxDown || 0) : 0;
  for (let i = 1; i < pts.length; i++) {
    const dq = pts[i - 1][1] - pts[i][1], dz = pts[i - 1][0] - pts[i][0];
    if (dq <= 1e-9) continue;
    if (dz <= 1e-9) {
      errors.push(s > 0
        ? 'A step starts smaller than the one before ends: that is an undercut, which a turning tool cannot cut. Make the drop a taper (Taper to), or use Grooving.'
        : 'The bore must narrow (or stay the same) going deeper in: an undercut cannot be bored with a boring bar. Use Grooving (inside) for that.');
      break;
    }
    const ang = Math.atan2(dq, dz) * 180 / Math.PI;
    if (s < 0 || ang > maxDown + 1e-6) {
      errors.push(s > 0
        ? 'A taper gets smaller toward the chuck at ' + fmt(ang, 1) + '°, steeper than the tool can follow (' + fmt(maxDown, 0) + '°, set under Tool and spindle). Make it longer or less steep.'
        : 'The bore must narrow (or stay the same) going deeper in: an undercut cannot be bored with a boring bar. Use Grooving (inside) for that.');
      break;
    }
  }
  if (pts.some((p) => p[1] > o.qStock + 1e-9)) {
    errors.push(s > 0 ? 'A step is bigger than the stock.' : 'A step is smaller than the drilled hole.');
  }
  if (s > 0 && pts[0][1] < 0) errors.push('Diameters cannot be negative.');
  if (errors.length) return { segs: [], errors, warnings, zEnd: z };

  // corners: a chamfer where the outline turns over an edge, a radius where it turns into a corner
  const virt = [o.zFace, pts[0][1] - 1e6];            // the face, below the first edge
  const chain = [virt].concat(pts);
  const out = [chain[0]];                             // points and arcs as we go
  const arcs = {};                                    // index in out of an arc's end point -> arc
  let shrunk = false;
  for (let i = 1; i < chain.length - 1; i++) {
    const P = chain[i], A = out[out.length - 1], B = chain[i + 1];
    const uIn = unit(sub(P, A)), uOut = unit(sub(B, P));
    const cross = uIn[0] * uOut[1] - uIn[1] * uOut[0];
    const turn = Math.acos(Math.max(-1, Math.min(1, uIn[0] * uOut[0] + uIn[1] * uOut[1])));
    let room = Math.min(len(sub(P, A)) * (i === 1 ? 1 : 0.5), len(sub(B, P)) * 0.5);
    if (i === 1 && s > 0) room = Math.min(room, P[1]);     // the face edge: no further than the centre
    if (cross > 1e-9 && o.chamfer > 0 && turn > 0.3) {
      let c = o.chamfer;
      if (c > room) { c = room; shrunk = true; }
      out.push(add(P, mul(uIn, -c)), add(P, mul(uOut, c)));
    } else if (cross < -1e-9 && o.fillet > 0 && turn > 0.05) {
      const alpha = Math.PI - turn;                    // the angle inside the corner
      let rf = o.fillet, d = rf / Math.tan(alpha / 2);
      if (d > room) { d = room; rf = d * Math.tan(alpha / 2); shrunk = true; }
      const T1 = add(P, mul(uIn, -d)), T2 = add(P, mul(uOut, d));
      const bis = unit(add(mul(uIn, -1), uOut)), C = add(P, mul(bis, rf / Math.sin(alpha / 2)));
      out.push(T1, T2);
      arcs[out.length - 1] = { c: C, r: rf };
    } else out.push(P);
  }
  out.push(chain[chain.length - 1]);
  if (shrunk) warnings.push('A chamfer or corner radius is bigger than the steps beside it allow, so it was made smaller.');

  const segs = [];
  for (let i = 2; i < out.length; i++) {
    const a = out[i - 1], b = out[i];
    if (len(sub(b, a)) < 1e-9) continue;
    segs.push(arcs[i] ? { type: 'arc', a, b, c: arcs[i].c, r: arcs[i].r } : { type: 'line', a, b });
  }
  return { segs, errors, warnings, zEnd: z };
}

/** The contour as points, arcs in short pieces. */
export function samplePoints(segs) {
  const pts = [segs[0].a];
  segs.forEach((g) => {
    if (g.type === 'line') { pts.push(g.b); return; }
    const a0 = Math.atan2(g.a[1] - g.c[1], g.a[0] - g.c[0]);
    let turn = Math.atan2(g.b[1] - g.c[1], g.b[0] - g.c[0]) - a0;
    while (turn > Math.PI) turn -= 2 * Math.PI;
    while (turn < -Math.PI) turn += 2 * Math.PI;
    const n = Math.max(2, Math.ceil(Math.abs(turn) / (Math.PI / 24)));
    for (let k = 1; k <= n; k++) { const t = a0 + turn * k / n; pts.push([g.c[0] + g.r * Math.cos(t), g.c[1] + g.r * Math.sin(t)]); }
  });
  return pts;
}

// Whether m lies on the line from a to p, between them (to a millionth of the lengths).
function straight(a, m, p) {
  const u = sub(m, a), v = sub(p, m), lu = len(u), lv = len(v);
  if (lu < 1e-9 || lv < 1e-9) return true;
  return Math.abs(u[0] * v[1] - u[1] * v[0]) <= 1e-6 * lu * lv && u[0] * v[0] + u[1] * v[1] > 0;
}

// Highest q of the polyline pts over z in [za, zb] (za <= zb); beyond its last point it stays at qEnd.
function maxIn(pts, za, zb, qEnd) {
  let m = -Infinity;
  const zLast = pts[pts.length - 1][0];
  if (za < zLast) m = qEnd;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]);
    if (hi < za - 1e-12 || lo > zb + 1e-12) continue;
    if (hi - lo < 1e-12) { m = Math.max(m, a[1], b[1]); continue; }
    const at = (z) => a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]);
    m = Math.max(m, at(Math.max(lo, za)), at(Math.min(hi, zb)));
  }
  return m;
}

/**
 * The outline the roughing passes stop at: the contour grown by allowX in q and allowZ along Z both
 * ways, so every face keeps its allowance, falling tapers too. Points from the face toward the chuck,
 * z never rising; a shoulder is two points at one z.
 */
export function roughOutline(segs, allowX, allowZ, qStock) {
  const pts = samplePoints(segs);
  const z0 = pts[0][0], zEnd = pts[pts.length - 1][0];
  const qEnd = Math.max(qStock, pts[pts.length - 1][1]);
  if (!(allowZ > 1e-9)) return pts.map(([z, q]) => [z, q + allowX]);
  const F = (z) => maxIn(pts, z - allowZ, Math.min(z + allowZ, z0), qEnd) + allowX;
  const br = new Set();
  pts.forEach(([z]) => { [z - allowZ, z, z + allowZ].forEach((v) => { if (v <= z0 + allowZ + 1e-9 && v >= zEnd - 1e-9) br.add(Math.round(v * 1e7) / 1e7); }); });
  br.add(z0 + allowZ);
  const zs = [...br].sort((a, b) => b - a);
  const out = [];
  const eps = 1e-6;
  zs.forEach((z, k) => {
    if (k > 0) {     // a few points between breakpoints, where the window's maximum may bend
      const zp = zs[k - 1];
      for (let t = 1; t < 4; t++) { const zz = zp + (z - zp) * t / 4; out.push([zz, F(zz)]); }
    }
    // a shoulder shows as a jump between just in front of z and just behind it; elsewhere the exact value
    // (the limits from each side, extended to z from two points on the straight piece there)
    const left = 2 * F(z + eps) - F(z + 2 * eps), right = 2 * F(z - eps) - F(z - 2 * eps);
    if (k > 0 && Math.abs(right - left) > 1e-5) out.push([z, left], [z, right]);
    else out.push([z, F(z)]);
  });
  // drop points on a straight line
  const clean = [out[0]];
  for (let k = 1; k < out.length; k++) {
    const p = out[k];
    if (Math.abs(p[0] - clean[clean.length - 1][0]) < 1e-9 && Math.abs(p[1] - clean[clean.length - 1][1]) < 1e-9) continue;
    if (clean.length >= 2) {
      const a = clean[clean.length - 2], m = clean[clean.length - 1];
      if (straight(a, m, p)) { clean[clean.length - 1] = p; continue; }
    }
    clean.push(p);
  }
  return clean;
}

/**
 * Roughing passes. o: { side, segs, qStock, zStart (in front of the face), doc (depth of cut, radial),
 * allowX (radial), allowZ, retract, feed }. Writes them to the builder b and returns { levels: [q] }.
 *
 * Each pass takes off one layer, from the last level (prev) down to its own (L): the tool runs at L
 * where the outline lies below it, follows the outline where it lies between L and prev, and lifts
 * over where it rises above prev (taken off by earlier passes), coming back down onto the far side.
 * So a valley behind a falling taper is roughed as well as the steps in front of it.
 */
export function roughPasses(b, o) {
  const s = o.side, X = (q) => s * q;
  const pts = roughOutline(o.segs, o.allowX, o.allowZ, o.qStock);
  const qMin = Math.min(...pts.map((p) => p[1]));
  const z0 = pts[0][0];
  const levels = [];
  if (!(o.qStock > qMin + 1e-9)) return { levels };
  const n = Math.max(1, Math.ceil((o.qStock - qMin) / o.doc - 1e-9));
  for (let k = 1; k <= n; k++) levels.push(o.qStock - (o.qStock - qMin) * k / n);
  const qTop = (za, zb) => maxIn(pts, Math.min(za, zb), Math.min(Math.max(za, zb), z0), pts[pts.length - 1][1]);
  let prev = o.qStock;
  let at = null;            // where the tool is: [z, q]

  levels.forEach((L) => {
    // the tool's path for this layer, as runs of points (z, q), broken where the outline rises above prev
    const runs = [];
    let run = null;
    const put = (p) => {
      if (!run) { run = []; runs.push(run); }
      const last = run[run.length - 1];
      if (!last || Math.abs(last[0] - p[0]) > 1e-9 || Math.abs(last[1] - p[1]) > 1e-9) run.push(p);
    };
    const gap = () => { run = null; };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], c = pts[i];
      // split the piece where it crosses L or prev
      const ts = [0, 1];
      [L, prev].forEach((v) => { if ((a[1] - v) * (c[1] - v) < 0) ts.push((v - a[1]) / (c[1] - a[1])); });
      ts.sort((x, y) => x - y);
      for (let k = 1; k < ts.length; k++) {
        const P = (t) => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t];
        const p0 = P(ts[k - 1]), p1 = P(ts[k]), mid = P((ts[k - 1] + ts[k]) / 2)[1];
        if (mid > prev + 1e-9) { gap(); continue; }
        const lift = (p) => [p[0], Math.max(p[1], L)];
        put(lift(p0)); put(lift(p1));
      }
    }
    runs.forEach((r) => {
      // straight lines only where the path turns
      const pth = [r[0]];
      for (let k = 1; k < r.length; k++) {
        const p = r[k];
        if (pth.length >= 2) {
          const a = pth[pth.length - 2], m = pth[pth.length - 1];
          if (straight(a, m, p)) { pth[pth.length - 1] = p; continue; }
        }
        pth.push(p);
      }
      const start = pth[0];
      if (Math.abs(start[0] - z0) < 1e-9) {
        // from in front of the face, straight in along Z (one line with the cut along the first level)
        b.phase = 'move';
        if (at && at[0] < o.zStart - 1e-9) b.rapid({ Z: o.zStart });
        b.rapid({ X: X(start[1]) });
        b.phase = 'rough';
        if (pth.length > 1 && Math.abs(pth[1][1] - start[1]) < 1e-9) pth[0] = [o.zStart, start[1]];
        else b.line({ Z: start[0] }, o.feed);
      } else {
        // over what the earlier passes left standing, then down onto the start
        const zFrom = at ? at[0] : o.zStart, qFrom = at ? at[1] : prev;
        const qOver = Math.max(qFrom, qTop(start[0], zFrom) + o.retract);
        b.phase = 'move';
        if (!at) { b.rapid({ X: X(qOver) }); b.rapid({ Z: o.zStart }); } else if (qOver > qFrom + 1e-9) b.rapid({ X: X(qOver) });
        b.rapid({ Z: start[0] });
        b.rapid({ X: X(start[1] + o.retract) });
        b.line({ X: X(start[1]) }, o.feed);
        b.phase = 'rough';
      }
      for (let k = 1; k < pth.length; k++) b.line({ X: X(pth[k][1]), Z: pth[k][0] }, o.feed);
      const end = pth[pth.length - 1];
      b.phase = 'move';
      b.line({ X: X(end[1] + o.retract), Z: end[0] + o.retract }, o.feed);
      at = [end[0] + o.retract, end[1] + o.retract];
    });
    // back to the face over anything standing in the way
    if (at) {
      const qOver = Math.max(at[1], qTop(at[0], z0) + o.retract);
      b.phase = 'move';
      if (qOver > at[1] + 1e-9) b.rapid({ X: X(qOver) });
      b.rapid({ Z: o.zStart });
      at = [o.zStart, qOver];
    }
    prev = L;
  });
  return { levels };
}

/**
 * The finishing pass along the exact contour from in front of the face, ending clear of the stock.
 * o: { side, segs, zStart, qStock, retract, feed }
 */
export function finishPass(b, o) {
  const s = o.side, P = (p) => ({ X: s * p[1], Z: p[0] });
  const first = o.segs[0], d = unit(sub(first.b, first.a));
  // in front of the face, along the first piece: a chamfer leads in at its own angle
  let start = [o.zStart, first.a[1]];
  if (d[0] < -1e-9 && Math.abs(d[1]) > 1e-9) {
    let t = (first.a[0] - o.zStart) / d[0];
    if (s > 0 && first.a[1] - d[1] * t < 0) t = first.a[1] / d[1];   // not past the centre
    start = sub(first.a, mul(d, t));
  }
  b.phase = 'move';
  b.rapid({ X: s * start[1] });
  b.rapid({ Z: start[0] });
  b.phase = 'finish';
  b.line(P(first.a), o.feed);
  o.segs.forEach((g) => {
    if (g.type === 'line') b.line(P(g.b), o.feed);
    else b.arc(P(g.b), P(g.c), o.feed);
  });
  const end = o.segs[o.segs.length - 1].b;
  b.phase = 'move';
  b.line({ X: s * (Math.max(end[1], o.qStock) + o.retract), Z: end[0] + o.retract }, o.feed);
  b.rapid({ Z: o.zStart });
}

/** The finished outline (radius, top half) for the drawings: from the centre (or bore) at the face to the stock. */
export function partOutline(segs, side) {
  return samplePoints(segs).map(([z, q]) => [z, side * q]);
}

/** Lengths and angles for the tiles: total length, smallest and largest diameter, and whether any piece is not square. */
export function contourFacts(steps, segs) {
  const total = steps.reduce((t, s) => t + s.L, 0);
  const ds = [];
  steps.forEach((s) => ds.push(s.dA, s.dB));
  const shaped = segs.some((g) => g.type === 'arc' || (Math.abs(g.a[0] - g.b[0]) > 1e-9 && Math.abs(g.a[1] - g.b[1]) > 1e-9));
  return { total, dMin: Math.min(...ds), dMax: Math.max(...ds), shaped };
}

export function stepsText(steps) {
  return steps.map((s) => (s.dA === s.dB ? 'Ø' + fmt(s.dA, 2) : 'Ø' + fmt(s.dA, 2) + '→' + fmt(s.dB, 2)) + ' × ' + fmt(s.L, 2)).join(', ');
}
