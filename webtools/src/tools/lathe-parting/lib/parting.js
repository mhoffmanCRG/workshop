/*
 * Parting off: cuts the finished part off the bar with a parting blade, in pecks, slowing down near
 * the centre, with an optional chamfer on the part's back edge first. No DOM access here, so it also
 * loads in Node.
 *
 * Program frame: Z0 on the face of the part, +Z toward the tailstock; X0 on the spindle centre line.
 * The part is "Part length" long: its back face is at Z = -length, cut by the blade's right side.
 */
import { createLatheProgram, fmt } from '../../../shared/lathe/program.js';
import {
  LATHE_TOOL_DEFAULTS, LATHE_PROGRAM_DEFAULTS, autoSpeeds, checkLathe, checkNumbers, latheSpindleWarnings,
  spindleOf, spindleComment, startLathe, endLathe, toolComment, toolShape, withProblem
} from '../../../shared/lathe/cutting.js';
import { applyGroove, grooveEdit, grooveName, grooveParts } from '../../../shared/lathe/inserts.js';
import { bladeRef, plunge } from '../../../shared/lathe/blade.js';

const DEFAULTS = {
  stockDia: 30,
  boreDia: 0,             // a tube: part off just into the bore (0 = solid)
  stickout: 40,
  length: 20,             // the part, from the face to the cut
  tool: 'mgmn250',        // shared/lathe/inserts.js GROOVE_TOOLS; 'custom' types in the blade width
  bladeWidth: 2.5,
  toolRef: 'left',        // the blade corner the tool is set on: 'left' (chuck side) | 'right'
  pastCentre: 0.3,        // on the radius past the centre (or into the bore)
  chamfer: 0,             // on the part's back edge, cut with the blade's right corner first, 0 = none
  peck: 1,                // radial depth per peck, 0 = straight in
  peckBack: 0.3,
  slowDia: 6,             // below this diameter...
  slowPercent: 50,        // ...feed at this % to let the part go gently
  clearance: 1,
  ...LATHE_TOOL_DEFAULTS,
  spindleMode: 'css',
  noseRadius: 0,
  ...LATHE_PROGRAM_DEFAULTS
};

function title(p) { return 'Part off ' + fmt(p.length, 2).replace(/\.?0+$/, '') + ' mm from Ø' + fmt(p.stockDia, 2).replace(/\.?0+$/, ''); }
function fileName(p) { const n = (v) => String(Math.round(v * 100) / 100); return 'part' + n(p.stockDia) + '-' + n(p.length) + '.ngc'; }

function check(p, tool) {
  const e = [], c = checkNumbers(p, e);
  if (p.tool !== 'custom' && !tool) e.push('Unknown insert.');
  c.pos('stockDia', 'Stock diameter'); c.nonNeg('boreDia', 'Bore'); c.pos('stickout', 'Stock out of the chuck');
  c.pos('length', 'Part length'); c.pos('bladeWidth', 'Blade width');
  c.nonNeg('pastCentre', 'Run past the centre'); c.nonNeg('chamfer', 'Chamfer');
  c.nonNeg('peck', 'Peck depth'); c.nonNeg('peckBack', 'Peck pull-back');
  c.nonNeg('slowDia', 'Slow-down diameter');
  if (!(p.slowPercent >= 5 && p.slowPercent <= 100)) e.push('The slow feed must be from 5% to 100%.');
  c.nonNeg('clearance', 'Clearance');
  checkLathe(p, e, 'blade');
  if (!e.length && p.boreDia >= p.stockDia) e.push('The bore must be smaller than the stock.');
  if (!e.length && p.chamfer >= (p.stockDia - p.boreDia) / 2 - 0.5) e.push('The chamfer is too big for the wall.');
  if (!e.length && p.chamfer > p.bladeWidth) e.push('A chamfer bigger than the blade width cannot be cut with its corner.');
  return e;
}

// the job from the settings alone, for showing it when there is an error
const shapeOf = (p) => ({
  stock: { r: p.stockDia / 2, rIn: p.boreDia / 2, z0: 0, z1: -p.stickout },
  part: [[0, p.stockDia / 2], [-p.length, p.stockDia / 2], [-p.length, p.boreDia / 2]], mark: [-p.length, p.stockDia / 2], kind: 'blade'
});

function generate(p) { return withProblem(work(p), () => shapeOf(p)); }

