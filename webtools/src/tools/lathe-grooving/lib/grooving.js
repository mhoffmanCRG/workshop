/*
 * Lathe grooving: one groove or a row of them, outside or in a bore, with a grooving blade. A groove
 * wider than the blade is roughed in overlapping plunges and then finished down one wall, along the
 * bottom and up the other. No DOM access here, so it also loads in Node.
 *
 * Program frame: Z0 on the face of the part, +Z toward the tailstock; X0 on the spindle centre line.
 */
import { createLatheProgram, fmt } from '../../../shared/lathe/program.js';
import {
  LATHE_TOOL_DEFAULTS, LATHE_PROGRAM_DEFAULTS, autoSpeeds, checkLathe, checkNumbers, latheSpindleWarnings,
  spindleOf, spindleComment, startLathe, endLathe, toolComment, toolShape, withProblem
} from '../../../shared/lathe/cutting.js';
import { applyGroove, grooveEdit, grooveName, grooveParts } from '../../../shared/lathe/inserts.js';
import { bladeRef, plunge } from '../../../shared/lathe/blade.js';

const DEFAULTS = {
  kind: 'od',             // 'od' (outside) | 'id' (in a bore)
  stockDia: 30,           // outside: the diameter grooved; inside: the outside of the part (for the drawing)
  boreDia: 20,            // inside: the bore grooved
  stickout: 40,
  zGroove: -10,           // the groove's wall nearer the face
  width: 3,
  bottomDia: 25,          // outside: the groove's bottom; inside: its outer diameter
  count: 1,               // grooves in a row toward the chuck
  pitch: 6,               // apart, wall to wall
  tool: 'mgmn200',        // shared/lathe/inserts.js GROOVE_TOOLS; 'custom' types in the blade width
  bladeWidth: 2,
  toolRef: 'left',        // the blade corner the tool is set on: 'left' (chuck side) | 'right'
  peck: 0.5,              // radial depth per peck, 0 = straight in
  peckBack: 0.2,          // pull-back after each peck
  dwellRevs: 2,           // dwell at the bottom of each plunge, in spindle turns
  allowance: 0.05,        // left on the walls and bottom for the finishing pass, 0 = none
  overlap: 25,            // % of the blade width each plunge overlaps the last
  clearance: 1,
  ...LATHE_TOOL_DEFAULTS,
  noseRadius: 0.2,
  feedRough: 0.05,
  feedFinish: 0.04,
  ...LATHE_PROGRAM_DEFAULTS
};

const KINDS = { od: 'Outside groove', id: 'Inside groove' };

function title(p) {
  const n = p.count > 1 ? p.count + ' grooves ' : 'Groove ';
  return n + fmt(p.width, 2).replace(/\.?0+$/, '') + ' wide to Ø' + fmt(p.bottomDia, 2).replace(/\.?0+$/, '') + (p.kind === 'id' ? ' in a bore' : '');
}
function fileName(p) { const n = (v) => String(Math.round(v * 100) / 100); return (p.kind === 'id' ? 'igroove' : 'groove') + n(p.width) + 'x' + n(p.bottomDia) + (p.count > 1 ? '-' + p.count : '') + '.ngc'; }

