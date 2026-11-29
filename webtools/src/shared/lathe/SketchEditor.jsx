import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parseSketch, sketchText, sketchContour, sketchContourHand, arcThrough } from './sketch.js';
import { loadItem, storeItem } from '../storage.js';

/*
 * The sketch editor of Turning and Boring, over the whole window: draw the half outline from the face
 * toward the chuck with lines and arcs, round or cut corners, drag points, and type exact values in
 * the panel. Every change goes straight to the page (onChange with the sketch's text), so the
 * toolpath behind is always up to date. Geometry and its rules are in sketch.js.
 *
 * The drawing: Z across (the face on the right at Z0, the chuck to the left), the diameter upward,
 * the centre line along the bottom, the stock (or the drilled hole) and the chuck jaws drawn in.
 *
 * Props: { side, value (sketch text), stock: { dia, hole, stickout }, maxDown, maxUp (a neutral tool's steepest rise), onChange(text),
 *          onStock(setting, value) to change stockDia / preBore / stickout from their sizes, onClose }
 */
const TOOLS = [
  { id: 'select', label: 'Select', key: 'v', hint: 'Click a point or line to select it, drag points, double-click a line to add a point, Delete removes.' },
  { id: 'line', label: 'Line', key: 'l', hint: 'Click to add points after the last one; type a length and press Enter for an exact one. Esc or right-click ends.' },
  { id: 'arc', label: 'Arc', key: 'a', hint: 'Click a line to make it an arc (click again to flip it, a third time for a line). Set the radius in the panel.' },
  { id: 'fillet', label: 'Fillet', key: 'f', hint: 'Click a corner to round it with the radius beside the tools; click again to remove it.' },
  { id: 'chamfer', label: 'Chamfer', key: 'c', hint: 'Click a corner to cut it with the chamfer beside the tools; click again to remove it.' }
];
// the chuck, as drawn: jaws gripping the stock over JAW mm, standing JAW_H above it, and the chuck body behind
const JAW = 14, JAW_H = 9, BODY = 18;
const HIT = 8;            // px for picking points and lines
const SNAP = 7;           // px for lining up with other points

function colours() {
  const cs = getComputedStyle(document.documentElement), c = {};
  ['bg', 'panel', 'line', 'text', 'muted', 'accent', 'metal', 'metal-edge', 'cut', 'finish', 'mark', 'error-line'].forEach((k) => { c[k] = cs.getPropertyValue('--' + k).trim(); });
  return c;
}
const f2 = (v) => String(Math.round(v * 100) / 100);
const num = (v) => (isFinite(v) ? String(Math.round(v * 1e4) / 1e4) : '');

// A number box that redraws the sketch as you type (onPreview with each valid number) and finishes
// when left: onDone(false) keeps it, onDone(true) after Esc puts back what was there. It shows the
// current value whenever it is not being typed in.
function NumIn({ value: v, onPreview, onDone, min, step = 0.1, label, autoFocus, inputRef }) {
  const [text, setText] = useState(num(v));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(num(v)); }, [v]);
  return (
    <input type="number" aria-label={label} value={text} step={step} min={min} autoFocus={autoFocus} ref={inputRef}
      onFocus={(e) => { focused.current = true; e.target.select(); }}
      onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && isFinite(n)) onPreview(n); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
        if (e.key === 'Escape') { e.stopPropagation(); e.target.dataset.cancel = '1'; e.target.blur(); }
      }}
      onBlur={(e) => {
        focused.current = false;
        const cancel = e.target.dataset.cancel === '1';
        delete e.target.dataset.cancel;
        onDone(cancel);
        setText(num(v));
      }} />
  );
}
const clone = (sk) => ({ pts: sk.pts.map((p) => ({ ...p })) });

function gridStep(scale) {
  const want = 12 / scale;                  // at least 12 px between grid lines
  for (const g of [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50]) if (g >= want) return g;
  return 100;
}