function work(p) {
  const tool = applyGroove(p);
  const out = { params: p, errors: check(p, tool), warnings: [], gcode: '' };
  if (!out.errors.length) autoSpeeds(p, out, p.stockDia, 'blade');
  if (out.errors.length) return out;
  const w = out.warnings, R = p.stockDia / 2, rIn = p.boreDia / 2, bw = p.bladeWidth;
  const zOf = bladeRef(p.toolRef, bw);
  const zl = -p.length - bw;                         // the blade's left edge while parting
  const rEnd = rIn > 0 ? rIn - p.pastCentre : -p.pastCentre;
  const rClear = R + p.clearance, xClear = R + p.clearance, zClear = 2;
  const z1 = -p.stickout;
  if (zl < z1 + 1) out.errors.push('The cut is ' + fmt(p.length + bw, 1) + ' mm out with the blade, more than the stock sticks out of the chuck: the blade would hit the jaws.');
  // an error about the setup: the toolpath is still worked out, for the simulation only (withProblem)
  if (out.errors.length) out.marks = [[z1, R]];
  if (zl - z1 > 3 * p.stockDia) w.push('Parting off a long way from the chuck lets the bar spring; part off close to the jaws where you can.');
  if (p.spindleMode !== 'css') w.push('At a constant spindle speed the cutting speed falls as the blade nears the centre; constant surface speed (G96) keeps it up, to the limit.');
  if (tool && R - rEnd > tool.reach) w.push('Parting Ø' + fmt(p.stockDia, 1) + ' takes ' + fmt(R - rEnd, 1) + ' mm of reach; an ' + tool.code + ' blade holder reaches about ' + tool.reach + ' mm (about Ø' + 2 * tool.reach + ' bar).');
  if (R - rEnd > 12 * bw) w.push('A cut this deep for the blade width risks the blade wandering; a wider or taller blade is safer.');
  latheSpindleWarnings(p, w);

  const slow = p.slowDia > 0 && p.slowDia / 2 > rEnd && p.slowPercent < 100 ? { below: Math.max(p.slowDia / 2, rIn), feed: Math.round(p.feedRough * p.slowPercent / 100 * 10000) / 10000 } : null;
  const b = createLatheProgram(p, spindleOf(p));
  startLathe(b, p, {
    comments: [
      title(p),
      'Stock Ø' + fmt(p.stockDia, 2) + (rIn > 0 ? ' with a Ø' + fmt(p.boreDia, 2) + ' bore' : '') + ', the part\'s back face at Z' + fmt(-p.length, 3),
      'Blade ' + fmt(bw, 2) + ' wide, set on its ' + (p.toolRef === 'right' ? 'right (face side)' : 'left (chuck side)') + ' corner; F' + fmt(p.feedRough, 3) + ' mm/rev' +
        (p.peck > 0 ? ' in ' + fmt(p.peck, 2) + ' mm pecks' : '') + (slow ? ', F' + fmt(slow.feed, 4) + ' below Ø' + fmt(2 * slow.below, 1) : ''),
      tool ? 'Tool: ' + grooveName(tool, 1) : toolComment(p, 'parting blade'),
      spindleComment(p),
      'SETUP: Z0 on the face of the part, X0 on the centre line. Keep hands and the part catcher clear: the part drops off.'
    ],
    xClear, zClear
  });

  b.feat = 0;
  const opts = { side: 1, peck: p.peck, back: p.peckBack, feed: p.feedRough, dwellSec: 0 };
  b.phase = 'move';
  b.rapid({ Z: zOf(zl) });
  let rFrom = rClear;
  if (p.chamfer > 0) {
    // a relief first, then the blade's right corner rolls the edge off at 45°
    const rRelief = R - p.chamfer - 0.3;
    plunge(b, rClear, rRelief, opts);
    b.rapid({ Z: zOf(zl + p.chamfer) });
    b.line({ X: R }, p.feedRough);
    b.phase = 'rough';
    b.line({ X: R - p.chamfer, Z: zOf(zl) }, p.feedRough);
    b.phase = 'move';
    b.line({ X: rRelief + 0.1 }, p.feedRough);
    rFrom = rRelief + 0.1;
  }
  plunge(b, rFrom, rEnd, { ...opts, slow });
  b.done = 1;
  endLathe(b, p, xClear, zClear);
  const fin = b.finish();
  out.gcode = fin.gcode;
  out.program = fin.program;
  out.stats = { ...fin.stats, depth: R - rEnd, slow, per: null };

  const c = p.chamfer;
  out.scene = {
    stock: { r: R, rIn, z0: 0, z1 },
    part: [[0, R], [-p.length + c, R], [-p.length, R - c], [-p.length, Math.max(rIn, 0)]], feat: 0,
    tool: { cut: tool ? grooveParts(tool, p.toolRef, 1).cut : undefined, shape: tool ? grooveParts(tool, p.toolRef, 1).outline : toolShape('blade', { w: bw, ref: p.toolRef, h: R + 6 }), kind: 'blade' },
    rest: { X: xClear, Z: zClear },
    focus: { X: R, Z: -p.length },
    dims: [
      { sel: 'length', a: [0, R + 4], b: [-p.length, R + 4], text: fmt(p.length, 2) + ' mm' },
      { sel: 'stock', a: [-p.length / 2, -R], b: [-p.length / 2, R], text: 'Ø' + fmt(p.stockDia, 2) }
    ],
    levels: [
      ...(slow ? [{ axis: 'X', v: slow.below, text: 'Slow below Ø' + fmt(2 * slow.below, 1), role: 'retract', sel: 'feed' }] : []),
      { axis: 'X', v: rClear, text: 'Clear Ø' + fmt(2 * rClear, 1), role: 'clear' }
    ],
    labels: [{ text: title(p), sel: 'length' }, { text: fmt(bw, 2) + ' mm blade' }],
    note: tool ? tool.code + ', ' + (p.toolRef === 'right' ? 'right' : 'left') + ' corner' : 'Set on the ' + (p.toolRef === 'right' ? 'right' : 'left') + ' corner'
  };
  return out;
}

const applyEdit = (values, name, value) => grooveEdit(values, name, value);
const PARTING = { applyEdit, DEFAULTS, title, fileName, generate };
export default PARTING;