function check(p, tool) {
  const e = [], c = checkNumbers(p, e), inside = p.kind === 'id';
  if (p.tool !== 'custom' && !tool) e.push('Unknown insert.');
  if (!KINDS[p.kind]) e.push('Unknown kind of groove.');
  c.pos('stockDia', 'Stock diameter'); c.pos('stickout', 'Stock out of the chuck');
  if (inside) c.pos('boreDia', 'Bore');
  c.num('zGroove', 'Groove position'); c.pos('width', 'Groove width'); c.pos('bottomDia', 'Groove diameter');
  c.int('count', 'Number of grooves', 1, 100); if (p.count > 1) c.pos('pitch', 'Groove spacing');
  c.pos('bladeWidth', 'Blade width');
  c.nonNeg('peck', 'Peck depth'); c.nonNeg('peckBack', 'Peck pull-back'); c.nonNeg('dwellRevs', 'Dwell');
  c.nonNeg('allowance', 'Finishing allowance'); c.nonNeg('clearance', 'Clearance');
  if (!(p.overlap >= 5 && p.overlap <= 75)) e.push('The overlap must be from 5% to 75% of the blade.');
  checkLathe(p, e, 'turn');
  if (e.length) return e;
  const surface = inside ? p.boreDia : p.stockDia;
  if (!inside && !(p.bottomDia < p.stockDia)) e.push('The groove must be smaller than the stock.');
  if (inside && !(p.bottomDia > p.boreDia)) e.push('The groove must be bigger than the bore.');
  if (inside && !(p.boreDia < p.stockDia)) e.push('The bore must be smaller than the stock.');
  if (inside && !(p.bottomDia < p.stockDia)) e.push('The groove would break through the outside.');
  if (p.bladeWidth > p.width + 1e-9) e.push('The blade (' + fmt(p.bladeWidth, 2) + ' mm) is wider than the groove.');
  if (p.zGroove > 0) e.push('The groove must start at or behind the face (Z0 or below).');
  if (p.count > 1 && p.pitch < p.width + 0.2) e.push('The grooves overlap: space them more than their width apart.');
  if (!e.length && 2 * p.allowance >= p.width - p.bladeWidth + 1e-9 && p.width - p.bladeWidth > 1e-9 && p.allowance > 0) {
    e.push('The finishing allowance is too big for a groove this close to the blade width.');
  }
  if (!e.length && Math.abs(surface - p.bottomDia) / 2 <= p.allowance) e.push('The finishing allowance is as deep as the groove.');
  return e;
}

// the job from the settings alone, for showing it when there is an error
function shapeOf(p) {
  const inside = p.kind === 'id', rs = (inside ? p.boreDia : p.stockDia) / 2, rb = p.bottomDia / 2;
  const n = Number.isInteger(p.count) ? Math.max(1, Math.min(p.count, 100)) : 1, pitch = n > 1 ? p.pitch : 0;
  const part = [[0, rs]];
  for (let g = 0; g < n; g++) { const zR = p.zGroove - g * pitch, zL = zR - p.width; part.push([zR, rs], [zR, rb], [zL, rb], [zL, rs]); }
  return { stock: { r: p.stockDia / 2, rIn: inside ? rs : 0, z0: 0, z1: -p.stickout }, part, mark: [p.zGroove - p.width / 2, (rs + rb) / 2], kind: 'blade' };
}

function generate(p) { return withProblem(work(p), () => shapeOf(p)); }

