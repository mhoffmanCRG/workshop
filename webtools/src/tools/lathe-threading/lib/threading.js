/*
 * Single-point threading on the lathe with LinuxCNC's G76 cycle: outside or inside, right or left
 * hand, one or more starts, metric, UN and BSP sizes (shared with the milling Threading page). The
 * preview follows G76's passes as LinuxCNC works them out (interp_convert.cc, convert_threading_cycle).
 * No DOM access here, so it also loads in Node.
 *
 * Program frame: Z0 on the face of the part, +Z toward the tailstock; X0 on the spindle centre line.
 * G76 in diameter mode (G7) takes I, J and K as diameters; P is the lead (pitch × starts).
 */
import THREAD from '../../thread/lib/thread.js';
import { createLatheProgram, fmt } from '../../../shared/lathe/program.js';
import {
  LATHE_TOOL_DEFAULTS, LATHE_PROGRAM_DEFAULTS, autoSpeeds, checkLathe, checkNumbers, latheSpindleWarnings,
  spindleComment, startLathe, endLathe, toolComment, toolShape, rpmFor, withProblem
} from '../../../shared/lathe/cutting.js';

// The lathe's Z axis (~/linuxcnc/configs/lathe/mesa.ini [AXIS_Z]): it must reach the thread's speed
// before the cut starts, so the run-in has to cover the distance it takes to get there.
const Z_MAX_VEL = 60;       // mm/s
const Z_MAX_ACC = 60;       // mm/s²

const DEFAULTS = {
  standard: 'M',
  size: 'M10',
  kind: 'external',       // 'external' | 'internal'
  hand: 'right',          // 'right' (cut toward the chuck) | 'left' (cut away from it, from a relief groove)
  starts: 1,
  majorDia: 10,
  pitch: 1.5,
  angle: 60,
  stockDia: 40,           // inside: the outside of the part, for the drawing
  stickout: 40,
  zStart: 0,              // where the thread starts (usually the face)
  length: 15,             // full thread from zStart toward the chuck
  runIn: 3,               // before the thread starts, to get up to speed
  allowance: 0,           // on the diameter: + makes the thread looser
  firstCut: 0.1,          // first pass depth, on the radius
  degression: 1.5,        // G76 R: 1 = equal depth, 2 = equal area
  compound: 29.5,         // G76 Q: infeed angle
  springPasses: 1,        // G76 H
  taperOut: 0,            // G76 E with L2: run out over this length at the end, 0 = none
  clearance: 1,           // the drive line, outside the thread
  ...LATHE_TOOL_DEFAULTS,
  spindleMode: 'rpm',
  rpm: 300,
  noseRadius: 0,
  ...LATHE_PROGRAM_DEFAULTS
};
export const THREAD_SIZE_FIELDS = ['majorDia', 'pitch', 'angle'];

/** The size settings for a standard and size (or null for custom). */
export function sizeSettings(standard, size) {
  const s = THREAD.findSize(standard, size), std = THREAD.STANDARDS[standard];
  if (!s || !std) return null;
  return { majorDia: Math.round(s[2] * 1000) / 1000, pitch: Math.round(s[3] * 10000) / 10000, angle: std.angle };
}

/** Form edits: a new standard picks its usual size; a new size fills in the diameter and pitch. */
function applyEdit(values, name, value) {
  const next = { ...values, [name]: value };
  if (name === 'standard') next.size = (THREAD.STANDARDS[value] || {}).size || 'custom';
  if (name === 'standard' || name === 'size') {
    const s = sizeSettings(next.standard, next.size);
    if (s) THREAD_SIZE_FIELDS.forEach((k) => { next[k] = String(s[k]); });
  }
  return next;
}

function threadLabel(p) {
  if (p.standard !== 'custom' && THREAD.findSize(p.standard, p.size)) return THREAD.findSize(p.standard, p.size)[1];
  return 'M' + fmt(p.majorDia, 2).replace(/\.?0+$/, '') + ' × ' + fmt(p.pitch, 3).replace(/\.?0+$/, '');
}
function title(p) {
  return (p.kind === 'internal' ? 'Inside thread ' : 'Thread ') + threadLabel(p) + (p.hand === 'left' ? ' LH' : '') + (p.starts > 1 ? ', ' + p.starts + ' starts' : '');
}
function fileName(p) {
  const n = (v) => String(Math.round(v * 1000) / 1000);
  return (p.kind === 'internal' ? 'ithread' : 'thread') + n(p.majorDia) + 'x' + n(p.pitch) + (p.hand === 'left' ? 'lh' : '') + '.ngc';
}

