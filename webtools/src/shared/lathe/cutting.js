/*
 * What every lathe page shares: cutting speeds and feeds for turning tools, the tool, spindle and
 * program settings, their checks, and the start and end of the program. No DOM access.
 *
 * Lengths in mm, X as a radius (see program.js). Feeds are mm per revolution.
 */
import { fmt } from './program.js';
import { checkNumbers } from '../toolpath/cutting.js';

export { checkNumbers };

// The lathe's spindle is limited to this (~/linuxcnc/configs/lathe/spindle.hal, limit.spindle.max).
export const LATHE_SPINDLE_MAX = 1000;

// Starting values for a carbide insert: surface speed (m/min), roughing and finishing feed (mm/rev).
// Grooving and parting blades feed at about a third of the roughing feed. HSS runs at about a third
// of the carbide speed.
export const LATHE_MATERIALS = {
  aluminium: { label: 'Aluminium', vc: 250, rough: 0.2, finish: 0.08 },
  steel: { label: 'Mild steel', vc: 120, rough: 0.15, finish: 0.06 },
  stainless: { label: 'Stainless steel', vc: 80, rough: 0.12, finish: 0.05 },
  brass: { label: 'Brass', vc: 150, rough: 0.15, finish: 0.06 },
  castiron: { label: 'Cast iron', vc: 90, rough: 0.15, finish: 0.08 },
  plastic: { label: 'Plastic', vc: 150, rough: 0.2, finish: 0.1 }
};
export const LATHE_MATERIAL_OPTIONS = Object.keys(LATHE_MATERIALS).map((k) => [k, LATHE_MATERIALS[k].label]);
export const INSERTS = { carbide: { label: 'Carbide', speed: 1 }, hss: { label: 'HSS', speed: 1 / 3 } };

export const LATHE_TOOL_DEFAULTS = {
  material: 'aluminium',
  insert: 'carbide',      // 'carbide' | 'hss'
  speedAuto: true,        // spindle speed and feeds from the material
  spindleMode: 'rpm',     // 'rpm' (G97, constant speed) | 'css' (G96, constant surface speed)
  rpm: 800,
  surfaceSpeed: 150,      // m/min, for G96
  maxRpm: LATHE_SPINDLE_MAX,
  feedRough: 0.15,        // mm/rev
  feedFinish: 0.06,       // mm/rev
  noseRadius: 0.4
};

export const LATHE_PROGRAM_DEFAULTS = {
  wcs: 'G54',
  toolChange: false,
  toolNumber: 1,
  coolant: 'off',         // 'off' | 'flood' | 'mist'
  dwell: 2,               // spindle start dwell, seconds
  // time calculator
  rapidRate: 3600,        // the lathe's MAX_LINEAR_VELOCITY, 60 mm/s
  feedOverride: 100,
  quantity: 1
};

export function materialOf(p) { return LATHE_MATERIALS[p.material] || LATHE_MATERIALS.aluminium; }
export function cuttingSpeed(p) { return materialOf(p).vc * (INSERTS[p.insert] || INSERTS.carbide).speed; }
export function rpmFor(p, dia) { return Math.min(p.maxRpm > 0 ? p.maxRpm : LATHE_SPINDLE_MAX, cuttingSpeed(p) * 1000 / (Math.PI * Math.max(dia, 1))); }

const round = (v, step) => Math.max(step, Math.round(v / step) * step);
const roundFeed = (v) => Math.round(v * 1000) / 1000;

/**
 * With "Set the speeds and feeds from the material", work out the spindle speed for diameter `dia`, the
 * surface speed and the feeds; out.auto lists them for the form. feeds: 'turn' (rough and finish),
 * 'blade' (grooving and parting: a third of the roughing feed, in feedRough), or 'none'.
 */
export function autoSpeeds(p, out, dia, feeds = 'turn') {
  if (!(p.speedAuto && dia > 0)) return;
  const mat = materialOf(p);
  p.rpm = round(rpmFor(p, dia), 10);
  p.surfaceSpeed = round(cuttingSpeed(p), 5);
  out.auto = { rpm: p.rpm, surfaceSpeed: p.surfaceSpeed };
  if (feeds === 'turn') {
    p.feedRough = roundFeed(mat.rough); p.feedFinish = roundFeed(mat.finish);
    out.auto.feedRough = p.feedRough; out.auto.feedFinish = p.feedFinish;
  } else if (feeds === 'blade') {
    p.feedRough = roundFeed(mat.rough / 3);
    out.auto.feedRough = p.feedRough;
  }
}

/** The spindle model for the program builder. */
export function spindleOf(p) {
  return p.spindleMode === 'css' ? { mode: 'css', vc: p.surfaceSpeed, max: p.maxRpm } : { mode: 'rpm', rpm: Math.min(p.rpm, p.maxRpm) };
}

