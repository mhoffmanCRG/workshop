/*
 * The two 2D drawings of a lathe page, both to scale, drawn from the generator's r.scene:
 *   whole    the part seen from above as on the lathe (chuck on the left, +Z to the right, the tool
 *            side +X toward you, which is down, as AXIS shows a front-tool lathe), cut in half
 *            along the centre line: the stock with what the tool has taken off so far, the finished
 *            shape, the toolpath and the tool
 *   zoom     the same, close up and following the tool
 *
 * r.scene: {
 *   stock: { r, rIn (bore radius, 0 = solid), z0 (face, right end), z1 (where the chuck jaws start) }
 *   part: [[z, r]...]          the finished outline this job cuts (top half), feat: its feature number
 *   thread: { z0, z1, rs, side (1 outside, -1 inside), depth, pitch, angle }   a threaded length
 *   sweep: false               the tool's passes do not take material off the drawing (threading)
 *   oneSide: true              what is cut lies on the tool side only (a keyway), so the far half
 *                              shows the stock as it was
 *   tool: { shape: [[dz, dr]...], kind, cut }   the tool outline around its controlled point; cut: the
 *            convex pieces of it that remove metal (the insert, a blade), for the "cut so far"
 *            shading. Without it the whole outline counts, holder and all.
 *   rest: { X, Z }             where the tool is drawn without playback
 *   focus: { X, Z }            what the close-up shows without playback (the feature that matters)
 *   dims: [{ sel, a: [z, r], b: [z, r], text }], levels: [{ axis: 'X' | 'Z', v, text, role, sel? }]
 *   labels: [{ text, sel? }], note
 * }
 * Positions are radii (X) and Z in mm. opts: { selected, showZero, pose } as on the milling pages.
 */
import { prep, colours, tag, dim, drawZero, message } from '../toolpath/drawings.js';
import { movePoints } from '../toolpath/view3d.js';

const JAW = 14;           // chuck jaw length drawn along Z
const JAW_H = 9;          // and its height above the stock

// Convex hull of 2D points (monotone chain).
export function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  p.forEach((q) => { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); });
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// The toolpath as (z, r) polylines, one per move, and the areas the tool sweeps, worked out once per result.
const cache = new WeakMap();
function prepared(r) {
  let o = cache.get(r);
  if (o) return o;
  const P = r.program, shape = r.scene.tool.shape;
  let from = P.start;
  const polys = P.moves.map((m) => {
    const pts = m.kind === 'dwell' ? [] : movePoints(from, m).map((q) => [q[2], q[0]]);
    from = m;
    return { i: m.i, kind: m.kind, pts };
  });
  o = { polys, shape, cut: r.scene.tool.cut || [shape] };
  cache.set(r, o);
  return o;
}

// Area the tool sweeps along a polyline of (z, r) points: a hull per straight piece.
function sweepPath(path, shape, pts) {
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const h = hull(shape.map(([dz, dr]) => [a[0] + dz, a[1] + dr]).concat(shape.map(([dz, dr]) => [b[0] + dz, b[1] + dr])));
    h.forEach((q, i) => { if (i) path.lineTo(q[0], q[1]); else path.moveTo(q[0], q[1]); });
    path.closePath();
  }
}

/** Bounds of the whole drawing in (z, r): [zMin, zMax, rMax]. */
function bounds(r) {
  const s = r.scene, st = s.stock, { polys } = prepared(r);
  let zMin = st.z1 - JAW, zMax = st.z0, rMax = st.r + JAW_H;
  (s.part || []).forEach(([z, q]) => { zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); rMax = Math.max(rMax, Math.abs(q)); });
  polys.forEach((q) => q.pts.forEach(([z, x]) => { zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); rMax = Math.max(rMax, Math.abs(x)); }));
  return [zMin, zMax, rMax];
}

// How deep the thread is cut so far: all of it with no playback, else the deepest pass reached.
function threadDepth(r, th, pose) {
  if (!pose || !pose.move) return th.depth;
  const m = pose.move;
  if (m.done > (r.scene.feat || 0)) return th.depth;
  let deep = 0;
  const { polys } = prepared(r);
  for (let i = 0; i <= m.i && i < polys.length; i++) {
    const q = polys[i];
    if (q.kind !== 'cut') continue;
    q.pts.forEach(([, x]) => { deep = Math.max(deep, th.side > 0 ? th.rs - x : x - th.rs); });
  }
  return Math.min(th.depth, Math.max(0, deep));
}

