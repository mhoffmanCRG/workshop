/*
 * 3D preview of a lathe page, drawn as a wireframe on a plain 2D canvas (orthographic, orbit with the
 * mouse), like the milling preview and for the same reason: GL in the AXIS Tools tab is software only.
 * Shows the stock and the finished shape as surfaces of revolution (end rings, rings at each corner
 * and the outline lines along the sides), a thread as a helix, keyways as slots in the bore, the
 * toolpath and the tool in the plane they move in, and the program zero.
 *
 * Lathe positions (X radius toward the operator, Z along the spindle) map to the view's world as
 * x = Z (right), y = -X (toward the viewer), z = up. A point at radius r and angle t round the spindle
 * is (Z, -r cos t, r sin t), so t = 0 is the tool side.
 */
import { movePoints } from '../toolpath/view3d.js';
import { createViewCube } from '../viewcube.js';

function colours() {
  const cs = getComputedStyle(document.documentElement), c = {};
  ['metal', 'metal-edge', 'cut', 'finish', 'rough', 'muted', 'text', 'panel', 'cutter-3d', 'axis-x', 'axis-z', 'error-line'].forEach((k) => {
    c[k] = cs.getPropertyValue('--' + k).trim();
  });
  return c;
}

const DEFAULT_VIEW = { yaw: -0.35, pitch: 0.5, zoom: 1, panX: 0, panY: 0 };
const RING = 64;
const W = (z, x) => [z, -x, 0];                       // a point in the plane the tool moves in
const R = (z, r, t) => [z, -r * Math.cos(t), r * Math.sin(t)];