export default function SketchEditor({ side = 1, value, stock, maxDown, maxUp = 90, hand = 'R', onChange, onStock, onClose }) {
  const [sk, setSk] = useState(() => parseSketch(value, side));
  const skRef = useRef(sk);
  const hist = useRef({ undo: [], redo: [] });
  const [tool, setTool] = useState('select');
  const [sel, setSel] = useState(null);                 // { t: 'pt' | 'seg', i }
  const [cornerSize, setCornerSize] = useState('0.5');
  const [entry, setEntry] = useState('');               // a length typed while drawing
  const [dims, setDims] = useState(true);
  // show both halves, mirrored about the centre line; remembered in this browser
  const [full, setFullState] = useState(() => loadItem('sketch-full-view', '0') === '1');
  const setFull = (v) => { setFullState(v); storeItem('sketch-full-view', v ? '1' : '0'); };
  // the points panel folds away to a thin strip on the right; remembered in this browser
  const [panelShut, setPanelShut] = useState(() => loadItem('sketch-panel-shut', '0') === '1');
  const togglePanel = () => { const v = !panelShut; setPanelShut(v); storeItem('sketch-panel-shut', v ? '1' : '0'); };
  const [, redrawTick] = useState(0);
  const canvasRef = useRef(null), boxRef = useRef(null), lenRef = useRef(null), angRef = useRef(null);
  const dimBoxes = useRef([]);                          // the sizes drawn last frame: where they are and how to change them
  const [dimEdit, setDimEdit] = useState(null);         // { x, y, value, label, apply(n) } while a size is being typed
  const view = useRef(null);                            // { scale, ox, oy }
  const mouse = useRef(null);                           // last pointer position in px, and its snapped model point
  const drag = useRef(null);
  const frame = useRef(0);
  const qStock = side > 0 ? stock.dia / 2 : stock.hole / 2;
  const check = sketchContourHand(sk, { side, qStock: side * qStock, maxDown, maxUp, hand });

  // ---- changes, with undo
  const typing = useRef(null);                          // { start, revert } while a size is being typed
  const commit = useCallback((next, keepRedo) => {
    if (typing.current) { skRef.current = next; setSk(next); onChange(sketchText(next)); return; }   // one undo step when the typing ends
    hist.current.undo.push(skRef.current);
    if (hist.current.undo.length > 200) hist.current.undo.shift();
    if (!keepRedo) hist.current.redo = [];
    skRef.current = next; setSk(next); onChange(sketchText(next));
  }, [onChange]);
  // while dragging: change without a new undo step each move
  const live = useCallback((next) => { skRef.current = next; setSk(next); onChange(sketchText(next)); }, [onChange]);
  // typing a size: each keystroke is worked out from the sketch as it was when the typing began
  const preview = (apply, n, revert) => {
    if (!typing.current) typing.current = { start: skRef.current, revert };
    live(typing.current.start);
    apply(n);
  };
  const finish = (cancel) => {
    const t = typing.current;
    if (!t) return;
    typing.current = null;
    if (cancel) { live(t.start); if (t.revert) t.revert(); return; }
    if (skRef.current !== t.start) {
      hist.current.undo.push(t.start);
      if (hist.current.undo.length > 200) hist.current.undo.shift();
      hist.current.redo = [];
      redrawTick((k) => k + 1);
    }
  };
  const undo = useCallback(() => {
    const h = hist.current; if (!h.undo.length) return;
    h.redo.push(skRef.current); const prev = h.undo.pop();
    skRef.current = prev; setSk(prev); onChange(sketchText(prev)); setSel(null);
  }, [onChange]);
  const redo = useCallback(() => {
    const h = hist.current; if (!h.redo.length) return;
    h.undo.push(skRef.current); const next = h.redo.pop();
    skRef.current = next; setSk(next); onChange(sketchText(next)); setSel(null);
  }, [onChange]);

  // the straight sections along Z whose diameter is dimensioned beside the face, smallest first
  const faceDias = () => {
    const pts = skRef.current.pts, out = [];
    for (let i = 0; i < pts.length - 1; i++) if (Math.abs(pts[i].d - pts[i + 1].d) < 1e-9 && !pts[i].arc && pts[i].z - pts[i + 1].z > 1e-9) out.push(i);
    return out.sort((a, b) => pts[a].d - pts[b].d);
  };
  const DIA_GAP = 18;          // px between the stacked diameter dimensions

  // ---- view: model (z, r) <-> screen
  const S = (z, r) => { const v = view.current; return [v.ox + z * v.scale, v.oy - r * v.scale]; };
  const M = (x, y) => { const v = view.current; return [(x - v.ox) / v.scale, (v.oy - y) / v.scale]; };
  const fit = useCallback(() => {
    const c = canvasRef.current; if (!c) return;
    const w = c.clientWidth, h = c.clientHeight, pts = skRef.current.pts;
    const zMin = Math.min(-stock.stickout - JAW - BODY, ...pts.map((p) => p.z)) - 2;      // the stock right through the chuck
    const rMax = Math.max(stock.dia / 2 + JAW_H + 6, ...pts.map((p) => p.d / 2)) + 3;     // the chuck, which stands highest
    const right = 70 + DIA_GAP * faceDias().length;          // the face dimensions and the row names
    const left = side < 0 ? 64 : 44;                          // the stock (and hole) diameters left of the jaws
    const scale = Math.max(0.5, Math.min((w - left - right) / -zMin, full ? (h - 146) / (2 * rMax) : (h - 156) / rMax));
    view.current = { scale, ox: w - right, oy: full ? 36 + rMax * scale : h - 92 };
    draw();
  }, [stock.dia, stock.stickout, full]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (view.current) fit(); }, [full]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- picking
  function pickPoint(x, y) {
    let best = null, bd = HIT;
    skRef.current.pts.forEach((p, i) => { const [px, py] = S(p.z, p.d / 2); const d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function pickSeg(x, y) {
    const pts = skRef.current.pts;
    let best = null, bd = HIT;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = S(pts[i].z, pts[i].d / 2), b = S(pts[i + 1].z, pts[i + 1].d / 2);
      let d;
      if (pts[i].arc) {
        const g = arcThrough([pts[i].z, pts[i].d / 2], [pts[i + 1].z, pts[i + 1].d / 2], pts[i].arc * side);
        if (g) { const [cx, cy] = S(g.c[0], g.c[1]); d = Math.abs(Math.hypot(x - cx, y - cy) - g.r * view.current.scale); }
      }
      if (d === undefined) {
        const ab = [b[0] - a[0], b[1] - a[1]], l2 = ab[0] * ab[0] + ab[1] * ab[1] || 1;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * ab[0] + (y - a[1]) * ab[1]) / l2));
        d = Math.hypot(a[0] + ab[0] * t - x, a[1] + ab[1] * t - y);
      }
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Snap a screen point to the model: other points' Z and Ø, horizontal / vertical from `from`, then the grid. */
  function snap(x, y, from, skip) {
    const v = view.current, g = gridStep(v.scale);
    let [z, r] = M(x, y);
    let zs = false, rs = false;
    const guides = [];
    const pts = skRef.current.pts;
    const refs = from ? [from] : [];
    pts.forEach((p, i) => { if (i !== skip) refs.push(p); });
    for (const p of refs) {
      const [px, py] = S(p.z, p.d / 2);
      if (!zs && Math.abs(px - x) < SNAP) { z = p.z; zs = true; guides.push({ z: p.z }); }
      if (!rs && Math.abs(py - y) < SNAP) { r = p.d / 2; rs = true; guides.push({ r: p.d / 2 }); }
    }
    if (!zs) z = Math.round(z / g) * g;
    if (!rs) r = Math.round(r * 2 / g) * g / 2;          // the diameter on the grid
    return { z, r: Math.max(side > 0 ? 0 : 0, r), guides };
  }

  // ---- drawing
  // always paint with the latest state, whoever asked for the frame
  const renderRef = useRef(null);
  function draw() {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; if (renderRef.current) renderRef.current(); });
  }
  function render() {
    const c = canvasRef.current; if (!c || !view.current) return;
    const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const ctx = c.getContext('2d'), col = colours(), v = view.current;
    dimBoxes.current = [];
    const hovDim = mouse.current && mouse.current.dim;
    // a size that can be clicked to type a new value: draw it, remember where it is
    const dimText = (t, x, y, edit, box) => {
      ctx.fillText(t, x, y);
      if (!edit) return;
      const tw = ctx.measureText(t).width, al = ctx.textAlign, bl = ctx.textBaseline;
      const x0 = al === 'center' ? x - tw / 2 : al === 'right' ? x - tw : x;
      const y0 = bl === 'bottom' ? y - 12 : bl === 'middle' ? y - 6 : y;
      const b = box || { x0: x0 - 2, y0: y0 - 1, x1: x0 + tw + 2, y1: y0 + 13 };
      dimBoxes.current.push({ ...b, ...edit });
      if (hovDim && hovDim.key === edit.key) { ctx.save(); ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y0 + 13); ctx.lineTo(x0 + tw, y0 + 13); ctx.stroke(); ctx.restore(); }
    };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const pts = skRef.current.pts;

    // grid
    const g = gridStep(v.scale), major = g * 5;
    const [z0] = M(0, 0), [z1] = M(w, 0), [, r1] = M(0, 0), [, r0] = M(0, h);
    for (let pass = 0; pass < 2; pass++) {
      const step = pass ? major : g;
      ctx.strokeStyle = col.line; ctx.globalAlpha = pass ? 0.55 : 0.22; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) { const x = Math.round(S(z, 0)[0]) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, h); }
      for (let r = Math.ceil(r0 / step) * step; r <= r1; r += step) { const y = Math.round(S(0, r)[1]) + 0.5; ctx.moveTo(0, y); ctx.lineTo(w, y); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // stock (and the hole), the chuck jaws, the face
    const R = stock.dia / 2, Rh = stock.hole / 2, zc = -stock.stickout;
    const halves = full ? [1, -1] : [1];
    const box2 = (z0, r0, z1, r1) => { const [ax, ay] = S(z0, r0), [bx, by] = S(z1, r1); return [Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)]; };
    const zj = zc - JAW, zb = zj - BODY, rIn = side < 0 ? Rh : 0;
    // the chuck body behind the jaws, then the stock right through the jaws to the body, the held length shaded
    ctx.fillStyle = col.muted; ctx.globalAlpha = 0.18;
    halves.forEach((sg) => ctx.fillRect(...box2(zb, 0, zj, sg * (R + JAW_H + 6))));
    ctx.globalAlpha = 0.35; ctx.fillStyle = col.metal;
    const rects = halves.map((sg) => box2(zj, sg * R, 0, sg * rIn));
    rects.forEach((q) => ctx.fillRect(...q));
    ctx.globalAlpha = 0.2; ctx.fillStyle = col.muted;
    halves.forEach((sg) => ctx.fillRect(...box2(zj, sg * R, zc, sg * rIn)));
    // the jaws
    ctx.globalAlpha = 0.55; ctx.fillStyle = col.muted;
    halves.forEach((sg) => ctx.fillRect(...box2(zj, sg * R, zc, sg * (R + JAW_H))));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = col['metal-edge']; ctx.lineWidth = 1;
    halves.forEach((sg) => { ctx.strokeRect(...box2(zj, sg * R, zc, sg * (R + JAW_H))); ctx.strokeRect(...box2(zb, 0, zj, sg * (R + JAW_H + 6))); });
    ctx.setLineDash([4, 3]);
    rects.forEach((q) => ctx.strokeRect(...q));
    ctx.setLineDash([]);
    ctx.fillStyle = col.muted; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText('chuck', S(zb + BODY / 2, 0)[0], S(0, R + JAW_H + 6)[1] - 3);
    // centre line and the face
    ctx.strokeStyle = col.muted; ctx.setLineDash([12, 3, 2, 3]);
    ctx.beginPath(); ctx.moveTo(0, S(0, 0)[1]); ctx.lineTo(w, S(0, 0)[1]); ctx.stroke();
    ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(S(0, 0)[0], 0); ctx.lineTo(S(0, 0)[0], h); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = col.muted; ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('Face Z0', S(0, 0)[0] + 4, 4);
    ctx.textBaseline = 'bottom'; ctx.fillText('centre line', S(zc, 0)[0] + 4, S(0, 0)[1] - 2);

    // the finished outline as it will be cut (corners rounded and cut), solid; the mirror half faint
    const segs = check.view || check.segs;      // a left-hand tool's outline is worked mirrored: draw it in the sketch's own frame
    const trace = (mirror) => {
      ctx.beginPath();
      segs.forEach((sg, k) => {
        const P = (q) => S(q[0], side * q[1] * (mirror ? -1 : 1));
        const a = P(sg.a);
        if (k === 0) ctx.moveTo(a[0], a[1]);
        if (sg.type === 'arc') {
          const a0 = Math.atan2(sg.a[1] - sg.c[1], sg.a[0] - sg.c[0]);
          let turn = Math.atan2(sg.b[1] - sg.c[1], sg.b[0] - sg.c[0]) - a0;
          while (turn > Math.PI) turn -= 2 * Math.PI;
          while (turn < -Math.PI) turn += 2 * Math.PI;
          const n = Math.max(4, Math.ceil(Math.abs(turn) / 0.05));
          for (let j = 1; j <= n; j++) { const t = a0 + turn * j / n; const p = P([sg.c[0] + sg.r * Math.cos(t), sg.c[1] + sg.r * Math.sin(t)]); ctx.lineTo(p[0], p[1]); }
        } else { const b = P(sg.b); ctx.lineTo(b[0], b[1]); }
      });
    };
    if (segs.length) {
      trace(false); ctx.strokeStyle = col.cut; ctx.lineWidth = 2.2; ctx.stroke();
      if (full) { trace(true); ctx.globalAlpha = 0.7; ctx.lineWidth = 1.6; ctx.stroke(); ctx.globalAlpha = 1; }
    }

    // the sketch itself: lines and arcs between the points (red where a rule is broken)
    const bad = new Set(check.bad);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = [pts[i].z, pts[i].d / 2], b = [pts[i + 1].z, pts[i + 1].d / 2];
      const on = sel && sel.t === 'seg' && sel.i === i, hov = mouse.current && mouse.current.seg === i && tool !== 'line';
      ctx.strokeStyle = bad.has(i) ? col['error-line'] : on ? col.mark : hov ? col.accent : col.text;
      ctx.lineWidth = bad.has(i) ? 3 : on || hov ? 2 : 1; ctx.setLineDash(segs.length ? [5, 3] : []);
      ctx.beginPath();
      const g2 = pts[i].arc ? arcThrough(a, b, pts[i].arc * side) : null;
      if (g2) {
        const a0 = Math.atan2(a[1] - g2.c[1], a[0] - g2.c[0]);
        let turn = Math.atan2(b[1] - g2.c[1], b[0] - g2.c[0]) - a0;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        while (turn < -Math.PI) turn += 2 * Math.PI;
        for (let j = 0; j <= 40; j++) { const t = a0 + turn * j / 40; const p = S(g2.c[0] + g2.r * Math.cos(t), g2.c[1] + g2.r * Math.sin(t)); if (j) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
      } else { const pa = S(a[0], a[1]), pb = S(b[0], b[1]); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); }
      ctx.stroke(); ctx.setLineDash([]);
    }
    // where each broken rule breaks: a red ring, so even a short piece (or a corner) shows, the mirror half too
    (check.marks || []).forEach((m) => {
      [1].concat(full ? [-1] : []).forEach((k) => {
        const c = S(m[0], side * m[1] * k);
        ctx.strokeStyle = col['error-line']; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(c[0], c[1], 9, 0, 2 * Math.PI); ctx.stroke();
        ctx.globalAlpha = 0.18; ctx.fillStyle = col['error-line']; ctx.fill(); ctx.globalAlpha = 1;
      });
    });
    // up to the stock from the last point
    if (pts.length) {
      const l = pts[pts.length - 1], a = S(l.z, l.d / 2), b = S(l.z, side > 0 ? R : Rh);
      ctx.strokeStyle = col.muted; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]);
    }

    // dimensions
    if (dims) {
      ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = col.finish; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      for (let i = 0; i < pts.length - 1; i++) {
        if (sel && sel.t === 'seg' && sel.i === i && tool === 'select') continue;    // its length box is there
        const a = pts[i], b = pts[i + 1];
        const [mx, my] = S((a.z + b.z) / 2, Math.max(a.d, b.d) / 2);
        if (Math.abs(a.d - b.d) < 1e-9 && !a.arc) continue;           // dimensioned beside the face
        if (a.arc) dimText('R' + f2(Math.abs(a.arc)), mx, my - 4, { key: 'r' + i, label: 'Arc radius', value: Math.abs(a.arc), apply: (n) => setPoint(i, { arc: Math.sign(a.arc) * n }) });
        else if (Math.abs(a.z - b.z) > 1e-9) dimText(f2(Math.hypot(a.z - b.z, (a.d - b.d) / 2)) + ' long', mx, my - 4, { key: 'l' + i, label: 'Length', value: segLength(i), apply: (n) => setLength(i, n) });   // a slope's true length
      }
      // under the centre line: each length along Z between points, then each point's distance from the face
      if (pts.length > 1) {
        const zs = [];
        pts.forEach((p) => { if (!zs.length || Math.abs(p.z - zs[zs.length - 1]) > 1e-9) zs.push(p.z); });
        // "each" above the sketch and the stock, "from face" under the centre line
        const rTop = Math.max(stock.dia / 2, ...pts.map((p) => p.d / 2));
        const y0 = S(0, full ? -rTop : 0)[1], yA = S(0, rTop)[1] - 16, yB = y0 + 22;
        const topAt = (z) => Math.max(...pts.filter((p) => Math.abs(p.z - z) < 1e-9).map((p) => p.d / 2));
        ctx.strokeStyle = col.finish; ctx.fillStyle = col.finish; ctx.lineWidth = 1; ctx.font = '11px system-ui, sans-serif';
        const arrow = (x, y, dir) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + dir * 5, y - 3); ctx.lineTo(x + dir * 5, y + 3); ctx.closePath(); ctx.fill(); };
        // extension lines down from each point's Z
        ctx.globalAlpha = 0.45; ctx.setLineDash([2, 3]);
        ctx.beginPath();
        zs.forEach((z) => {
          const x = S(z, 0)[0];
          ctx.moveTo(x, S(z, full ? -topAt(z) : 0)[1] + (full ? 6 : 3)); ctx.lineTo(x, yB + 4);   // down to "from face"
          ctx.moveTo(x, S(z, topAt(z))[1] - 6); ctx.lineTo(x, yA - 4);      // up to "each"
        });
        ctx.stroke();
        ctx.setLineDash([]); ctx.globalAlpha = 1;
        // row 1: each length, between neighbouring points
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        for (let k = 1; k < zs.length; k++) {
          const xa = S(zs[k - 1], 0)[0], xb = S(zs[k], 0)[0], L = zs[k - 1] - zs[k];
          ctx.beginPath(); ctx.moveTo(xa, yA); ctx.lineTo(xb, yA); ctx.stroke();
          if (Math.abs(xa - xb) > 14) { arrow(xa, yA, -1); arrow(xb, yA, 1); }
          const t = f2(L), tw = ctx.measureText(t).width;
          const edit = { key: 'e' + k, label: 'Length', value: L, apply: (n) => setEach(k, n) };
          const span = { x0: Math.min(xa, xb), y0: yA - 14, x1: Math.max(xa, xb), y1: yA + 5 };
          if (Math.abs(xa - xb) > tw + 4) dimText(t, (xa + xb) / 2, yA - 2, edit, span); else dimBoxes.current.push({ ...span, ...edit });
        }
        // row 2: from the face to each point, the last one the overall length
        const xf = S(0, 0)[0];
        ctx.beginPath(); ctx.moveTo(xf, yB); ctx.lineTo(S(zs[zs.length - 1], 0)[0], yB); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(xf, yB - 5); ctx.lineTo(xf, yB + 5); ctx.stroke();
        ctx.textBaseline = 'top';
        let lastX = -Infinity;
        const marks = zs.slice(1).map((z) => ({ z, x: S(z, 0)[0] }));
        // labelled from the chuck end (the overall length always shows), skipping any that would overlap
        marks.slice().reverse().forEach((m, idx) => {
          ctx.beginPath(); ctx.moveTo(m.x, yB - 4); ctx.lineTo(m.x, yB + 4); ctx.stroke();
          const t = f2(-m.z) + (idx === 0 ? ' mm' : ''), tw = ctx.measureText(t).width;
          const edit = { key: 'f' + m.z, label: 'From the face', value: -m.z, apply: (n) => setFromFace(m.z, n) };
          if (idx === 0 || m.x - tw / 2 - 4 > lastX) { dimText(t, m.x, yB + 5, edit); lastX = m.x + tw / 2; }
          else dimBoxes.current.push({ x0: m.x - 5, y0: yB - 6, x1: m.x + 5, y1: yB + 6, ...edit });
        });
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = col.muted; ctx.font = '10px system-ui, sans-serif';
        const xName = xf + 14 + DIA_GAP * faceDias().length;
        ctx.fillText('each', xName, yA); ctx.fillText('from face', xName, yB);
      }
      // the stock: its diameter (and the hole) left of the chuck jaws, and how far it stands out of the chuck along the bottom
      if (onStock) {
        const zc = -stock.stickout, xl = S(zc - JAW - BODY, 0)[0] - 14;
        const vdim = (x, r, text, edit) => {
          const yT = S(0, r)[1], yBt = S(0, full ? -r : 0)[1];
          const on = hovDim && hovDim.key === edit.key;
          ctx.strokeStyle = on ? col.mark : col.muted; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 1;
          ctx.globalAlpha = 0.45; ctx.setLineDash([2, 3]); ctx.beginPath();
          ctx.moveTo(S(zc - JAW, 0)[0] - 2, yT); ctx.lineTo(x - 4, yT);
          if (full) { ctx.moveTo(S(zc - JAW, 0)[0] - 2, yBt); ctx.lineTo(x - 4, yBt); }
          ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
          ctx.beginPath(); ctx.moveTo(x, yT); ctx.lineTo(x, yBt); ctx.stroke();
          const tip = (y, dir) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y + dir * 5); ctx.lineTo(x + 3, y + dir * 5); ctx.closePath(); ctx.fill(); };
          tip(yT, 1); if (full) tip(yBt, -1);
          ctx.save(); ctx.translate(x - 3, (yT + yBt) / 2); ctx.rotate(-Math.PI / 2);
          ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(text, 0, 0);
          ctx.restore();
          dimBoxes.current.push({ x0: x - 15, y0: yT, x1: x + 5, y1: yBt, ...edit });
        };
        vdim(xl, stock.dia / 2, 'Ø' + f2(stock.dia) + ' stock', { key: 'sd', label: 'Stock diameter', value: stock.dia, step: 1, apply: (n) => onStock('stockDia', n), revert: () => onStock('stockDia', stock.dia) });
        if (side < 0) vdim(xl - 20, stock.hole / 2, 'Ø' + f2(stock.hole) + ' hole', { key: 'sh', label: 'Drilled hole', value: stock.hole, step: 1, apply: (n) => onStock('preBore', n), revert: () => onStock('preBore', stock.hole) });
        // out of the chuck: from the jaws to the face, under everything else
        const yS = (pts.length > 1 ? S(0, full ? -Math.max(stock.dia / 2, ...pts.map((p) => p.d / 2)) : 0)[1] + 22 : S(0, 0)[1]) + 28;
        const xa = S(zc, 0)[0], xb = S(0, 0)[0];
        const on = hovDim && hovDim.key === 'so';
        ctx.strokeStyle = on ? col.mark : col.muted; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 1;
        ctx.globalAlpha = 0.45; ctx.setLineDash([2, 3]); ctx.beginPath();
        ctx.moveTo(xa, S(0, full ? -stock.dia / 2 : 0)[1] + 3); ctx.lineTo(xa, yS + 4);
        ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.moveTo(xa, yS); ctx.lineTo(xb, yS); ctx.stroke();
        const arrowH = (x, dir) => { ctx.beginPath(); ctx.moveTo(x, yS); ctx.lineTo(x + dir * 5, yS - 3); ctx.lineTo(x + dir * 5, yS + 3); ctx.closePath(); ctx.fill(); };
        arrowH(xa, 1); arrowH(xb, -1);
        ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        dimText(f2(stock.stickout) + ' out of the chuck', (xa + xb) / 2, yS + 2, { key: 'so', label: 'Stock out of the chuck', value: stock.stickout, step: 1, apply: (n) => onStock('stickout', n), revert: () => onStock('stickout', stock.stickout) },
          { x0: Math.min(xa, xb), y0: yS - 5, x1: Math.max(xa, xb), y1: yS + 15 });
      }
      // the diameters, beside the face: a line across each (from the centre line in half view), leaders back to its section
      faceDias().forEach((i, k) => {
        const p = pts[i], r = p.d / 2, x = S(0, 0)[0] + 22 + k * DIA_GAP;
        const yTop = S(0, r)[1], yBot = S(0, full ? -r : 0)[1], xEnd = S(p.z, 0)[0];
        const on = hovDim && hovDim.key === 'd' + i;
        ctx.strokeStyle = on ? col.mark : col.finish; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 1;
        ctx.globalAlpha = 0.45; ctx.setLineDash([2, 3]); ctx.beginPath();
        ctx.moveTo(xEnd + 4, yTop); ctx.lineTo(x + 4, yTop);
        if (full) { ctx.moveTo(xEnd + 4, yBot); ctx.lineTo(x + 4, yBot); }
        ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.moveTo(x, yTop); ctx.lineTo(x, yBot); ctx.stroke();
        const tip = (y, dir) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y + dir * 5); ctx.lineTo(x + 3, y + dir * 5); ctx.closePath(); ctx.fill(); };
        tip(yTop, 1); if (full) tip(yBot, -1);
        // the size along the line, reading upward
        const t = 'Ø' + f2(p.d);
        ctx.save(); ctx.translate(x - 3, (yTop + yBot) / 2); ctx.rotate(-Math.PI / 2);
        ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(t, 0, 0);
        ctx.restore();
        dimBoxes.current.push({ x0: x - 15, y0: yTop, x1: x + 5, y1: yBot, key: 'd' + i, label: 'Diameter', value: p.d, apply: (n) => setDia(i, n) });
      });
    }

    // corners: fillet and chamfer marks
    pts.forEach((p, i) => {
      if (!(p.fil > 0 || p.cham > 0)) return;
      const [px, py] = S(p.z, p.d / 2);
      ctx.fillStyle = col.finish; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      dimText(p.fil > 0 ? 'R' + f2(p.fil) : f2(p.cham) + '×45°', px + 6, py - 6,
        { key: 'c' + i, label: p.fil > 0 ? 'Fillet radius' : 'Chamfer size', value: p.fil || p.cham, apply: (n) => setPoint(i, p.fil > 0 ? { fil: n } : { cham: n }) });
    });

    // the angle box of the selected point sits beside the line leaving it toward the chuck
    const abox = angRef.current;
    if (abox && sel && sel.t === 'pt' && sel.i < pts.length - 1) {
      // along the line it sets (toward the chuck), a little to the part side of it
      const [px, py] = S(pts[sel.i].z, pts[sel.i].d / 2), [qx, qy] = S(pts[sel.i + 1].z, pts[sel.i + 1].d / 2);
      const l = Math.hypot(qx - px, qy - py) || 1, ux = (qx - px) / l, uy = (qy - py) / l;
      const along = Math.min(40, l / 2);
      abox.style.left = (px + ux * along - 30) + 'px';
      abox.style.top = (py + uy * along + side * 26) + 'px';
    }
    // the length box of the selected line follows it as the view moves
    const box = lenRef.current;
    if (box && sel && sel.t === 'seg' && sel.i < pts.length - 1) {
      const md = segMiddle(sel.i), off = 20;
      box.style.left = (md.x + md.nx * off) + 'px';
      box.style.top = (md.y - md.ny * off) + 'px';
    }

    // the points: only the one under the mouse, being dragged or selected
    pts.forEach((p, i) => {
      const [px, py] = S(p.z, p.d / 2);
      const on = sel && sel.t === 'pt' && sel.i === i, hov = mouse.current && mouse.current.pt === i;
      if (!on && !hov) return;
      ctx.fillStyle = on ? col.mark : bad.has(i) ? col['error-line'] : col.panel;
      ctx.strokeStyle = on || hov ? col.mark : col.text; ctx.lineWidth = hov ? 2 : 1.3;
      ctx.beginPath(); ctx.rect(px - 4, py - 4, 8, 8); ctx.fill(); ctx.stroke();
    });

    // drawing a line: the rubber band from the last point, with its length and angle
    const m = mouse.current;
    if (tool === 'line' && m && m.model) {
      const from = pts[pts.length - 1];
      const to = m.model;
      const [bx, by] = S(to.z, to.r);
      (m.guides || []).forEach((gd) => {
        ctx.strokeStyle = col.accent; ctx.globalAlpha = 0.6; ctx.setLineDash([2, 4]); ctx.beginPath();
        if (gd.z !== undefined) { const x = S(gd.z, 0)[0]; ctx.moveTo(x, 0); ctx.lineTo(x, h); } else { const y = S(0, gd.r)[1]; ctx.moveTo(0, y); ctx.lineTo(w, y); }
        ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      });
      if (from) {
        const [ax, ay] = S(from.z, from.d / 2);
        ctx.strokeStyle = col.accent; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        const L = Math.hypot(to.z - from.z, to.r - from.d / 2);
        const label = (entry ? 'Length: ' + entry + '▏' : f2(L) + ' mm') + '   Z' + f2(to.z) + '  Ø' + f2(to.r * 2);
        ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = col.panel; ctx.globalAlpha = 0.9; ctx.fillRect(bx + 10, by - 26, tw + 10, 18); ctx.globalAlpha = 1;
        ctx.fillStyle = col.text; ctx.fillText(label, bx + 15, by - 11);
      }
      ctx.fillStyle = col.accent; ctx.beginPath(); ctx.arc(bx, by, 3.5, 0, 2 * Math.PI); ctx.fill();
    }
  }
  renderRef.current = render;
  // redraw whenever anything shown changes
  useEffect(() => { draw(); });

  // size the canvas to its box, fit once at the start
  useLayoutEffect(() => {
    const box = boxRef.current;
    // keep the face the same distance from the right edge when the box changes width (the panel folding)
    let lastW = box.clientWidth;
    const ro = new ResizeObserver(() => {
      const w = box.clientWidth;
      if (!view.current) fit();
      else { view.current.ox += w - lastW; draw(); }
      lastW = w;
    });
    ro.observe(box);
    return () => { ro.disconnect(); cancelAnimationFrame(frame.current); };
  }, [fit]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- editing
  const lastPt = () => skRef.current.pts[skRef.current.pts.length - 1];
  function addPoint(z, r) {
    const cur = skRef.current, pts = cur.pts;
    if (!pts.length) { commit({ pts: [{ z: 0, d: Math.max(0, r * 2) }] }); return; }
    const last = pts[pts.length - 1];
    const zz = Math.min(z, last.z);                       // never back toward the face
    if (Math.abs(zz - last.z) < 1e-9 && Math.abs(r * 2 - last.d) < 1e-9) return;
    commit({ pts: pts.map((p) => ({ ...p })).concat([{ z: zz, d: Math.max(0, r * 2) }]) });
  }
  function setPoint(i, patch, isLive) {
    const next = clone(skRef.current), p = next.pts[i];
    Object.assign(p, patch);
    if (i === 0) p.z = 0;
    // keep the points in order along Z
    if (i > 0) p.z = Math.min(p.z, next.pts[i - 1].z);
    if (i < next.pts.length - 1) p.z = Math.max(p.z, next.pts[i + 1].z);
    p.d = Math.max(0, p.d);
    if (isLive) live(next); else commit(next);
  }
  function removePoint(i) {
    const pts = skRef.current.pts;
    if (pts.length <= 2) return;
    const next = clone(skRef.current);
    next.pts.splice(i, 1);
    next.pts[0].z = 0;
    commit(next); setSel(null);
  }
  function insertOnSeg(i, x, y) {
    const pts = skRef.current.pts, a = pts[i], b = pts[i + 1];
    const [z, r] = M(x, y);
    const t = Math.max(0.05, Math.min(0.95, Math.abs(b.z - a.z) > 1e-9 ? (z - a.z) / (b.z - a.z) : (r * 2 - a.d) / (b.d - a.d || 1)));
    const np = { z: a.z + (b.z - a.z) * t, d: a.d + (b.d - a.d) * t };
    const g = gridStep(view.current.scale);
    np.z = Math.round(np.z / g) * g; np.d = Math.round(np.d / g) * g;
    np.z = Math.max(Math.min(np.z, a.z), b.z);
    const next = clone(skRef.current);
    delete next.pts[i].arc;
    next.pts.splice(i + 1, 0, np);
    commit(next); setSel({ t: 'pt', i: i + 1 });
  }
  // a line's length: its end point moves along the line, and every point after it by as much
  function setLength(i, L) {
    const pts = skRef.current.pts, a = pts[i], b = pts[i + 1];
    const dz = b.z - a.z, dr = (b.d - a.d) / 2, l = Math.hypot(dz, dr);
    if (!(L > 0) || l < 1e-9 || Math.abs(L - l) < 1e-9) return;
    const mz = dz / l * (L - l), mr = dr / l * (L - l);
    const next = clone(skRef.current);
    for (let k = i + 1; k < next.pts.length; k++) { next.pts[k].z += mz; next.pts[k].d = Math.max(0, next.pts[k].d + 2 * mr); }
    commit(next);
  }
  // the angle of the line from point i - 1 to point i, measured from the face (the plane across the axis):
  // 0 a straight shoulder, 90 along the axis, over 90 getting smaller toward the chuck
  const angleIn = (i) => { const p = skRef.current.pts, a = p[i - 1], b = p[i]; return 90 - Math.atan2((b.d - a.d) / 2, a.z - b.z) * 180 / Math.PI; };
  // swing that line about point i - 1, keeping its length: point i and every point after it move with it
  function setAngle(i, fromFace) {
    if (!(i > 0) || !isFinite(fromFace)) return;
    const deg = 90 - Math.max(0, Math.min(180, fromFace));       // from the axis, for the working below
    const pts = skRef.current.pts, a = pts[i - 1], b = pts[i];
    const L = Math.hypot(a.z - b.z, (a.d - b.d) / 2);
    if (L < 1e-9) return;
    const t = Math.max(-90, Math.min(90, deg)) * Math.PI / 180;
    const mz = (a.z - L * Math.cos(t)) - b.z, mr = (a.d / 2 + L * Math.sin(t)) - b.d / 2;
    if (Math.abs(mz) < 1e-9 && Math.abs(mr) < 1e-9) return;
    const next = clone(skRef.current);
    for (let k = i; k < next.pts.length; k++) { next.pts[k].z += mz; next.pts[k].d = Math.max(0, next.pts[k].d + 2 * mr); }
    commit(next);
  }
  const segLength = (i) => { const p = skRef.current.pts, a = p[i], b = p[i + 1]; return Math.hypot(a.z - b.z, (a.d - b.d) / 2); };
  // the middle of line i on screen, and the way out from the part there (for the length box)
  function segMiddle(i) {
    const p = skRef.current.pts, a = [p[i].z, p[i].d / 2], b = [p[i + 1].z, p[i + 1].d / 2];
    let m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const g = p[i].arc ? arcThrough(a, b, p[i].arc * side) : null;
    if (g) {
      const a0 = Math.atan2(a[1] - g.c[1], a[0] - g.c[0]);
      let turn = Math.atan2(b[1] - g.c[1], b[0] - g.c[0]) - a0;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      m = [g.c[0] + g.r * Math.cos(a0 + turn / 2), g.c[1] + g.r * Math.sin(a0 + turn / 2)];
    }
    const [x, y] = S(m[0], m[1]);
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return { x, y, nx: side * dy / l, ny: -side * dx / l };   // away from the part, in (z, r)
  }

  // distinct Z values of the points, from the face
  const zList = () => { const out = []; skRef.current.pts.forEach((p) => { if (!out.length || Math.abs(p.z - out[out.length - 1]) > 1e-9) out.push(p.z); }); return out; };
  // a section's length along Z: everything from its far end on moves with it
  function setEach(k, L) {
    const zs = zList(); if (!(L > 0) || k >= zs.length) return;
    const delta = (zs[k - 1] - L) - zs[k];
    if (Math.abs(delta) < 1e-9) return;
    const next = clone(skRef.current);
    next.pts.forEach((p) => { if (p.z <= zs[k] + 1e-9) p.z += delta; });
    commit(next);
  }
  // a point's distance from the face: only the points at that Z move (between their neighbours)
  function setFromFace(z, v) {
    const zs = zList(), k = zs.findIndex((q) => Math.abs(q - z) < 1e-9);
    if (k <= 0 || !(v >= 0)) return;
    let nz = -v;
    nz = Math.min(nz, zs[k - 1]);
    if (k < zs.length - 1) nz = Math.max(nz, zs[k + 1]);
    const next = clone(skRef.current);
    next.pts.forEach((p) => { if (Math.abs(p.z - z) < 1e-9) p.z = nz; });
    commit(next);
  }
  function setDia(i, d) {
    if (!(d >= 0)) return;
    const next = clone(skRef.current);
    next.pts[i].d = d; next.pts[i + 1].d = d;
    commit(next);
  }

  function cycleArc(i) {
    const next = clone(skRef.current), a = next.pts[i], b = next.pts[i + 1];
    const chord = Math.hypot(a.z - b.z, (a.d - b.d) / 2);
    const R = Math.round(Math.max(chord, 1) * 100) / 100;
    if (!a.arc) a.arc = R; else if (a.arc > 0) a.arc = -Math.abs(a.arc); else delete a.arc;
    commit(next); setSel({ t: 'seg', i });
  }
  function toggleCorner(i, kind) {
    const size = Number(cornerSize);
    if (!(size > 0)) return;
    const next = clone(skRef.current), p = next.pts[i];
    const had = kind === 'fil' ? p.fil : p.cham;
    delete p.fil; delete p.cham;
    if (!(had > 0 && Math.abs(had - size) < 1e-9)) p[kind] = size;
    commit(next); setSel({ t: 'pt', i });
  }
  function placeByLength() {
    const L = Number(entry), last = lastPt(), m = mouse.current;
    setEntry('');
    if (!(L > 0) || !last || !m || !m.model) return;
    const dz = m.model.z - last.z, dr = m.model.r - last.d / 2, l = Math.hypot(dz, dr);
    if (l < 1e-9) return;
    addPoint(last.z + dz / l * L, last.d / 2 + dr / l * L);
  }

  // a box that has just appeared takes the keyboard once the press that opened it is over
  const focusSoon = useCallback((el) => { if (el) setTimeout(() => { if (document.body.contains(el) && document.activeElement !== el) { el.focus(); el.select(); } }, 0); }, []);

  // ---- pointer
  function pickDim(x, y) {
    const boxes = dimBoxes.current;
    for (let k = boxes.length - 1; k >= 0; k--) { const b = boxes[k]; if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return b; }
    return null;
  }
  function local(e) { const r = canvasRef.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  function onPointerDown(e) {
    // the drawing never takes keyboard focus: without this the browser moves focus to the page after
    // the press, and a size or length box that has just opened and focused itself would lose it
    e.preventDefault();
    if (document.activeElement && document.activeElement.blur && document.activeElement.closest && document.activeElement.closest('.sketch-len')) document.activeElement.blur();
    const [x, y] = local(e);
    try { canvasRef.current.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
    if (e.button === 1 || e.button === 2 && tool !== 'line' || e.shiftKey) { drag.current = { pan: true, x, y }; return; }
    if (e.button === 2) { setTool('select'); setEntry(''); return; }
    if (tool === 'line') {
      const sn = snap(x, y, lastPt());
      addPoint(sn.z, sn.r);
      return;
    }
    if (tool === 'fillet' || tool === 'chamfer') { const i = pickPoint(x, y); if (i !== null) toggleCorner(i, tool === 'fillet' ? 'fil' : 'cham'); return; }
    if (tool === 'arc') { const i = pickSeg(x, y); if (i !== null) cycleArc(i); return; }
    const dm = pickDim(x, y);
    if (dm) { setSel(null); setDimEdit({ x: (dm.x0 + dm.x1) / 2, y: (dm.y0 + dm.y1) / 2, value: dm.value, label: dm.label, apply: dm.apply, revert: dm.revert, step: dm.step, key: dm.key }); return; }
    const pi = pickPoint(x, y);
    if (pi !== null) {
      setSel({ t: 'pt', i: pi });
      drag.current = { pt: pi, x, y, moved: false, start: skRef.current };
      return;
    }
    const si = pickSeg(x, y);
    setSel(si !== null ? { t: 'seg', i: si } : null);
    if (si === null) drag.current = { pan: true, x, y };
  }
  function onPointerMove(e) {
    const [x, y] = local(e);
    const d = drag.current;
    if (d && d.pan) { if (dimEdit) setDimEdit(null); view.current.ox += x - d.x; view.current.oy += y - d.y; d.x = x; d.y = y; draw(); return; }
    if (d && d.pt !== undefined) {
      if (!d.moved && Math.hypot(x - d.x, y - d.y) < 3) return;
      if (!d.moved) { d.moved = true; hist.current.undo.push(d.start); hist.current.redo = []; }
      const sn = snap(x, y, null, d.pt);
      setPoint(d.pt, { z: sn.z, d: sn.r * 2 }, true);
      mouse.current = { x, y, guides: sn.guides, pt: d.pt };
      return;
    }
    const m = { x, y };
    if (tool === 'line') { const sn = snap(x, y, lastPt()); const last = lastPt(); m.model = { z: last ? Math.min(sn.z, last.z) : 0, r: sn.r }; m.guides = sn.guides; }
    else if (tool === 'arc') m.seg = pickSeg(x, y);
    else {
      m.pt = pickPoint(x, y);
      if (m.pt === null && tool === 'select') { m.dim = pickDim(x, y); if (!m.dim) m.seg = pickSeg(x, y); }
    }
    mouse.current = m;
    canvasRef.current.style.cursor = tool === 'line' ? 'crosshair' : m.dim ? 'text' : (m.pt !== null && m.pt !== undefined) || (m.seg !== null && m.seg !== undefined) ? 'pointer' : 'default';
    draw();
  }
  function onPointerUp() { drag.current = null; }
  function onDoubleClick(e) {
    if (tool !== 'select') { if (tool === 'line') { setTool('select'); setEntry(''); } return; }
    const [x, y] = local(e);
    if (pickPoint(x, y) !== null) return;
    const si = pickSeg(x, y);
    if (si !== null) insertOnSeg(si, x, y);
  }
  function onWheel(e) {
    e.preventDefault();
    const [x, y] = local(e), v = view.current;
    const k = Math.exp(-e.deltaY * 0.0015), ns = Math.max(0.3, Math.min(400, v.scale * k)), kk = ns / v.scale;
    v.ox = x - (x - v.ox) * kk; v.oy = y - (y - v.oy) * kk; v.scale = ns;
    draw();
  }
  useEffect(() => {
    const c = canvasRef.current;
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  });

  // ---- keys
  useEffect(() => {
    function onKey(e) {
      const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (typing) return;
      if (tool === 'line' && /^[0-9.]$/.test(e.key)) { setEntry((s) => s + e.key); e.preventDefault(); return; }
      if (tool === 'line' && e.key === 'Backspace' && entry) { setEntry((s) => s.slice(0, -1)); e.preventDefault(); return; }
      if (tool === 'line' && e.key === 'Enter') { placeByLength(); e.preventDefault(); return; }
      if (e.key === 'Escape') { if (tool !== 'select') { setTool('select'); setEntry(''); } else if (sel) setSel(null); else onClose(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel && sel.t === 'pt') { removePoint(sel.i); e.preventDefault(); return; }
      const t = TOOLS.find((q) => q.key === e.key.toLowerCase());
      if (t && !e.ctrlKey && !e.metaKey && !e.altKey) { setTool(t.id); setEntry(''); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => { redrawTick((n) => n + 1); }, [tool]);

  // ---- panel
  const pts = sk.pts;
  const sp = sel && sel.t === 'pt' ? pts[sel.i] : null;
  const ss = sel && sel.t === 'seg' && sel.i < pts.length - 1 ? pts[sel.i] : null;
  const hint = TOOLS.find((t) => t.id === tool).hint;

  return (
    <div className="sketch-editor" role="dialog" aria-label="Sketch the profile">
      <div className="sketch-bar">
        <strong className="sketch-title">{side > 0 ? 'Turning' : 'Boring'} sketch</strong>
        <div className="sketch-tools" role="toolbar">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" className={'quiet' + (tool === t.id ? ' on' : '')} aria-pressed={tool === t.id}
              title={t.label + ' (' + t.key.toUpperCase() + '): ' + t.hint} onClick={() => { setTool(t.id); setEntry(''); }}>{t.label}</button>
          ))}
          <label className="inline sketch-size" title="Radius for Fillet, size for Chamfer">
            <input type="number" min="0" step="0.1" value={cornerSize} onChange={(e) => setCornerSize(e.target.value)} aria-label="Fillet radius or chamfer size" /> mm
          </label>
        </div>
        <div className="sketch-tools">
          <button type="button" className="quiet" title="Undo (Ctrl+Z)" onClick={undo} disabled={!hist.current.undo.length}>Undo</button>
          <button type="button" className="quiet" title="Redo (Ctrl+Y)" onClick={redo} disabled={!hist.current.redo.length}>Redo</button>
          <button type="button" className="quiet" title="Show the whole sketch" onClick={fit}>Fit</button>
          <label className="inline"><input type="checkbox" checked={dims} onChange={(e) => setDims(e.target.checked)} /> Sizes</label>
          <button type="button" className="quiet" aria-pressed={full} title={full ? 'Show only the top half, as you draw it' : 'Show both halves, mirrored about the centre line'}
            onClick={() => setFull(!full)}>{full ? 'Half view' : 'Full view'}</button>
          <button type="button" className="quiet" title="Start again from one point on the face" onClick={() => { commit({ pts: [{ z: 0, d: side > 0 ? Math.round(stock.dia * 0.6) : Math.round(stock.hole + 4) }] }); setSel(null); setTool('line'); }}>New</button>
          <button type="button" onClick={onClose}>Done</button>
        </div>
      </div>
      <div className={'sketch-main' + (panelShut ? ' panel-shut' : '')}>
        <div className="sketch-canvas" ref={boxRef}>
          <canvas ref={canvasRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerLeave={() => { mouse.current = null; draw(); }} onDoubleClick={onDoubleClick} onContextMenu={(e) => e.preventDefault()} />
          <p className="sketch-hint">{hint} Wheel zooms at the mouse; drag empty space or shift-drag to move.</p>
          {dimEdit && (
            <div className="sketch-len" style={{ left: dimEdit.x + 'px', top: dimEdit.y + 'px' }}>
              <NumIn key={dimEdit.key} label={dimEdit.label} value={dimEdit.value} min="0" step={dimEdit.step || 0.1} autoFocus inputRef={focusSoon}
                onPreview={(n) => preview(dimEdit.apply, n, dimEdit.revert)}
                onDone={(cancel) => { finish(cancel); setDimEdit(null); }} />
              <span>mm</span>
            </div>
          )}
          {sel && sel.t === 'pt' && sel.i < pts.length - 1 && tool === 'select' && (
            <div className="sketch-len sketch-ang" ref={angRef} title={'Angle of the line from point ' + (sel.i + 1) + ' to ' + (sel.i + 2) + ' (toward the chuck), measured from the face: 0 is a straight shoulder, 90 along the axis, over 90 gets smaller toward the chuck'}>
              <span>∠</span>
              <NumIn key={'ang' + sel.i} label={'Angle of the line from point ' + (sel.i + 1) + ' toward the chuck'} value={Math.round(angleIn(sel.i + 1) * 100) / 100} min="0" max="180" step={1}
                onPreview={(n) => preview((x) => setAngle(sel.i + 1, x), n)} onDone={finish} />
              <span>°</span>
            </div>
          )}
          {sel && sel.t === 'seg' && sel.i < pts.length - 1 && tool === 'select' && (
            <div className="sketch-len" ref={lenRef}>
              <NumIn key={'seg' + sel.i} label={'Length of line ' + (sel.i + 1) + ' to ' + (sel.i + 2)} value={segLength(sel.i)} min="0" autoFocus inputRef={focusSoon}
                onPreview={(n) => preview((x) => setLength(sel.i, x), n)}
                onDone={(cancel) => finish(cancel)} />
              <span>{pts[sel.i].arc ? 'mm chord' : 'mm'}</span>
            </div>
          )}
        </div>
        {panelShut ? (
          <aside className="sketch-panel shut">
            <button type="button" className="side-toggle" aria-expanded="false" title="Show the points panel" onClick={togglePanel}>‹</button>
            {check.errors.length > 0 && <span className="sketch-shut-err" title={check.errors.join(' ')}>!</span>}
          </aside>
        ) : (
        <aside className="sketch-panel">
          <button type="button" className="side-toggle sketch-panel-hide" aria-expanded="true" title="Hide the points panel" onClick={togglePanel}>›</button>
          {check.errors.length > 0 && <div className="sketch-errors">{check.errors.map((t) => <p key={t} className="msg error">{t}</p>)}</div>}
          {sp && (
            <section>
              <h3>Point {sel.i + 1}{sel.i === 0 ? ' (on the face)' : ''}</h3>
              <label>Z <NumIn label="Z" value={sp.z} onPreview={(n) => preview((n) => setPoint(sel.i, { z: n }), n)} onDone={finish} step={0.5} /></label>
              <label>Ø <NumIn label="Diameter" value={sp.d} min="0" onPreview={(n) => preview((n) => setPoint(sel.i, { d: n }), n)} onDone={finish} /></label>
              {sel.i < pts.length - 1 && <label>Angle from face <span className="unit">° next line</span> <NumIn label="Angle of the line toward the chuck" value={Math.round(angleIn(sel.i + 1) * 100) / 100} min="0" max="180" step={1} onPreview={(n) => preview((n) => setAngle(sel.i + 1, n), n)} onDone={finish} /></label>}
              <label>Corner
                <select value={sp.fil > 0 ? 'fil' : sp.cham > 0 ? 'cham' : ''} onChange={(e) => {
                  const next = clone(skRef.current), p = next.pts[sel.i], size = p.fil || p.cham || Number(cornerSize) || 0.5;
                  delete p.fil; delete p.cham; if (e.target.value) p[e.target.value] = size; commit(next);
                }}>
                  <option value="">Sharp</option><option value="fil">Fillet</option><option value="cham">Chamfer</option>
                </select>
              </label>
              {(sp.fil > 0 || sp.cham > 0) && (
                <label>{sp.fil > 0 ? 'Radius' : 'Size'} <NumIn label="Corner size" value={sp.fil || sp.cham} min="0" onPreview={(n) => preview((n) => setPoint(sel.i, sp.fil > 0 ? { fil: n } : { cham: n }), n)} onDone={finish} /></label>
              )}
              <button type="button" className="quiet danger" disabled={pts.length <= 2} onClick={() => removePoint(sel.i)}>Delete point</button>
            </section>
          )}
          {ss && (
            <section>
              <h3>Line {sel.i + 1} to {sel.i + 2}</h3>
              <label>{ss.arc ? 'Chord length' : 'Length'} <NumIn label="Length" value={segLength(sel.i)} min="0" onPreview={(n) => preview((n) => setLength(sel.i, n), n)} onDone={finish} /></label>
              <p className="sketch-info">{f2(Math.atan2(Math.abs(pts[sel.i + 1].d - ss.d) / 2, Math.abs(ss.z - pts[sel.i + 1].z)) * 180 / Math.PI)}° to the axis. A new length moves the points after it along with the end.</p>
              <label>Shape
                <select value={!ss.arc ? 'line' : ss.arc > 0 ? 'out' : 'in'} onChange={(e) => {
                  const next = clone(skRef.current), a = next.pts[sel.i], b = next.pts[sel.i + 1];
                  const R = Math.abs(a.arc) || Math.round(Math.max(1, Math.hypot(a.z - b.z, (a.d - b.d) / 2)) * 100) / 100;
                  if (e.target.value === 'line') delete a.arc; else a.arc = e.target.value === 'out' ? R : -R;
                  commit(next);
                }}>
                  <option value="line">Straight</option><option value="out">Arc, bulging out</option><option value="in">Arc, curving in</option>
                </select>
              </label>
              {ss.arc ? <label>Radius <NumIn label="Arc radius" value={Math.abs(ss.arc)} min="0" onPreview={(n) => preview((n) => setPoint(sel.i, { arc: Math.sign(ss.arc) * Math.abs(n) }), n)} onDone={finish} /></label> : null}
              <button type="button" className="quiet" onClick={() => insertOnSeg(sel.i, ...S((ss.z + pts[sel.i + 1].z) / 2, (ss.d + pts[sel.i + 1].d) / 4))}>Add a point in the middle</button>
            </section>
          )}
          <section>
            <h3>Points</h3>
            <table className="sketch-pts">
              <thead><tr><th>#</th><th>Z</th><th>Ø</th><th /></tr></thead>
              <tbody>
                {pts.map((p, i) => (
                  <tr key={i} className={(sp && sel.i === i ? 'on' : '') + (check.bad.indexOf(i) >= 0 ? ' bad' : '')} onClick={() => setSel({ t: 'pt', i })}>
                    <td>{i + 1}</td><td>{f2(p.z)}</td><td>{f2(p.d)}</td>
                    <td className="sketch-corner">{p.fil > 0 ? 'R' + f2(p.fil) : p.cham > 0 ? f2(p.cham) + '×45' : ''}{p.arc ? (p.fil || p.cham ? ' ' : '') + (p.arc > 0 ? '⌒' : '⌣') + f2(Math.abs(p.arc)) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint">Z from the face (negative toward the {side > 0 ? 'chuck' : 'bottom'}), Ø the diameter. After the last point the outline runs straight {side > 0 ? 'up' : 'out'} to the {side > 0 ? 'stock' : 'drilled hole'}.</p>
          </section>
        </aside>
        )}
      </div>
    </div>
  );
}