/** Text under the tool settings: where the speed and feed come from. dia: the diameter they suit. */
export function speedInfo(r, dia) {
  if (!r || !r.gcode) return '';
  const p = r.params, mat = materialOf(p), vc = cuttingSpeed(p), ins = (INSERTS[p.insert] || INSERTS.carbide).label;
  const sug = rpmFor(p, dia), capped = sug >= p.maxRpm - 1;
  return ins + ' in ' + mat.label.toLowerCase() + ' cuts at about ' + Math.round(vc) + ' m/min: ' +
    (capped ? 'on Ø' + fmt(dia, 1) + ' that is above the ' + p.maxRpm + ' rpm limit, so it runs at ' + p.maxRpm + ' rpm.'
      : 'about ' + (Math.round(sug / 10) * 10) + ' rpm on Ø' + fmt(dia, 1) + '.') +
    (p.spindleMode === 'css' ? ' Constant surface speed (G96) speeds the spindle up as the tool moves in, up to the limit.' : '');
}

/** Checks for the tool, spindle and program settings. feeds as for autoSpeeds. */
export function checkLathe(p, e, feeds = 'turn') {
  const c = checkNumbers(p, e);
  if (!LATHE_MATERIALS[p.material]) e.push('Unknown material.');
  if (p.spindleMode === 'css') c.pos('surfaceSpeed', 'Surface speed'); else c.pos('rpm', 'Spindle speed');
  c.pos('maxRpm', 'Spindle speed limit');
  if (feeds === 'turn') { c.pos('feedRough', 'Roughing feed'); c.pos('feedFinish', 'Finishing feed'); }
  if (feeds === 'blade') c.pos('feedRough', 'Feed');
  if (p.noseRadius !== undefined) c.nonNeg('noseRadius', 'Nose radius');
  c.int('toolNumber', 'Tool number', 1, 99); c.nonNeg('dwell', 'Spindle start dwell');
  c.pos('rapidRate', 'Rapid rate'); c.pos('feedOverride', 'Feed override');
  if (!(Number.isInteger(p.quantity) && p.quantity >= 1)) e.push('Parts to make must be a whole number, 1 or more.');
}

export function latheSpindleWarnings(p, w) {
  if (p.spindleMode !== 'css' && p.rpm > p.maxRpm) w.push('The spindle speed is above the ' + p.maxRpm + ' rpm limit; LinuxCNC will run it at the limit.');
  if (p.maxRpm > LATHE_SPINDLE_MAX) w.push('The lathe\'s spindle is limited to ' + LATHE_SPINDLE_MAX + ' rpm in its HAL file, whatever the limit here says.');
  if (p.feedRough > 0.5) w.push('A feed above 0.5 mm per revolution is very heavy for a small lathe.');
}

/** Equal steps from a to b (either way), none longer than step: the values after a, ending at b. */
export function steps(a, b, step) {
  const d = Math.abs(b - a);
  if (!(d > 1e-9)) return [];
  const n = Math.max(1, Math.ceil(d / step - 1e-9)), out = [];
  for (let i = 1; i <= n; i++) out.push(a + (b - a) * i / n);
  return out;
}

export function spindleComment(p) {
  return p.spindleMode === 'css'
    ? 'Spindle: ' + fmt(p.surfaceSpeed, 0) + ' m/min constant surface speed, up to ' + fmt(p.maxRpm, 0) + ' rpm'
    : 'Spindle: ' + fmt(Math.min(p.rpm, p.maxRpm), 0) + ' rpm';
}

/**
 * Program start: comments, modes (diameter mode, XZ plane, feed per revolution), work offset, tool
 * change, then out to the clear point (X first, then Z) with the spindle and coolant on.
 * o: { comments: [text], xClear (radius outside the stock), zClear (in front of the face), css: false to force G97 }
 */
export function startLathe(b, p, o) {
  o.comments.forEach((s) => b.comment(s));
  b.raw('G7 G18 G21 G90 G40 G80 G95');
  if (p.wcs) b.raw(p.wcs);
  if (p.toolChange) { b.raw('T' + p.toolNumber + ' M6'); b.raw('G43'); }
  b.phase = 'move';
  b.rapid({ X: o.xClear });
  b.rapid({ Z: o.zClear });
  if (p.spindleMode === 'css' && o.css !== false) b.raw('G96 D' + fmt(p.maxRpm, 0) + ' S' + fmt(p.surfaceSpeed, 0) + ' M3');
  else b.raw('G97 S' + fmt(Math.min(p.rpm, p.maxRpm), 0) + ' M3');
  if (p.coolant === 'flood') b.raw('M8');
  if (p.coolant === 'mist') b.raw('M7');
  if (p.dwell > 0) { b.pause(p.dwell, 'dwell'); b.raw('G4 P' + fmt(p.dwell, 1)); }
}