export function drawLathe(canvas, r, opts, mode) {
  const { ctx, w, h } = prep(canvas), c = colours();
  if (!(w > 20 && h > 20)) return;
  if (!r) { message(ctx, c, w, h, 'No toolpath: see the errors.'); return; }
  const s = r.scene, st = s.stock, sel = opts.selected, pose = opts.pose;
  const { polys, shape, cut } = prepared(r);
  const at = pose || s.rest;
  const zoom = mode === 'zoom';

  // ---- scale and placement: Z across, the centre line in the middle, +X (radius) down
  const [zMin, zMax, rMax] = bounds(r);
  const top = 26, pad = 12;
  let scale, ox, oy;
  if (!zoom) {
    const bw = zMax - zMin + 6, bh = 2 * rMax + 6;
    scale = Math.min((w - 2 * pad) / bw, (h - top - pad) / bh);
    ox = (w - (zMax - zMin) * scale) / 2 - zMin * scale;
    oy = top + (h - top - pad) / 2;
  } else {
    const span = Math.max(10, Math.min(40, 0.3 * (zMax - zMin)));
    scale = Math.min((w - 2 * pad) / span, (h - top - pad) / (span * 0.75));
    const f = pose || s.focus || at;
    const cz = f ? f.Z : (st.z0 + zMin) / 2, cr = f ? f.X : st.r;
    ox = w / 2 - cz * scale;
    oy = top + (h - top - pad) / 2 - cr * scale;
  }
  const X = (z) => ox + z * scale, Y = (q) => oy + q * scale;
  // model (z, r) to canvas for paths built in mm; mirror for the far half
  const model = (mirror) => { const dpr = window.devicePixelRatio || 1; ctx.setTransform(dpr * scale, 0, 0, dpr * scale * (mirror ? -1 : 1), dpr * ox, dpr * oy); };
  const screen = () => { const dpr = window.devicePixelRatio || 1; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';

  // ---- chuck jaws, both halves
  ctx.fillStyle = c.muted; ctx.globalAlpha = 0.3;
  [1, -1].forEach((sg) => {
    const y0 = Y(sg * st.r), y1 = Y(sg * (st.r + JAW_H));
    ctx.fillRect(X(st.z1 - JAW), Math.min(y0, y1), JAW * scale, Math.abs(y1 - y0));
  });
  ctx.globalAlpha = 1;

  // ---- stock, both halves, then what the tool has taken off so far
  const stockPath = new Path2D();
  [1, -1].forEach((sg) => {
    const a = sg * st.rIn, b = sg * st.r;
    stockPath.rect(st.z1 - JAW, Math.min(a, b), st.z0 - st.z1 + JAW, Math.abs(b - a));
  });
  model(false);
  ctx.fillStyle = c.metal; ctx.fill(stockPath);

  const upto = pose && pose.move ? pose.move.i : Infinity;
  if (s.sweep !== false) {
    const swept = new Path2D();
    polys.forEach((q) => {
      if (q.i > upto || q.kind === 'rapid' || q.pts.length < 2) return;
      let pts = q.pts;
      if (q.i === upto && pose) pts = pts.slice(0, -1).concat([[pose.Z, pose.X]]);
      cut.forEach((piece) => sweepPath(swept, piece, pts));
    });
    (s.oneSide ? [false] : [false, true]).forEach((mirror) => {
      model(mirror);
      ctx.save(); ctx.clip(stockPath);
      ctx.fillStyle = c.panel; ctx.fill(swept, 'nonzero');
      ctx.restore();
    });
  }
  if (s.thread) {
    const th = s.thread, d = threadDepth(r, th, pose);
    if (d > 1e-4) {
      const half = d * Math.tan((th.angle || 60) * Math.PI / 360), teeth = new Path2D();
      const zA = Math.min(th.z0, th.z1), zB = Math.max(th.z0, th.z1);
      for (let zc = zB - th.pitch / 2; zc > zA; zc -= th.pitch) {
        const hw = Math.min(half, th.pitch / 2);
        teeth.moveTo(zc - hw, th.rs); teeth.lineTo(zc, th.rs - th.side * d); teeth.lineTo(zc + hw, th.rs); teeth.closePath();
      }
      [false, true].forEach((mirror) => {
        model(mirror);
        ctx.save(); ctx.clip(stockPath);
        ctx.fillStyle = c.panel; ctx.fill(teeth);
        ctx.restore();
      });
    }
  }
  model(false);
  ctx.lineWidth = 1 / scale; ctx.strokeStyle = c['metal-edge']; ctx.stroke(stockPath);
  screen();

  // ---- centre line
  ctx.strokeStyle = c.muted; ctx.lineWidth = 1; ctx.setLineDash([12, 3, 2, 3]);
  ctx.beginPath(); ctx.moveTo(0, Y(0)); ctx.lineTo(w, Y(0)); ctx.stroke(); ctx.setLineDash([]);

  // ---- the finished outline: dashed until the job has cut it
  if (s.part && s.part.length > 1) {
    const done = !pose || !pose.move || pose.move.done > (s.feat || 0);
    const on = sel === 'part';
    (s.oneSide ? [1] : [1, -1]).forEach((sg) => {
      ctx.beginPath();
      s.part.forEach(([z, q], k) => { if (k) ctx.lineTo(X(z), Y(sg * q)); else ctx.moveTo(X(z), Y(sg * q)); });
      ctx.strokeStyle = on ? c.mark : done ? c['metal-edge'] : c.cut;
      ctx.lineWidth = on ? 2 : done ? 1.4 : 1.2;
      ctx.setLineDash(done || on ? [] : [4, 3]);
      ctx.stroke();
    });
    ctx.setLineDash([]);
  }

  // ---- where the shape breaks a rule (a result with errors, r.problem): a red ring on both halves
  if (s.marks && s.marks.length) {
    const red = getComputedStyle(document.documentElement).getPropertyValue('--error-line').trim() || '#c9372c';
    s.marks.forEach(([z, q]) => [1, -1].forEach((sg) => {
      ctx.beginPath(); ctx.arc(X(z), Y(sg * q), 10, 0, 2 * Math.PI);
      ctx.globalAlpha = 0.2; ctx.fillStyle = red; ctx.fill(); ctx.globalAlpha = 1;
      ctx.strokeStyle = red; ctx.lineWidth = 2; ctx.stroke();
    }));
  }

  // ---- levels
  const role ={ clear: c.muted, retract: c.finish, level: c.rough, bottom: c.cut, top: c.muted };
  (s.levels || []).forEach((l) => {
    const on = l.sel && l.sel === sel, colour = on ? c.mark : role[l.role] || c.muted;
    ctx.setLineDash(l.role === 'level' ? [2, 3] : [5, 4]); ctx.strokeStyle = colour; ctx.lineWidth = on ? 1.6 : 1;
    ctx.beginPath();
    if (l.axis === 'Z') { ctx.moveTo(X(l.v), Y(0)); ctx.lineTo(X(l.v), h); } else { ctx.moveTo(0, Y(l.v)); ctx.lineTo(w, Y(l.v)); }
    ctx.stroke(); ctx.setLineDash([]);
    if (l.text) {
      if (l.axis === 'Z') tag(ctx, c, l.text, X(l.v) + 4, h - 10, 'left', colour);
      else tag(ctx, c, l.text, w - 8, Y(l.v) - 9, 'right', colour);
    }
  });

  // ---- toolpath, on the tool side only
  const style = { rapid: [c.muted, 1, [4, 4]], move: [c.finish, 1, null], cut: [c.cut, 1, null], finish: [c.finish, 1.4, null] };
  ['rapid', 'move', 'cut', 'finish'].forEach((kind) => {
    const [colour, lw, dash] = style[kind];
    ctx.beginPath();
    polys.forEach((q) => {
      if (q.kind !== kind) return;
      q.pts.forEach(([z, x], k) => { if (k) ctx.lineTo(X(z), Y(x)); else ctx.moveTo(X(z), Y(x)); });
    });
    ctx.strokeStyle = colour; ctx.lineWidth = lw; ctx.setLineDash(dash || []); ctx.globalAlpha = kind === 'rapid' ? 0.7 : 0.85;
    ctx.stroke();
  });
  ctx.globalAlpha = 1; ctx.setLineDash([]);

  // ---- dimensions for the selected tile
  (s.dims || []).forEach((d) => { if (d.sel === sel) dim(ctx, c, X(d.a[0]), Y(d.a[1]), X(d.b[0]), Y(d.b[1]), d.text, c.mark); });

  // ---- the tool
  if (at) {
    ctx.beginPath();
    shape.forEach(([dz, dr], k) => { const px = X(at.Z + dz), py = Y(at.X + dr); if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
    ctx.closePath();
    ctx.globalAlpha = 0.65; ctx.fillStyle = c['cutter-3d']; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = c.text; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = c.text; ctx.beginPath(); ctx.arc(X(at.Z), Y(at.X), 2, 0, 2 * Math.PI); ctx.fill();
  }

  if (zoom) tag(ctx, c, 'Close-up at the tool', 8, 13, 'left', c.text);
  else {
    (s.labels || []).forEach((l, k) => tag(ctx, c, l.text, 8, 13 + 18 * k, 'left', l.sel && l.sel === sel ? c.mark : k ? c.muted : c.text));
    if (s.note) tag(ctx, c, s.note, w - 8, 13, 'right', c.muted);
  }

  if (opts.showZero !== false) {
    const zx = X(0), zy = Y(0);
    if (zx > 10 && zx < w - 10 && zy > 10 && zy < h - 10) drawZero(ctx, c, zx, zy, [{ letter: 'Z', dx: 1, dy: 0 }, { letter: 'X', dx: 0, dy: 1 }]);
  }
}

export const drawWhole = (canvas, r, opts) => drawLathe(canvas, r, opts, 'whole');
export const drawZoom = (canvas, r, opts) => drawLathe(canvas, r, opts, 'zoom');