function work(p) {
  const tool = applyGroove(p);
  const out = { params: p, errors: check(p, tool), warnings: [], gcode: '' };
  if (!out.errors.length) autoSpeeds(p, out, p.kind === 'id' ? p.bottomDia : p.stockDia, 'turn');
  if (out.errors.length) return out;
  // blades feed slower than turning tools: the roughing feed from the material is a turning feed
  if (p.speedAuto) { p.feedRough = Math.round(p.feedRough / 3 * 1000) / 1000; p.feedFinish = Math.round(p.feedFinish / 2 * 1000) / 1000; out.auto.feedRough = p.feedRough; out.auto.feedFinish = p.feedFinish; }
  const w = out.warnings, inside = p.kind === 'id', s = inside ? -1 : 1;
  const R = p.stockDia / 2, rs = inside ? p.boreDia / 2 : R, rb = p.bottomDia / 2, bw = p.bladeWidth;
  const zOf = bladeRef(p.toolRef, bw);
  const exact = p.width - bw < 1e-6;               // the blade is as wide as the groove
  const aw = exact ? 0 : p.allowance, finishing = aw > 0 || (!exact && p.allowance > 0);
  const rClear = rs + s * p.clearance;               // just clear of the surface grooved
  const xClear = R + 1 + p.clearance, zClear = 2;
  const rpm = (r) => spindleOf(p).mode === 'css' ? Math.min(p.maxRpm, p.surfaceSpeed * 1000 / (2 * Math.PI * Math.max(r, 0.5))) : Math.min(p.rpm, p.maxRpm);
  const dwellSec = p.dwellRevs > 0 ? Math.round(p.dwellRevs / rpm(rb) * 60 * 100) / 100 : 0;

  const z1 = -p.stickout;
  const zLast = p.zGroove - (p.count - 1) * p.pitch - p.width;
  // an error about the setup: the toolpath is still worked out, for the simulation only (withProblem)
  if (zLast < z1 + 1) { out.errors.push('The last groove reaches the chuck jaws: give more stock out of the chuck.'); out.marks = [[z1, R]]; }
  if (p.peck === 0 && Math.abs(rs - rb) > 2 * bw) w.push('A groove deeper than twice the blade width usually needs pecking to clear the chips.');
  if (p.spindleMode === 'css' && inside) w.push('Constant surface speed changes little in a bore; constant speed is simpler.');
  if (tool && inside && p.boreDia < tool.minBore) w.push('An ' + tool.code + ' bar (MGIVR) usually needs a bore of about Ø' + tool.minBore + ' or more; this one is Ø' + fmt(p.boreDia, 1) + '.');
  if (tool && !inside && R - rb > tool.reach) w.push('The groove is ' + fmt(R - rb, 1) + ' mm deep from the outside; an ' + tool.code + ' blade holder reaches about ' + tool.reach + ' mm.');
  if (inside && !tool) w.push('Inside, the blade must sit on a bar small enough to reach Ø' + fmt(p.boreDia, 1) + ' and deep enough to reach the groove: check it before running.');
  latheSpindleWarnings(p, w);

  const b = createLatheProgram(p, spindleOf(p));
  startLathe(b, p, {
    comments: [
      title(p),
      'Groove ' + fmt(p.width, 3) + ' wide from Z' + fmt(p.zGroove, 3) + ' toward the chuck, from Ø' + fmt(2 * rs, 3) + ' to Ø' + fmt(p.bottomDia, 3) +
        (p.count > 1 ? ', ' + p.count + ' of them ' + fmt(p.pitch, 3) + ' apart' : ''),
      'Blade ' + fmt(bw, 2) + ' wide, set on its ' + (p.toolRef === 'right' ? 'right (face side)' : 'left (chuck side)') + ' corner; plunges at F' + fmt(p.feedRough, 3) +
        (p.peck > 0 ? ' in ' + fmt(p.peck, 2) + ' mm pecks' : '') + (finishing ? ', finished at F' + fmt(p.feedFinish, 3) : ''),
      tool ? 'Tool: ' + grooveName(tool, s) : toolComment(p, 'grooving blade'),
      spindleComment(p),
      'SETUP: Z0 on the face of the part, X0 on the centre line'
    ],
    xClear, zClear
  });
  if (inside) { b.phase = 'move'; b.rapid({ X: rClear }); }

  const plungeOpts = { side: s, peck: p.peck, back: p.peckBack, feed: p.feedRough, dwellSec };
  let plunges = 0;
  for (let g = 0; g < p.count; g++) {
    b.feat = g;
    const zR = p.zGroove - g * p.pitch, zL = zR - p.width;     // the groove's walls
    // rough: the blade's left edge from the face-side wall toward the chuck, overlapping
    const a = zL + aw, bEnd = zR - aw - bw;
    const n = bEnd - a < 1e-9 ? 1 : Math.ceil((bEnd - a) / (bw * (1 - p.overlap / 100)) - 1e-9) + 1;
    const rRough = rb + s * (finishing ? p.allowance : 0);
    b.comment('Groove ' + (g + 1) + ' of ' + p.count + ', walls at Z' + fmt(zR, 3) + ' and Z' + fmt(zL, 3));
    for (let k = 0; k < n; k++) {
      const zl = n === 1 ? (exact ? zL : a) : bEnd - (bEnd - a) * k / (n - 1);
      b.phase = 'move';
      b.rapid({ Z: zOf(zl) });
      plunge(b, rClear, rRough, plungeOpts);
      plunges++;
    }
    if (finishing) {
      // down the face-side wall, along the bottom, up the chuck-side wall
      b.phase = 'move';
      b.rapid({ Z: zOf(zR - bw) });
      b.phase = 'finish';
      b.line({ X: rb }, p.feedFinish);
      b.line({ Z: zOf(zL) }, p.feedFinish);
      b.line({ X: rs }, p.feedFinish);
      b.phase = 'move';
      b.rapid({ X: rClear });
    }
    b.done = g + 1;
  }
  if (inside) { b.phase = 'move'; b.rapid({ Z: zClear }); }
  endLathe(b, p, xClear, zClear);
  const fin = b.finish();
  out.gcode = fin.gcode;
  out.program = fin.program;
  const vol = p.count * Math.PI * Math.abs(rs * rs - rb * rb) * p.width / 1000;
  out.stats = { ...fin.stats, plunges, finishing, dwellSec, volume: vol, per: { word: 'groove', count: p.count } };

  // the outline: along the surface from the face, down into each groove and out again
  const part = [[0, rs]];
  for (let g = 0; g < p.count; g++) {
    const zR = p.zGroove - g * p.pitch, zL = zR - p.width;
    part.push([zR, rs], [zR, rb], [zL, rb], [zL, rs]);
  }
  const zR0 = p.zGroove, zL0 = zR0 - p.width;
  out.scene = {
    stock: { r: R, rIn: inside ? rs : 0, z0: 0, z1 },
    part, feat: p.count - 1,
    tool: { cut: tool ? grooveParts(tool, p.toolRef, s).cut : undefined, shape: tool ? grooveParts(tool, p.toolRef, s).outline : toolShape('blade', { w: bw, ref: p.toolRef, h: Math.abs(rs - rb) + 6, side: s }), kind: 'blade' },
    rest: { X: xClear, Z: zClear },
    focus: { X: (rs + rb) / 2, Z: zR0 - p.width / 2 },
    dims: [
      { sel: 'width', a: [zL0, rs + s * 3], b: [zR0, rs + s * 3], text: fmt(p.width, 2) + ' mm' },
      { sel: 'groove', a: [(zR0 + zL0) / 2, -rb], b: [(zR0 + zL0) / 2, rb], text: 'Ø' + fmt(p.bottomDia, 2) },
      { sel: 'position', a: [0, rs + s * 6], b: [zR0, rs + s * 6], text: 'Z' + fmt(zR0, 2) },
      ...(p.count > 1 ? [{ sel: 'count', a: [zR0, rs + s * 3], b: [zR0 - p.pitch, rs + s * 3], text: fmt(p.pitch, 2) + ' mm' }] : [])
    ],
    levels: [{ axis: 'X', v: rClear, text: 'Clear Ø' + fmt(2 * rClear, 1), role: 'clear' }],
    labels: [{ text: title(p), sel: 'groove' }, { text: fmt(bw, 2) + ' mm blade, ' + plunges + ' plunge' + (plunges > 1 ? 's' : '') }],
    note: tool ? tool.code + ', ' + (p.toolRef === 'right' ? 'right' : 'left') + ' corner' : 'Set on the ' + (p.toolRef === 'right' ? 'right' : 'left') + ' corner'
  };
  return out;
}

const applyEdit = (values, name, value) => grooveEdit(values, name, value);
const GROOVING = { applyEdit, DEFAULTS, KINDS, title, fileName, generate };
export default GROOVING;