/** Program end: out to the clear point (X first, then Z; a page inside a bore leaves it first). */
export function endLathe(b, p, xClear, zClear) {
  b.feat = -1;
  b.phase = 'move';
  b.rapid({ X: xClear });
  b.rapid({ Z: zClear });
  if (p.coolant !== 'off') b.raw('M9');
  b.raw('M5');
  if (p.spindleMode === 'css') b.raw('G97');
  b.raw('M30');
}

/*
 * What a lathe page shows when its settings give an error (ToolPage and engine.js):
 *   - an error about the setup with the job itself sound (the cut reaching the jaws, the axis too slow)
 *     still gets its toolpath, to simulate and see what is wrong; the page keeps a program with errors
 *     from the machine. The generator notes where the trouble is in out.marks ([[z, r]]).
 *   - an error that leaves no toolpath gets a problem scene (out.problem): a result with no moves that
 *     shows the stock and the shape as entered, with a ring at each mark.
 * shape(): { stock: { r, rIn, z0, z1 }, part: [[z, r]...], mark: [z, r] (where the job is, ringed when
 * the error gives no place of its own), kind } from the settings alone, or null when they cannot be drawn.
 */
export function withProblem(out, shape) {
  if (!out.errors.length) return out;
  if (out.gcode && out.scene) { out.scene.marks = out.marks || []; return out; }
  if (out.problem) return out;
  try {
    const sh = shape();
    const nums = (a) => a.every((v) => typeof v === 'number' && isFinite(v));
    if (!sh || !nums([sh.stock.r, sh.stock.z0, sh.stock.z1]) || !(sh.stock.r > 0) || !(sh.stock.z1 < sh.stock.z0) ||
      !sh.part.every(nums) || sh.part.length > 2000) return out;
    if (!(sh.stock.rIn >= 0 && sh.stock.rIn < sh.stock.r)) sh.stock.rIn = 0;      // a bore that cannot be: the stock drawn solid
    const marks = (out.marks || (sh.mark ? [sh.mark] : [])).filter(nums);
    const f = marks[0] || sh.part[0] || [sh.stock.z0, sh.stock.r];
    out.problem = {
      scene: {
        stock: sh.stock, part: sh.part, feat: 0, marks,
        tool: { shape: [[0, 0]], kind: sh.kind || 'turn' },
        rest: null, focus: { X: f[1], Z: f[0] }, dims: [], levels: [],
        labels: [{ text: 'No toolpath: ' + (marks.length ? 'look at the red ring, and see the errors' : 'see the errors') }, { text: 'The job as entered' }]
      },
      program: { start: { X: sh.stock.r + 2, Z: sh.stock.z0 + 2 }, moves: [] }
    };
  } catch (err) { /* nothing to show */ }
  return out;
}

export function toolComment(p, kind) {
  return 'Tool: ' + kind + (p.noseRadius > 0 ? ', ' + fmt(p.noseRadius, 2) + ' mm nose radius' : '') + ', ' + (INSERTS[p.insert] || INSERTS.carbide).label.toLowerCase();
}

/**
 * The tool's outline around its controlled point, in (z, r) mm for a tool on the outside (r up is
 * away from the centre). side -1 mirrors it for a tool inside a bore.
 *   turn    a right-hand turning tool: cuts toward the chuck and faces toward the centre; down: its
 *           trailing edge angle (default 10°); neutral: ground the same both ways, pointing straight in
 *   bore    a boring bar of diameter bar
 *   blade   a grooving or parting blade of width w; ref 'left' or 'right' is the corner it is set on
 *   thread  a threading tool with the given included angle
 */
export function toolShape(kind, o = {}) {
  let pts;
  if (kind === 'blade') {
    const w = o.w, h = o.h || 12, z0 = o.ref === 'right' ? -w : 0;
    pts = [[z0, 0], [z0 + w, 0], [z0 + w, h], [z0, h]];
  } else if (kind === 'thread') {
    const a = (o.angle || 60) * Math.PI / 360, h = 5;
    pts = [[0, 0], [h * Math.tan(a), h], [h * Math.tan(a), 14], [-h * Math.tan(a), 14], [-h * Math.tan(a), h]];
  } else if (kind === 'bore') {
    const d = o.bar || 10;
    // the tip, then the bar running out of the bore toward +Z, on the centre side of the tip
    return [[0, 0], [2, -1], [80, -1], [80, -d], [0.5, -d], [0, -1]];
  } else {
    // the trailing edge (toward the face) at o.down degrees off the Z axis: the steepest taper down toward the chuck it clears
    const t = Math.tan(Math.min(60, Math.max(10, o.down || 10)) * Math.PI / 180), k = Math.min(8, 12 / t);
    pts = o.neutral ? [[0, 0], [k, k * t], [k, 14], [-k, 14], [-k, k * t]] : [[0, 0], [k, k * t], [k + 2, 14], [1.4, 14], [0.2, 7]];
  }
  return o.side === -1 ? pts.map(([z, r]) => [z, -r]) : pts;
}
