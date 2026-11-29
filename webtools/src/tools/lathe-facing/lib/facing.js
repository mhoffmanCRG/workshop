/*
 * Lathe facing: takes the end of the stock back to Z0 in passes from the outside to the centre (or
 * into a bore), the last one a light finishing cut. No DOM access here, so it also loads in Node.
 *
 * Program frame: Z0 on the finished face, +Z toward the tailstock; X0 on the spindle centre line.
 */
import { createLatheProgram, fmt } from '../../../shared/lathe/program.js';
import {
  LATHE_TOOL_DEFAULTS, LATHE_PROGRAM_DEFAULTS, autoSpeeds, checkLathe, checkNumbers, latheSpindleWarnings,
  spindleOf, spindleComment, startLathe, endLathe, toolComment, toolShape, withProblem, steps
} from '../../../shared/lathe/cutting.js';
import { applyTool, toolEdit, toolName, insertParts } from '../../../shared/lathe/inserts.js';

const DEFAULTS = {
  stockDia: 40,
  boreDia: 0,             // a hole through the part: face only down to it (0 = solid)
  stickout: 30,           // out of the chuck, from the finished face
  depth: 1,               // taken off the end
  stepdown: 0.5,          // deepest roughing pass along Z
  finishDepth: 0.1,       // the last pass, 0 = no separate finishing pass
  pastCentre: 0.2,        // run this far past the centre (or into the bore), on the radius
  retract: 0.5,           // pull off the face before coming back out
  clearance: 2,           // outside the stock
  ...LATHE_TOOL_DEFAULTS,
  tool: 'ccmt06',         // shared/lathe/inserts.js; 'custom' types in the nose radius
  spindleMode: 'css',
  ...LATHE_PROGRAM_DEFAULTS
};

function title(p) { return 'Face Ø' + fmt(p.stockDia, 1).replace(/\.0$/, '') + ', ' + fmt(p.depth, 2).replace(/0$/, '') + ' mm off'; }
function fileName(p) { const n = (v) => String(Math.round(v * 100) / 100); return 'face' + n(p.stockDia) + '-' + n(p.depth) + '.ngc'; }

function check(p, tool) {
  const e = [], c = checkNumbers(p, e);
  if (p.tool !== 'custom' && !tool) e.push('Unknown tool.');
  c.pos('stockDia', 'Stock diameter'); c.nonNeg('boreDia', 'Bore'); c.pos('stickout', 'Stock out of the chuck');
  c.pos('depth', 'Depth to take off'); c.pos('stepdown', 'Depth per pass'); c.nonNeg('finishDepth', 'Finishing pass');
  c.nonNeg('pastCentre', 'Run past the centre'); c.nonNeg('retract', 'Pull-off'); c.nonNeg('clearance', 'Clearance');
  checkLathe(p, e, 'turn');
  if (!e.length && p.boreDia >= p.stockDia) e.push('The bore must be smaller than the stock.');
  if (!e.length && p.finishDepth >= p.depth) e.push('The finishing pass must take less than the whole depth.');
  return e;
}

// the job from the settings alone, for showing it when there is an error
const shapeOf = (p) => ({
  stock: { r: p.stockDia / 2, rIn: p.boreDia / 2, z0: p.depth, z1: -p.stickout },
  part: [[0, p.boreDia / 2], [0, p.stockDia / 2]], kind: 'turn'
});

function generate(p) { return withProblem(work(p), () => shapeOf(p)); }