/** Thread geometry: depths and diameters, radii in mm. */
export function geometry(p) {
  const f = THREAD.formDepths(p.pitch, p.angle), inside = p.kind === 'internal';
  const depth = inside ? f.internal : f.external;              // radial, from the crest the tool starts on
  const crest = inside ? p.majorDia - 2 * f.internal + p.allowance : p.majorDia - p.allowance;  // diameter the tool starts on
  const root = inside ? crest + 2 * depth : crest - 2 * depth;
  return { H: f.H, depth, crest, root, minor: p.majorDia - 2 * f.internal, lead: p.pitch * p.starts };
}

function check(p) {
  const e = [], c = checkNumbers(p, e), inside = p.kind === 'internal';
  if (!THREAD.STANDARDS[p.standard]) e.push('Unknown thread standard.');
  c.pos('majorDia', 'Major diameter'); c.pos('pitch', 'Pitch');
  if (!(p.angle >= 29 && p.angle <= 90)) e.push('The thread angle must be from 29° to 90°.');
  c.int('starts', 'Starts', 1, 8);
  c.pos('stickout', 'Stock out of the chuck'); if (inside) c.pos('stockDia', 'Stock diameter');
  c.num('zStart', 'Thread start'); c.pos('length', 'Thread length'); c.nonNeg('runIn', 'Run-in');
  c.num('allowance', 'Fit allowance'); c.pos('firstCut', 'First pass depth');
  if (!(p.degression >= 1 && p.degression <= 3)) e.push('Degression must be from 1 to 3.');
  if (!(p.compound >= 0 && p.compound <= 45)) e.push('The infeed angle must be from 0° to 45°.');
  c.int('springPasses', 'Spring passes', 0, 10); c.nonNeg('taperOut', 'Run-out taper'); c.pos('clearance', 'Clearance');
  checkLathe(p, e, 'none');
  if (e.length) return e;
  const g = geometry(p);
  if (2 * p.firstCut >= 2 * g.depth) e.push('The first pass is as deep as the whole thread.');
  if (inside && g.root >= p.stockDia - 1) e.push('The thread would break through the outside of the part.');
  if (!inside && g.root <= 0) e.push('The thread is deeper than the stock is thick.');
  if (p.taperOut >= p.length) e.push('The run-out taper must be shorter than the thread.');
  return e;
}

/** G76's passes as LinuxCNC cuts them: [{ depth (radial, from the crest), zoff }] */
export function g76Passes(depth, first, degression, compound, spring) {
  const out = [], tq = Math.tan(compound * Math.PI / 180);
  let pass = 1, d = first;
  while (d < depth - 1e-9) {
    out.push({ depth: d, zoff: d * tq });
    d = first * Math.pow(++pass, 1 / degression);
  }
  for (let i = 0; i < spring + 1; i++) out.push({ depth, zoff: depth * tq, spring: i > 0 });
  return out;
}

// the job from the settings alone, for showing it when there is an error: the threaded length at its root
function shapeOf(p) {
  const g = geometry(p), inside = p.kind === 'internal', rc = g.crest / 2, rr = g.root / 2;
  return {
    stock: { r: inside ? p.stockDia / 2 : rc, rIn: inside ? rc : 0, z0: 0, z1: -p.stickout },
    part: [[p.zStart, rc], [p.zStart, rr], [p.zStart - p.length, rr], [p.zStart - p.length, rc]], mark: [p.zStart - p.length / 2, rc], kind: 'thread'
  };
}

function generate(p) { return withProblem(work(p), () => shapeOf(p)); }

