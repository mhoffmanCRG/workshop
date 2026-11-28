/*
 * A navigation cube in the top-right corner of a 3D preview, as in Fusion 360. It turns with the view;
 * click a face, edge or corner to swing the view round to look from there, drag it to orbit, and the
 * house above it goes back to the starting view.
 *
 * Every 3D preview here turns its world the same way: yaw about the vertical (world z), then pitch
 * toward the viewer. On screen, world vectors map to
 *   right = (cos yaw, -sin yaw, 0)    up = (sin pitch sin yaw, sin pitch cos yaw, cos pitch)
 * and the viewer looks from the direction n = (-sin yaw cos pitch, -cos yaw cos pitch, sin pitch).
 * Faces are named as seen by someone at the front (-y) looking at the machine; for the lathe that is
 * the operator, and Top looks down on the plane the tool moves in, as AXIS shows a lathe.
 *
 * createViewCube(box, { get() -> [yaw, pitch], set(yaw, pitch), home(), axes: [{ dir: [x, y, z], label, colour }] })
 * box: the positioned element the cube goes in. Call cube.draw() whenever the view has turned.
 */

const SIZE = 92;            // CSS px
const S = 22;               // half the cube's edge on screen
const EDGE = 0.62;          // where a face's centre region ends and its edge strips begin (face half = 1)

const FACES = [
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], label: 'FRONT' },
  { n: [0, 1, 0], u: [-1, 0, 0], v: [0, 0, 1], label: 'BACK' },
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], label: 'RIGHT' },
  { n: [-1, 0, 0], u: [0, -1, 0], v: [0, 0, 1], label: 'LEFT' },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], label: 'TOP' },
  { n: [0, 0, -1], u: [1, 0, 0], v: [0, -1, 0], label: 'BOTTOM' }
];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cell = (t) => (t > EDGE ? 1 : t < -EDGE ? -1 : 0);
const BANDS = [[-1, -EDGE], [-EDGE, EDGE], [EDGE, 1]];

function basis(yaw, pitch) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return { right: [cy, -sy, 0], up: [sp * sy, sp * cy, cp], toward: [-sy * cp, -cy * cp, sp] };
}

/** The view looking from direction d (need not be unit); straight up or down keeps the nearest square yaw. */
function viewFrom(d, yaw) {
  const l = Math.hypot(d[0], d[1], d[2]), n = d.map((q) => q / l);
  const pitch = Math.asin(Math.max(-1, Math.min(1, n[2])));
  if (Math.hypot(n[0], n[1]) < 1e-6) return [Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2), pitch];
  return [Math.atan2(-n[0], -n[1]), pitch];
}

function colours() {
  const cs = getComputedStyle(document.documentElement), c = {};
  ['panel', 'line', 'text', 'muted', 'accent', 'bg'].forEach((k) => { c[k] = cs.getPropertyValue('--' + k).trim(); });
  return c;
}