function work(p) {
  const tool = applyTool(p, 1);
  const out = { params: p, errors: check(p, tool), warnings: [], gcode: '' };
  if (!out.errors.length) autoSpeeds(p, out, p.stockDia, 'turn');
  if (out.errors.length) return out;
  const w = out.warnings, R = p.stockDia / 2, rIn = p.boreDia / 2;
  const finishing = p.finishDepth > 0;
  const rough = steps(p.depth, finishing ? p.finishDepth : 0, p.stepdown);
  const levels = rough.map((z) => ({ z, finish: false }));
  if (finishing) levels.push({ z: 0, finish: true });
  const xEnd = rIn > 0 ? rIn - p.pastCentre : -p.pastCentre;
  const xClear = R + p.clearance, zClear = p.depth + p.clearance;

  if (tool && tool.groove && p.stepdown > tool.w / 2) w.push('Taking ' + fmt(p.stepdown, 2) + ' mm a pass is heavy for a ' + tool.w + ' mm grooving insert; keep it to about ' + fmt(tool.w / 2, 2) + ' mm.');
  if (p.stepdown > 2) w.push('More than 2 mm a pass is a heavy facing cut for a small lathe.');
  if (p.spindleMode !== 'css') w.push('At a constant spindle speed the cutting speed falls to nothing at the centre; constant surface speed (G96) gives a more even finish.');
  if (p.pastCentre > 1) w.push('Running far past the centre takes the tool\'s back edge into the face.');
  latheSpindleWarnings(p, w);

  const b = createLatheProgram(p, spindleOf(p));
  startLathe(b, p, {
    comments: [
      title(p),
      'Stock Ø' + fmt(p.stockDia, 2) + (rIn > 0 ? ' with a Ø' + fmt(p.boreDia, 2) + ' bore' : '') + ', faced from Z' + fmt(p.depth, 3) + ' to Z0',
      levels.length + ' pass' + (levels.length > 1 ? 'es' : '') + (finishing ? ', the last ' + fmt(p.finishDepth, 3) + ' mm at F' + fmt(p.feedFinish, 3) : '') + ', roughing at F' + fmt(p.feedRough, 3) + ' mm/rev',
      tool ? 'Tool: ' + toolName(tool, p.noseRadius, 1) + ', ' + fmt(p.noseRadius, 1) + ' mm nose radius' : toolComment(p, 'right-hand turning or facing tool'),
      spindleComment(p),
      'SETUP: Z0 where the finished face will be (' + fmt(p.depth, 3) + ' mm in from the end), X0 on the centre line'
    ],
    xClear, zClear
  });

  b.feat = 0;
  levels.forEach((lv) => {
    b.phase = 'move';
    b.rapid({ Z: lv.z });
    b.phase = lv.finish ? 'finish' : 'rough';
    b.line({ X: xEnd }, lv.finish ? p.feedFinish : p.feedRough);
    b.phase = 'move';
    b.line({ Z: lv.z + p.retract }, lv.finish ? p.feedFinish : p.feedRough);
    b.rapid({ X: xClear });
  });
  b.done = 1;
  endLathe(b, p, xClear, zClear);
  const fin = b.finish();
  out.gcode = fin.gcode;
  out.program = fin.program;
  out.stats = { ...fin.stats, levels: levels.length, volume: Math.PI * (R * R - rIn * rIn) * p.depth / 1000, per: { word: 'pass', count: levels.length } };

  const z1 = -p.stickout;
  out.scene = {
    stock: { r: R, rIn, z0: p.depth, z1 },
    part: [[0, Math.max(rIn, 0)], [0, R]], feat: 0,
    tool: tool ? { shape: insertParts(tool, p.noseRadius, 1).outline, cut: insertParts(tool, p.noseRadius, 1).cut, kind: 'turn' } : { shape: toolShape('turn'), kind: 'turn' },
    rest: { X: xClear, Z: zClear },
    focus: { X: R, Z: 0 },
    dims: [
      { sel: 'depth', a: [p.depth, R + 4], b: [0, R + 4], text: fmt(p.depth, 2) + ' mm' },
      { sel: 'stock', a: [-4, -R], b: [-4, R], text: 'Ø' + fmt(p.stockDia, 2) }
    ],
    levels: [
      { axis: 'Z', v: zClear, text: 'Clear Z' + fmt(zClear, 1), role: 'clear' },
      ...rough.slice(0, -1).map((z) => ({ axis: 'Z', v: z, role: 'level', sel: 'levels' })),
      { axis: 'Z', v: 0, text: 'Face Z0', role: 'bottom', sel: 'depth' }
    ],
    labels: [{ text: title(p), sel: 'depth' }, { text: levels.length + ' passes' }],
    note: (tool ? tool.code + ' ' : '') + 'R' + fmt(p.noseRadius, 1) + ' nose'
  };
  return out;
}

const applyEdit = (values, name, value) => toolEdit(values, name, value, 1);
const FACING = { DEFAULTS, title, fileName, generate, applyEdit };
export default FACING;
