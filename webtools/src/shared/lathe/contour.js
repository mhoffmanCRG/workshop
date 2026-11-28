/*
 * Turned outlines for Turning (outside) and Boring (inside): the finished contour from a list of steps,
 * and the roughing and finishing passes along it. No DOM access.
 *
 * The work is done in (z, q) with q = side × radius, side 1 outside and -1 inside. In q both cases look
 * alike: the stock surface is at qStock, the finished contour lies below it, q never falls going
 * deeper (away from the face, toward the chuck), and the tool takes off what lies at q above the level
 * it cuts at. Outside that means the diameters grow toward the chuck; inside, the bore narrows deeper in.
 */
import { fmt } from './program.js';

/** "16 10; 20 15; 22 26 12": diameter and length, or start and end diameter and length, per step. */
export function parseSteps(text) {
  const rows = String(text || '').split(/[;\n]+/).map((t) => t.trim()).filter(Boolean);
  if (!rows.length) return { error: 'Give at least one step: a diameter and a length.' };
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const nums = rows[i].split(/[\s,x×*]+/i).filter(Boolean).map(Number);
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
  // q may not fall going deeper
  for (let i = 1; i < pts.length; i++) {
    if (pts[i][1] < pts[i - 1][1] - 1e-9) {
      errors.push(s > 0
        ? 'The diameters must grow (or stay the same) from the face toward the chuck: an undercut cannot be turned with a turning tool. Use Grooving for that.'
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

// First place along the points where q reaches `level`: { i (the point after it), at: [z, q] }, or null.
function crossing(pts, level, from = 0) {
  for (let i = Math.max(1, from); i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (b[1] >= level - 1e-9) {
      if (a[1] >= level - 1e-9) return { i, at: a };
      const f = (level - a[1]) / (b[1] - a[1]);
      return { i, at: [a[0] + (b[0] - a[0]) * f, level] };
    }
  }
  return null;
}

/**
 * Roughing passes. o: { side, segs, qStock, zStart (in front of the face), doc (depth of cut, radial),
 * allowX (radial), allowZ, retract, feed }. Writes them to the builder b and returns { levels: [q] }.
 * toR(q) = side × q turns q back into a radius for the builder.
 */
export function roughPasses(b, o) {
  const s = o.side, X = (q) => s * q;
  const pts = samplePoints(o.segs).map(([z, q]) => [z + o.allowZ, q + o.allowX]);
  const qMin = pts[0][1];
  const levels = [];
  if (!(o.qStock > qMin + 1e-9)) return { levels };
  const n = Math.max(1, Math.ceil((o.qStock - qMin) / o.doc - 1e-9));
  for (let k = 1; k <= n; k++) levels.push(o.qStock - (o.qStock - qMin) * k / n);
  let prev = o.qStock;
  levels.forEach((L) => {
    const cr = crossing(pts, L);
    if (!cr) { prev = L; return; }
    b.phase = 'move';
    b.rapid({ X: X(L) });
    b.phase = 'rough';
    b.line({ Z: cr.at[0] }, o.feed);
    // up the contour to where the last pass cut, so no step is left for the finishing pass
    let i = cr.i, cur = cr.at;
    while (i < pts.length && pts[i][1] < prev - 1e-9) { cur = pts[i]; b.line({ X: X(cur[1]), Z: cur[0] }, o.feed); i++; }
    if (i < pts.length && cur[1] < prev - 1e-9) {
      const a = cur, bq = pts[i], f = (prev - a[1]) / (bq[1] - a[1] || 1);
      cur = [a[0] + (bq[0] - a[0]) * f, prev];
      b.line({ X: X(cur[1]), Z: cur[0] }, o.feed);
    }
    b.phase = 'move';
    b.line({ X: X(cur[1] + o.retract), Z: cur[0] + o.retract }, o.feed);
    b.rapid({ Z: o.zStart });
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