export function createViewCube(box, opts) {
  const wrap = document.createElement('div');
  wrap.className = 'view-cube';
  const canvas = document.createElement('canvas');
  canvas.title = 'Click a face, edge or corner to look from there; drag to turn the view';
  const homeBtn = document.createElement('button');
  homeBtn.type = 'button';
  homeBtn.className = 'view-cube-home';
  homeBtn.title = 'Back to the starting view';
  homeBtn.setAttribute('aria-label', 'Back to the starting view');
  homeBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 8 8 2.5 14 8M4 6.5V13.5H12V6.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  wrap.appendChild(homeBtn);
  wrap.appendChild(canvas);
  box.appendChild(wrap);

  let hover = null, anim = 0, drag = null;

  // the faces seen from here, each with its 2D frame: screen = c + a * U + b * V for face point (a, b)
  function visible() {
    const [yaw, pitch] = opts.get(), B = basis(yaw, pitch);
    const P = (q) => [SIZE / 2 + S * dot(q, B.right), SIZE / 2 - S * dot(q, B.up)];
    return FACES.filter((f) => dot(f.n, B.toward) > 1e-3).map((f) => {
      const c = P(f.n), pu = P(add(f.n, f.u)), pv = P(add(f.n, f.v));
      return { f, c, U: [pu[0] - c[0], pu[1] - c[1]], V: [pv[0] - c[0], pv[1] - c[1]], facing: dot(f.n, B.toward) };
    });
  }

  // where on the cube a point of the canvas is: the direction to look from, or null
  function hit(x, y) {
    for (const s of visible()) {
      const det = s.U[0] * s.V[1] - s.U[1] * s.V[0];
      if (Math.abs(det) < 1e-6) continue;
      const dx = x - s.c[0], dy = y - s.c[1];
      const a = (dx * s.V[1] - dy * s.V[0]) / det, b = (s.U[0] * dy - s.U[1] * dx) / det;
      if (Math.abs(a) <= 1 && Math.abs(b) <= 1) return add(add(s.f.n, s.f.u, cell(a)), s.f.v, cell(b));
    }
    return null;
  }
  const same = (p, q) => p && q && p[0] === q[0] && p[1] === q[1] && p[2] === q[2];

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(SIZE * dpr)) { canvas.width = canvas.height = Math.round(SIZE * dpr); }
    const ctx = canvas.getContext('2d'), c = colours();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);
    const faces = visible();
    const at = (s, a, b) => [s.c[0] + a * s.U[0] + b * s.V[0], s.c[1] + a * s.U[1] + b * s.V[1]];
    const quad = (s, a0, a1, b0, b1) => {
      ctx.beginPath();
      [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].forEach(([a, b], i) => { const p = at(s, a, b); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
      ctx.closePath();
    };
    faces.forEach((s) => {
      quad(s, -1, 1, -1, 1);
      ctx.fillStyle = c.bg; ctx.fill();
      // shade the faces turned away a little, so the cube reads as solid
      ctx.fillStyle = 'rgba(128,128,128,' + (0.22 * (1 - s.facing)).toFixed(3) + ')'; ctx.fill();
      // the region under the mouse, on every face it shows on
      if (hover) {
        BANDS.forEach(([a0, a1], i) => BANDS.forEach(([b0, b1], j) => {
          if (!same(add(add(s.f.n, s.f.u, i - 1), s.f.v, j - 1), hover)) return;
          quad(s, a0, a1, b0, b1);
          ctx.globalAlpha = 0.45; ctx.fillStyle = c.accent; ctx.fill(); ctx.globalAlpha = 1;
        }));
      }
      quad(s, -1, 1, -1, 1);
      ctx.strokeStyle = c.muted; ctx.lineWidth = 1.2; ctx.lineJoin = 'round'; ctx.stroke();
      // the name, lying on the face
      const det = s.U[0] * s.V[1] - s.U[1] * s.V[0];
      if (Math.abs(det) > 40) {
        ctx.save();
        ctx.setTransform(dpr * s.U[0] / 40, dpr * s.U[1] / 40, -dpr * s.V[0] / 40, -dpr * s.V[1] / 40, dpr * s.c[0], dpr * s.c[1]);
        ctx.fillStyle = c.text; ctx.font = '700 ' + (s.f.label.length > 5 ? 15 : 18) + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(s.f.label, 0, 1);
        ctx.restore();
      }
    });
    // the machine axes, from the corner where they all start
    const [yaw, pitch] = opts.get(), B = basis(yaw, pitch);
    const P = (q) => [SIZE / 2 + S * dot(q, B.right), SIZE / 2 - S * dot(q, B.up)];
    const axes = opts.axes || [];
    const o = [-1, -1, -1];
    axes.forEach((ax) => ax.dir.forEach((d, k) => { if (d < 0) o[k] = 1; }));
    axes.forEach((ax) => {
      const a = P(o), b = P(add(o, ax.dir, 2.3)), colour = getComputedStyle(document.documentElement).getPropertyValue(ax.colour).trim();
      ctx.strokeStyle = colour; ctx.lineWidth = 2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (l > 8) {
        ctx.fillStyle = colour; ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(ax.label, b[0] + dx / l * 6, b[1] + dy / l * 6);
      }
    });
  }

  // swing round to look from direction d
  function goTo(d) {
    cancelAnimationFrame(anim);
    const [y0, p0] = opts.get(), [y1, p1] = viewFrom(d, y0);
    let dy = y1 - y0;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now(), T = reduce ? 0 : 350;
    const step = (now) => {
      const t = T ? Math.min(1, (now - t0) / T) : 1, e = t * t * (3 - 2 * t);
      opts.set(y0 + dy * e, p0 + (p1 - p0) * e);
      if (t < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }

  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function onMove(e) {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) {
        const [yaw, pitch] = opts.get();
        opts.set(yaw - (e.clientX - drag.lx) * 0.012, Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch + (e.clientY - drag.ly) * 0.012)));
      }
      drag.lx = e.clientX; drag.ly = e.clientY;
      return;
    }
    const h = hit(...local(e));
    if (!same(h, hover)) { hover = h; canvas.style.cursor = h ? 'pointer' : 'grab'; draw(); }
  }
  function onDown(e) {
    e.stopPropagation();
    cancelAnimationFrame(anim);
    drag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
  }
  function onUp(e) {
    if (!drag) return;
    const clicked = !drag.moved;
    drag = null;
    if (clicked) { const h = hit(...local(e)); if (h) goTo(h); }
  }
  function onLeave() { if (!drag && hover) { hover = null; draw(); } }
  const stop = (e) => e.stopPropagation();
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('dblclick', stop);
  canvas.addEventListener('wheel', stop);
  homeBtn.addEventListener('click', () => opts.home());

  return {
    draw,
    dispose() { cancelAnimationFrame(anim); wrap.remove(); }
  };
}