function work(p) {
  const out = { params: p, errors: check(p), warnings: [], gcode: '' };
  if (out.errors.length) return out;
  const g = geometry(p), inside = p.kind === 'internal', s = inside ? -1 : 1, left = p.hand === 'left';
  // threading runs at about a third of the turning speed, and the Z axis must keep up with the lead
  const zLimitRpm = Z_MAX_VEL * 0.5 * 60 / g.lead;
  if (p.speedAuto) {
    autoSpeeds(p, out, inside ? g.root : p.majorDia, 'none');
    p.rpm = Math.max(50, Math.round(Math.min(rpmFor(p, inside ? g.root : p.majorDia) / 3, zLimitRpm) / 10) * 10);
    out.auto.rpm = p.rpm;
  }
  const w = out.warnings, rpm = Math.min(p.rpm, p.maxRpm);
  const vz = g.lead * rpm / 60, accDist = vz * vz / (2 * Z_MAX_ACC);
  if (vz > Z_MAX_VEL) out.errors.push('At ' + rpm + ' rpm the Z axis would have to move ' + fmt(vz, 0) + ' mm/s, faster than its ' + Z_MAX_VEL + ' mm/s: lower the spindle speed.');
  const z1 = -p.stickout, zEndThread = p.zStart - p.length;
  // errors about the setup: the toolpath is still worked out, for the simulation only (withProblem)
  if (zEndThread < z1 + 1) { out.errors.push('The thread reaches the chuck jaws: give more stock out of the chuck.'); out.marks = [[z1, inside ? p.stockDia / 2 : g.crest / 2]]; }
  if (p.runIn < 1.5 * accDist + g.lead) w.push('The run-in (' + fmt(p.runIn, 1) + ' mm) is short: the Z axis needs about ' + fmt(accDist, 2) + ' mm to reach ' + fmt(vz, 1) + ' mm/s, plus a turn to pick up the index. Make it at least ' + fmt(1.5 * accDist + g.lead, 1) + ' mm.');
  if (left) w.push('Left hand: the cut starts at Z' + fmt(zEndThread, 2) + ' and runs toward the face, so there must be a relief groove there at least ' + fmt(1.5 * accDist + g.lead, 1) + ' mm wide for the tool to start in.');
  else if (p.taperOut === 0) w.push('With no run-out taper the thread stops dead at Z' + fmt(zEndThread, 2) + ': cut a relief groove there, or set a run-out.');
  if (p.starts > 1) w.push('Each start is cut by its own G76, shifted by one pitch along Z, so the run-in has to cover ' + fmt((p.starts - 1) * p.pitch, 2) + ' mm more.');
  latheSpindleWarnings(p, w);

  const passes = g76Passes(g.depth, p.firstCut, p.degression, p.compound, p.springPasses);
  const rCrest = g.crest / 2, rDrive = rCrest + s * p.clearance;
  const xClear = (inside ? p.stockDia / 2 : rCrest) + 1 + p.clearance, zClear = Math.max(p.zStart, 0) + p.runIn + (p.starts - 1) * p.pitch + 1;
  // G76 runs from where the tool is to Z; left hand runs the other way
  const zFrom = left ? zEndThread : p.zStart + p.runIn, zTo = left ? p.zStart + p.runIn : zEndThread;
  const dir = left ? 1 : -1;                        // +1 toward the face
  const I = 2 * (rCrest - rDrive), J = 2 * p.firstCut, K = 2 * g.depth;

  const b = createLatheProgram(p, { mode: 'rpm', rpm });
  const pp = { ...p, spindleMode: 'rpm' };
  startLathe(b, pp, {
    comments: [
      title(p),
      'Ø' + fmt(g.crest, 3) + ' crest, Ø' + fmt(g.root, 3) + ' root (' + fmt(g.depth, 3) + ' deep), pitch ' + fmt(p.pitch, 4) + (p.starts > 1 ? ', lead ' + fmt(g.lead, 4) : '') +
        ', from Z' + fmt(p.zStart, 3) + ' for ' + fmt(p.length, 3) + ' mm',
      passes.length + ' passes: first ' + fmt(p.firstCut, 3) + ' mm, degression ' + fmt(p.degression, 2) + ', infeed ' + fmt(p.compound, 1) + '°, ' + p.springPasses + ' spring',
      toolComment(p, fmt(p.angle, 0) + '° threading tool' + (inside ? ' on a boring bar' : '')),
      spindleComment(pp),
      'SETUP: Z0 on the face of the part, X0 on the centre line. ' + (inside ? 'Bore to Ø' + fmt(g.crest, 3) : 'Turn to Ø' + fmt(g.crest, 3)) + ' first.'
    ],
    xClear, zClear, css: false
  });

  // LinuxCNC's G76: each pass starts and ends shifted along Z by its depth × tan(infeed angle), the
  // angle taken negative when the cut runs toward +Z; the cut ends at Z + K × tan − that shift
  const tq = Math.tan(p.compound * Math.PI / 180) * (left ? -1 : 1);
  b.feat = 0;
  if (inside) { b.phase = 'move'; b.rapid({ Z: zClear }); }
  for (let k = 0; k < p.starts; k++) {
    // each further start begins one pitch further back, so its helix lies one pitch along
    const zs = zFrom - dir * k * p.pitch;
    if (p.starts > 1) b.comment('Start ' + (k + 1) + ' of ' + p.starts);
    b.phase = 'move';
    b.rapid({ X: rDrive });
    b.rapid({ Z: zs });
    // the passes as the control makes them, recorded for the preview and the time
    passes.forEach((ps) => {
      const zoff = ps.depth * tq;
      b.phase = 'move';
      b.sim({ Z: zs - zoff }, 0);
      b.sim({ X: rCrest - s * ps.depth }, 0);
      b.phase = 'thread';
      b.sim({ Z: zTo + g.depth * tq - zoff }, g.lead, true);
      b.phase = 'move';
      b.sim({ X: rDrive }, 0);
    });
    b.sim({ Z: zTo }, 0);
    // written after the passes are recorded, so they point at this line
    b.raw('G76 P' + fmt(g.lead, 4) + ' Z' + fmt(zTo, 4) + ' I' + fmt(I, 4) + ' J' + fmt(J, 4) + ' K' + fmt(K, 4) +
      ' R' + fmt(p.degression, 2) + ' Q' + fmt(p.compound, 2) + ' H' + p.springPasses + (p.taperOut > 0 ? ' E' + fmt(p.taperOut, 3) + ' L2' : ''));
    b.forget();
  }
  b.done = 1;
  if (inside) { b.phase = 'move'; b.rapid({ Z: zClear }); }
  endLathe(b, pp, xClear, zClear);
  const fin = b.finish();
  out.gcode = fin.gcode;
  out.program = fin.program;
  out.stats = { ...fin.stats, passes: passes.length, geom: g, vz, accDist, rpm, per: { word: 'pass', count: passes.length * p.starts } };

  const R = inside ? p.stockDia / 2 : rCrest, rIn = inside ? rCrest : 0;
  const zA = zEndThread, zB = p.zStart;
  out.scene = {
    stock: { r: R, rIn, z0: 0, z1 },
    sweep: false,
    thread: { z0: zB, z1: zA, rs: rCrest, side: s, depth: g.depth, pitch: p.pitch, angle: p.angle },
    part: [[zB, rCrest - s * g.depth], [zA, rCrest - s * g.depth]], feat: 0,
    tool: { shape: toolShape('thread', { angle: p.angle, side: s }), kind: 'thread' },
    rest: { X: xClear, Z: zClear },
    focus: { X: rCrest, Z: p.zStart - Math.min(3 * p.pitch, p.length / 2) },
    dims: [
      { sel: 'thread', a: [(zA + zB) / 2, -rCrest], b: [(zA + zB) / 2, rCrest], text: 'Ø' + fmt(g.crest, 3) },
      { sel: 'length', a: [zB, R + 4], b: [zA, R + 4], text: fmt(p.length, 2) + ' mm' },
      { sel: 'depth', a: [zA + 1, rCrest], b: [zA + 1, rCrest - s * g.depth], text: fmt(g.depth, 3) + ' mm' },
      { sel: 'runin', a: [zB, rDrive + s * 2], b: [zB + p.runIn, rDrive + s * 2], text: fmt(p.runIn, 1) + ' mm' }
    ],
    levels: [{ axis: 'X', v: rDrive, text: 'Drive line Ø' + fmt(2 * rDrive, 2), role: 'retract', sel: 'depth' }],
    labels: [{ text: title(p), sel: 'thread' }, { text: passes.length + ' passes' + (p.starts > 1 ? ' × ' + p.starts + ' starts' : '') }],
    note: fmt(p.angle, 0) + '° tool'
  };
  return out;
}

const THREADING = { DEFAULTS, title, fileName, generate, applyEdit, threadLabel };
export default THREADING;