export function createLatheView3d(canvas) {
  const view = { ...DEFAULT_VIEW };
  const show = { path: true, cutter: true, part: true, zero: true };
  let pose = null, scene = null, frame = 0;
  const box = canvas.parentElement;
  // the navigation cube in the top-right corner (shared/viewcube.js)
  const cube = createViewCube(box, {
    get: () => [view.yaw, view.pitch],
    set: (yaw, pitch) => { view.yaw = yaw; view.pitch = pitch; draw(); },
    home: () => onReset(),
    axes: [{ dir: [1, 0, 0], label: 'Z', colour: '--axis-z' }, { dir: [0, -1, 0], label: 'X', colour: '--axis-x' }]
  });
  const labels = ['x', 'z'].map((k) => {
    const el = document.createElement('span');
    el.className = 'axis-label axis-' + k;
    el.textContent = k.toUpperCase();
    el.style.display = 'none';
    box.appendChild(el);
    return el;
  });

  function build(r) {
    const s = r.scene, st = s.stock;
    const paths = [];
    let from = r.program.start, cur = null;
    r.program.moves.forEach((m) => {
      if (m.kind === 'dwell') return;
      const pts = movePoints(from, m).map((q) => W(q[2], q[0]));
      if (cur && cur.kind === m.kind) cur.pts.push(...pts.slice(1));
      else { cur = { kind: m.kind, pts }; paths.push(cur); }
      from = m;
    });
    const zBack = st.z1 - 10;
    const stockProfile = [[zBack, st.r], [st.z0, st.r]];
    const inner = st.rIn > 0 ? [[zBack, st.rIn], [st.z0, st.rIn]] : null;
    let helix = null;
    if (s.thread) {
      const th = s.thread, zA = Math.min(th.z0, th.z1), zB = Math.max(th.z0, th.z1);
      const turns = (zB - zA) / th.pitch, n = Math.min(4000, Math.ceil(turns * 24));
      const rr = th.rs - th.side * th.depth / 2;
      helix = [];
      for (let i = 0; i <= n; i++) { const f = i / n; helix.push(R(zB - f * (zB - zA), rr, f * turns * 2 * Math.PI)); }
    }
    const all = [[0, 0, 0], R(zBack, st.r, Math.PI / 2), R(zBack, st.r, -Math.PI / 2), R(st.z0, st.r, 0), R(st.z0, st.r, Math.PI)];
    paths.forEach((p) => all.push(...p.pts));
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    all.forEach((q) => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } });
    const centre = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    const size = Math.max(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), 1);
    // keyways: the edges of each slot, the first on the tool side and the rest evenly round the bore;
    // (x, y) is out along the keyway and across it, turned to angle a round the spindle
    let slots = null;
    if (s.slot) {
      const k = s.slot, rw = Math.sqrt(Math.max(0, k.rb * k.rb - k.hw * k.hw));
      const P = (z, x, y, a) => [z, -(x * Math.cos(a) - y * Math.sin(a)), x * Math.sin(a) + y * Math.cos(a)];
      slots = [];
      for (let i = 0; i < k.count; i++) {
        const a = i * 2 * Math.PI / k.count, lines = [];
        const end = (z) => [P(z, rw, -k.hw, a), P(z, k.r1, -k.hw, a), P(z, k.r1, k.hw, a), P(z, rw, k.hw, a)];
        lines.push(end(k.z0), end(k.z1));
        [[k.r1, -k.hw], [k.r1, k.hw], [rw, -k.hw], [rw, k.hw]].forEach(([x, y]) => lines.push([P(k.z0, x, y, a), P(k.z1, x, y, a)]));
        slots.push(lines);
      }
    }
    return { paths, stockProfile, inner, part: s.slot ? null : s.part || null, slots, feat: s.feat || 0, helix, centre, size, shape: s.tool.shape, rest: s.rest, marks: s.marks || null };
  }

  function draw() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; render(); });
  }

  function render() {
    cube.draw();
    const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if (!(w > 0 && h > 0)) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    labels.forEach((el) => { el.style.display = 'none'; });
    if (!scene) return;
    const c = colours(), s = scene;
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const scale = Math.min(w, h) / s.size * 0.95 * view.zoom;
    const lin = (q) => { const xr = q[0] * cy - q[1] * sy, yr = q[0] * sy + q[1] * cy; return [xr * scale, -(q[2] * cp + yr * sp) * scale]; };
    const proj = (q) => { const v = lin([q[0] - s.centre[0], q[1] - s.centre[1], q[2] - s.centre[2]]); return [w / 2 + view.panX + v[0], h / 2 + view.panY + v[1]]; };
    const poly = (pts, colour, width, dash) => {
      if (pts.length < 2) return;
      ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.setLineDash(dash || []);
      ctx.beginPath();
      pts.forEach((q, i) => { const v = proj(q); if (i) ctx.lineTo(v[0], v[1]); else ctx.moveTo(v[0], v[1]); });
      ctx.stroke();
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // the angle round the spindle where a surface of revolution shows its outline: the side of each
    // ring that lies furthest from the spindle on screen
    const ax = lin([1, 0, 0]), al = Math.hypot(ax[0], ax[1]) || 1, n = [-ax[1] / al, ax[0] / al];
    const ey = lin([0, -1, 0]), ez = lin([0, 0, 1]);
    const tSide = Math.atan2(n[0] * ez[0] + n[1] * ez[1], n[0] * ey[0] + n[1] * ey[1]);
    const ring = (z, r) => { const out = []; for (let i = 0; i <= RING; i++) out.push(R(z, r, i / RING * 2 * Math.PI)); return out; };
    const revolved = (profile, colour, width, dash, rings) => {
      if (rings) profile.forEach(([z, r]) => { if (r > 1e-6) poly(ring(z, r), colour, width * 0.8, dash); });
      // the outline along the sides; square faces show as their rings, not as lines to the centre
      const runs = [];
      profile.forEach((q, i) => {
        if (i && Math.abs(q[0] - profile[i - 1][0]) < 1e-9) { runs.push([q]); return; }
        if (!runs.length) runs.push([]);
        runs[runs.length - 1].push(q);
      });
      runs.forEach((run) => [tSide, tSide + Math.PI].forEach((t) => poly(run.map(([z, r]) => R(z, Math.max(r, 0), t)), colour, width, dash)));
    };

    if (show.part) {
      revolved(s.stockProfile, c['metal-edge'], 0.8, null, true);
      if (s.inner) revolved(s.inner, c['metal-edge'], 0.8, [3, 3], true);
      if (s.part) {
        const done = !pose || !pose.move || pose.move.done > s.feat;
        // corners only: the rings where the outline turns sharply (not every small step round an arc)
        const corners = s.part.filter((q, i, a) => {
          if (i === 0 || i === a.length - 1) return true;
          const u = [q[0] - a[i - 1][0], q[1] - a[i - 1][1]], v = [a[i + 1][0] - q[0], a[i + 1][1] - q[1]];
          const lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
          if (lu < 1e-9 || lv < 1e-9) return false;
          return Math.abs(u[0] * v[1] - u[1] * v[0]) / (lu * lv) > Math.sin(0.3);
        });
        revolved(s.part, done ? c.cut : c.muted, done ? 1.4 : 1, done ? null : [4, 3], false);
        corners.forEach(([z, r]) => { if (r > 1e-6) poly(ring(z, r), done ? c.cut : c.muted, done ? 1 : 0.8, done ? null : [4, 3]); });
      }
      if (s.slots) {
        s.slots.forEach((lines, i) => {
          const done = !pose || !pose.move || pose.move.done > i;
          lines.forEach((l) => poly(l, done ? c.cut : c.muted, done ? 1.4 : 1, done ? null : [4, 3]));
        });
      }
      if (s.helix && (!pose || !pose.move || pose.move.done > s.feat)) poly(s.helix, c.cut, 1);
    }
    // where the shape breaks a rule (a result with errors): a red ring round the spindle there, and a dot on the tool side
    if (s.marks) {
      s.marks.forEach(([z, r]) => {
        if (r > 1e-6) poly(ring(z, r), c['error-line'], 2.5);
        const v = proj(W(z, r));
        ctx.globalAlpha = 0.25; ctx.fillStyle = c['error-line']; ctx.beginPath(); ctx.arc(v[0], v[1], 10, 0, 2 * Math.PI); ctx.fill(); ctx.globalAlpha = 1;
        ctx.strokeStyle = c['error-line']; ctx.lineWidth = 2; ctx.setLineDash([]); ctx.stroke();
      });
    }
    if (show.path) {
      const style = { rapid: [c.muted, 1, [4, 4]], move: [c.finish, 1.2], cut: [c.cut, 1.6], finish: [c.finish, 1.6] };
      s.paths.forEach((seg) => { const st = style[seg.kind] || style.move; poly(seg.pts, st[0], st[1], st[2]); });
    }
    if (show.zero) {
      const o = proj([0, 0, 0]), len = s.size * 0.12;
      [['x', [0, -1, 0]], ['z', [1, 0, 0]]].forEach(([k, d], i) => {
        const e = proj([d[0] * len, d[1] * len, d[2] * len]);
        ctx.setLineDash([]); ctx.strokeStyle = c['axis-' + k]; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(e[0], e[1]); ctx.stroke();
        const el = labels[i], dx = e[0] - o[0], dy = e[1] - o[1], dl = Math.hypot(dx, dy) || 1;
        el.style.display = '';
        el.style.left = (e[0] + dx / dl * 10) + 'px';
        el.style.top = (e[1] + dy / dl * 10) + 'px';
      });
      ctx.fillStyle = c.text; ctx.beginPath(); ctx.arc(o[0], o[1], 3, 0, 2 * Math.PI); ctx.fill();
    }
    if (show.cutter) {
      const at = pose || s.rest;
      if (at) {
        // the tool outline in its plane, given a little thickness so it reads from any angle
        // the true outline, hollows and all: both faces and the strip round the edge, as one fill
        const t = 2.5;
        const face = (k) => s.shape.map(([dz, dr]) => { const q = W(at.Z + dz, at.X + dr); return proj([q[0], q[1], k]); });
        const a = face(-t), b = face(t), pieces = [a, b];
        a.forEach((v, i) => { const j = (i + 1) % a.length; pieces.push([v, a[j], b[j], b[i]]); });
        ctx.fillStyle = c['cutter-3d']; ctx.globalAlpha = 0.6;
        ctx.beginPath();
        pieces.forEach((pc) => {
          // all wound the same way, so that overlapping pieces add up and never cancel
          let area = 0;
          pc.forEach((v, i) => { const u = pc[(i + 1) % pc.length]; area += v[0] * u[1] - u[0] * v[1]; });
          (area < 0 ? pc.slice().reverse() : pc).forEach((v, i) => { if (i) ctx.lineTo(v[0], v[1]); else ctx.moveTo(v[0], v[1]); });
          ctx.closePath();
        });
        ctx.fill('nonzero');
        ctx.globalAlpha = 1;
        poly(s.shape.concat([s.shape[0]]).map(([dz, dr]) => { const q = W(at.Z + dz, at.X + dr); return [q[0], q[1], t]; }), c.text, 1);
      }
    }
  }

  // ---- orbit, pan and zoom (as the milling preview)
  let drag = null;
  function onDown(e) {
    drag = { x: e.clientX, y: e.clientY, pan: e.button === 1 || e.button === 2 || e.shiftKey };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
  }
  function onMove(e) {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) { view.panX += dx; view.panY += dy; }
    else {
      view.yaw -= dx * 0.01;
      view.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, view.pitch + dy * 0.01));
    }
    draw();
  }
  function onUp() { drag = null; }
  // zoom about the point under the mouse: it stays put on screen while the rest grows or shrinks round it
  function onWheel(e) {
    e.preventDefault();
    const before = view.zoom;
    view.zoom = Math.max(0.2, Math.min(40, view.zoom * Math.exp(-e.deltaY * 0.0015)));
    const k = view.zoom / before, box = canvas.getBoundingClientRect();
    const mx = e.clientX - box.left - box.width / 2, my = e.clientY - box.top - box.height / 2;
    view.panX = mx - (mx - view.panX) * k;
    view.panY = my - (my - view.panY) * k;
    draw();
  }
  function onReset() { Object.assign(view, DEFAULT_VIEW); draw(); }
  const noMenu = (e) => e.preventDefault();
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onReset);
  canvas.addEventListener('contextmenu', noMenu);

  return {
    show,
    supported: true,
    setResult(r) { scene = r ? build(r) : null; draw(); },
    setPose(q) { pose = q; draw(); },
    draw,
    dispose() {
      cancelAnimationFrame(frame);
      labels.forEach((el) => el.remove());
      cube.dispose();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onReset);
      canvas.removeEventListener('contextmenu', noMenu);
    }
  };
}
