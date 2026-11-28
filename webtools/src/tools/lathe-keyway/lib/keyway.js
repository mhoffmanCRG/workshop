/*
 * Lathe keyway: slots an internal keyway in a bore with the spindle stopped and locked, the way a
 * shaper would. A slotting tool on a bar in the tool post faces +X (toward the operator); the carriage
 * strokes it into the bore toward the chuck on Z, the cross slide steps it out a little each stroke and
 * pulls it back clear before it returns. More than one keyway: the program stops (M0) for the chuck to
 * be turned by hand to the next one. No DOM access here, so it also loads in Node.
 *
 * The tool cuts the whole keyway width in one lane (a lathe cannot step sideways), so its edge must be
 * as wide as the keyway. Key sizes come from the milling Keyway page's tables.
 *
 * Program frame: Z0 on the face of the hub, +Z toward the tailstock; X0 on the spindle centre line.
 * Feeds are mm/min (G94): the spindle does not turn.
 */
import { createLatheProgram, fmt } from '../../../shared/lathe/program.js';
import { checkNumbers } from '../../../shared/lathe/cutting.js';
import MILL_KEYWAY from '../../keyway/lib/keyway.js';

const { STANDARDS, MATERIALS, sizeFor } = MILL_KEYWAY;

const DEFAULTS = {
  standard: 'DIN',        // key of STANDARDS
  boreDia: 20,
  width: 6,               // keyway width b; the tool edge must be this wide
  depth: 2.8,             // hub depth t2, bore wall to keyway bottom, on the keyway centre line
  hubLength: 25,          // length of the bore from the face
  ends: 'through',        // 'through' | 'blind'
  keyLength: 20,          // blind: keyway length from the face
  stockDia: 50,           // outside of the hub, for the checks and drawings
  keyways: 1,             // equally spaced; the chuck is turned by hand between them
  // tool
  toolWidth: 6,           // width of the cutting edge
  headDepth: 8,           // from the cutting edge back to the far side of the tool head
  reach: 40,              // cutting edge to where the bar gets thicker than the head
  // cutting
  material: 'steel',
  docAuto: true,          // depth per stroke from the material
  doc: 0.04,              // radial depth per stroke
  springStrokes: 2,       // extra strokes at full depth
  strokeFeed: 1500,       // mm/min, cutting stroke toward the chuck
  returnRapid: true,      // stroke back out at rapid, tool pulled clear
  returnFeed: 3000,
  relief: 0.2,            // tool pulled back from the cut before the return stroke
  sideFeed: 500,          // mm/min, stepping in and pulling back
  overtravel: 2,          // through keyway: edge runs this far past the back of the hub
  clearance: 3,           // in front of the face for the return
  // program
  wcs: 'G54',
  toolChange: false,
  toolNumber: 1,
  coolant: 'off',
  // time calculator
  rapidRate: 3600,
  feedOverride: 100,
  quantity: 1
};

const SIZE_FIELDS = ['width', 'depth'];
const num = (v) => fmt(v, 2).replace(/\.?0+$/, '');

function title(p) {
  return (p.keyways > 1 ? p.keyways + ' keyways ' : 'Keyway ') + num(p.width) + ' × ' + num(p.depth) + ' in Ø' + num(p.boreDia);
}
function fileName(p) { return 'keyway' + num(p.width) + 'x' + num(p.depth) + '-' + num(p.boreDia) + (p.keyways > 1 ? '-' + p.keyways : '') + '.ngc'; }

/**
 * Form edits: a standard sets the width and depth from the bore (and the tool width with them); the
 * width or depth typed in switches to Custom. values hold strings, as the inputs do.
 */
function applyEdit(values, name, value) {
  const next = { ...values, [name]: value };
  if (SIZE_FIELDS.indexOf(name) >= 0) {
    if (next.standard !== 'custom') next.standard = 'custom';
    if (name === 'width' && values.toolWidth === values.width) next.toolWidth = value;
    return next;
  }
  if ((name === 'standard' || name === 'boreDia') && next.standard !== 'custom') {
    const s = sizeFor(next.standard, Number(next.boreDia));
    if (s) {
      if (values.toolWidth === values.width) next.toolWidth = String(s.width);
      next.width = String(s.width); next.depth = String(s.depth);
    }
  }
  return next;
}

function check(p) {
  const e = [], c = checkNumbers(p, e);
  if (!STANDARDS[p.standard]) e.push('Unknown key standard.');
  if (!MATERIALS[p.material]) e.push('Unknown material.');
  c.pos('boreDia', 'Bore diameter'); c.pos('width', 'Keyway width'); c.pos('depth', 'Keyway depth');
  c.pos('hubLength', 'Hub length'); c.pos('stockDia', 'Hub outside diameter');
  if (p.ends === 'blind') c.pos('keyLength', 'Keyway length');
  c.int('keyways', 'Number of keyways', 1, 8);
  c.pos('toolWidth', 'Tool edge width'); c.pos('headDepth', 'Tool head depth'); c.pos('reach', 'Tool reach');
  if (!p.docAuto) c.pos('doc', 'Depth per stroke');
  c.int('springStrokes', 'Spring strokes', 0, 10);
  c.pos('strokeFeed', 'Cutting stroke feed'); if (!p.returnRapid) c.pos('returnFeed', 'Return feed');
  c.nonNeg('relief', 'Pull back'); c.pos('sideFeed', 'Feed in and out');
  c.nonNeg('overtravel', 'Overtravel'); c.nonNeg('clearance', 'Clearance');
  c.int('toolNumber', 'Tool number', 1, 99);
  c.pos('rapidRate', 'Rapid rate'); c.pos('feedOverride', 'Feed override');
  if (!(Number.isInteger(p.quantity) && p.quantity >= 1)) e.push('Parts to make must be a whole number, 1 or more.');
  if (e.length) return e;
  if (p.width >= p.boreDia * 0.9) e.push('The keyway is too wide for the bore.');
  if (p.boreDia + 2 * p.depth >= p.stockDia) e.push('The keyway would break through the outside of the hub (Ø' + num(p.stockDia) + ').');
  if (p.ends === 'blind' && p.keyLength > p.hubLength) e.push('A blind keyway must be shorter than the hub.');
  if (p.toolWidth > p.width + 1e-6) e.push('The tool edge (' + num(p.toolWidth) + ' mm) is wider than the keyway.');
  if (p.toolWidth < p.width - 1e-6) e.push('The tool edge (' + num(p.toolWidth) + ' mm) is narrower than the keyway. A lathe cannot step the tool sideways, so grind or choose a tool ' + num(p.width) + ' mm wide.');
  return e;
}

function generate(p) {
  const out = { params: p, errors: [], warnings: [], gcode: '' };
  const mat = MATERIALS[p.material] || MATERIALS.steel;
  if (p.docAuto) { p.doc = mat.doc; out.auto = { doc: p.doc }; }
  out.errors = check(p);
  if (out.errors.length) return out;

  const w = out.warnings, rb = p.boreDia / 2, rBottom = rb + p.depth, hw = p.width / 2, R = p.stockDia / 2;
  // the edge's centre where its corners first touch the bore wall
  const r0 = Math.sqrt(Math.max(0, rb * rb - hw * hw));
  const n = Math.max(1, Math.ceil((rBottom - r0) / p.doc - 1e-9)), step = (rBottom - r0) / n;
  const radii = [];
  for (let i = 1; i <= n; i++) radii.push(r0 + (rBottom - r0) * i / n);
  for (let i = 0; i < p.springStrokes; i++) radii.push(rBottom);
  const strokes = radii.length;
  const blind = p.ends === 'blind';
  const zEnd = blind ? -p.keyLength : -p.hubLength - p.overtravel;     // where the edge stops
  const zBack = blind ? -p.keyLength : -p.hubLength;                    // the keyway's far end
  const zAppr = p.clearance, zClear = p.clearance + 5;
  const strokeLen = zAppr - zEnd;
  const rIn = r0 - p.relief;                                           // pulled back, inside the bore
  const xClear = R + 2;

  // ---- checks on the setup
  const backAt = rIn - p.headDepth;
  if (backAt < -rb + 0.3) out.errors.push('The tool head (' + num(p.headDepth) + ' mm from the edge to its back) does not fit the Ø' + num(p.boreDia) + ' bore with the edge at the wall. It needs less than ' + fmt(rIn + rb - 0.3, 2) + ' mm.');
  if (-zEnd > p.reach + 1e-6) w.push('The edge goes ' + fmt(-zEnd, 1) + ' mm into the bore, more than the tool reach of ' + fmt(p.reach, 1) + ' mm: the bar will hit the face of the hub.');
  if (out.errors.length) return out;
  w.push('The spindle must not turn: lock it, or put the lathe in a low gear, before starting. The program stops it (M5) but never starts it.');
  if (p.depth > 0.35 * p.boreDia) w.push('The keyway is deep for the bore (' + Math.round(p.depth / p.boreDia * 100) + ' % of the diameter); check the hub wall is left strong enough.');
  if (p.doc > mat.doc * 1.6) w.push('A depth per stroke of ' + fmt(p.doc, 3) + ' mm is heavy for ' + mat.label.toLowerCase() + ' (about ' + fmt(mat.doc, 3) + ' mm is usual). The whole cut goes through the carriage and the spindle lock.');
  if (blind) w.push('Blind keyway: the tool stops at the end with nowhere for the chip to go. Turn a relief groove in the bore at Z' + fmt(zBack, 2) + ' first.');
  else w.push('The tool runs ' + num(p.overtravel) + ' mm past the back of the hub: hold the hub so its back face stands clear of the chuck face.');
  if (!blind && p.overtravel < 0.5) w.push('With less than 0.5 mm overtravel the chip may not break off at the back of the hub.');
  if (p.relief < 0.05) w.push('With almost no pull back the edge rubs on the way out and dulls quickly.');
  if (p.keyways > 1) w.push('The program stops (M0) before each further keyway: turn the chuck ' + fmt(360 / p.keyways, 1) + '° by hand, lock it, and press Cycle start.');
  if (strokes * p.keyways > 3000) w.push('That is ' + strokes * p.keyways + ' strokes; a bigger depth per stroke would be quicker.');

  // ---- program; the builder times feeds per turn, so a "spindle" of 1 rpm makes F mm/min
  const b = createLatheProgram(p, { mode: 'rpm', rpm: 1 });
  const std = STANDARDS[p.standard];
  b.comment(title(p) + (p.standard !== 'custom' ? ', ' + std.label : '') + ', ' + (blind ? fmt(p.keyLength, 2) + ' mm blind' : 'through ' + fmt(p.hubLength, 2) + ' mm hub'));
  b.comment('Over bore + keyway ' + fmt(p.boreDia + p.depth, 3) + ', keyway bottom at X' + fmt(2 * rBottom, 3) + ' (diameter mode)');
  b.comment('Tool: ' + fmt(p.width, 2) + ' mm slotting tool, edge facing +X, set on the edge centre');
  b.comment('Strokes: ' + fmt(step, 4) + ' mm each, ' + strokes + ' per keyway incl. ' + p.springStrokes + ' spring, F' + fmt(p.strokeFeed, 0) + ' toward the chuck');
  b.comment('SPINDLE MUST NOT TURN: lock it with the keyway position facing the tool');
  b.comment('SETUP: Z0 on the face of the hub, X0 on the centre line');
  b.raw('G7 G18 G21 G90 G40 G80 G94');
  if (p.wcs) b.raw(p.wcs);
  if (p.toolChange) { b.raw('T' + p.toolNumber + ' M6'); b.raw('G43'); }
  b.raw('M5');
  b.phase = 'move';
  b.rapid({ X: xClear });
  b.rapid({ Z: zClear });
  if (p.coolant === 'flood') b.raw('M8');
  if (p.coolant === 'mist') b.raw('M7');

  for (let k = 0; k < p.keyways; k++) {
    b.feat = k;
    if (k > 0) {
      b.raw('(MSG, Turn the chuck ' + fmt(360 / p.keyways, 1) + ' deg to keyway ' + (k + 1) + ' of ' + p.keyways + ', lock it, then Cycle start)');
      b.raw('M0');
    }
    b.comment('Keyway ' + (k + 1) + ' of ' + p.keyways);
    b.phase = 'move';
    b.rapid({ X: rIn });
    b.rapid({ Z: zAppr });
    radii.forEach((r) => {
      b.phase = 'move';
      b.line({ X: r }, p.sideFeed);                       // step in, in front of the face
      b.phase = 'cut';
      b.line({ Z: zEnd }, p.strokeFeed);                   // the cutting stroke
      b.phase = 'move';
      b.line({ X: Math.max(rIn, r - p.relief) }, p.sideFeed); // pull clear of the cut
      if (p.returnRapid) b.rapid({ Z: zAppr }); else b.line({ Z: zAppr }, p.returnFeed);
    });
    b.phase = 'move';
    b.rapid({ Z: zClear });
    b.done = k + 1;
  }
  b.feat = -1;
  b.phase = 'move';
  b.rapid({ X: xClear });
  if (p.coolant !== 'off') b.raw('M9');
  b.raw('M30');
  const fin = b.finish();
  out.gcode = fin.gcode;
  out.program = fin.program;

  // keyway cross-section: the width times the depth from the bore, less the bore's curve
  const seg = rb * rb * Math.asin(Math.min(1, hw / rb)) - hw * r0;      // between the chord and the arc
  const area = p.width * (rBottom - r0) - seg;
  const keyLen = blind ? p.keyLength : p.hubLength;
  out.stats = { ...fin.stats, strokes, step, strokeLen, over: p.boreDia + p.depth, volume: area * keyLen * p.keyways, per: { word: 'keyway', count: p.keyways }, materialDoc: mat.doc, materialLabel: mat.label };

  // the drawings: the keyway lies on the tool side (+X) only, so the far half shows the plain bore
  const head = Math.min(p.headDepth, rIn + rb - 0.3);
  out.scene = {
    stock: { r: R, rIn: rb, z0: 0, z1: -p.hubLength },
    part: [[0, rb], [0, rBottom], [zBack, rBottom], [zBack, rb]],
    feat: p.keyways - 1,
    oneSide: true,
    slot: { z0: 0, z1: zBack, rb, r1: rBottom, hw, count: p.keyways },
    tool: { shape: [[0, 0], [3, 0], [3, -head * 0.5], [80, -head * 0.5], [80, -head], [0, -head]], kind: 'slot' },
    rest: { X: rIn, Z: zClear },
    focus: { X: (rb + rBottom) / 2, Z: zBack / 2 },
    dims: [
      { sel: 'depth', a: [zBack / 2, rb], b: [zBack / 2, rBottom], text: fmt(p.depth, 2) + ' mm' },
      { sel: 'over', a: [zBack / 3, -rb], b: [zBack / 3, rBottom], text: fmt(p.boreDia + p.depth, 2) },
      { sel: 'stroke', a: [zEnd, rBottom + 3], b: [zAppr, rBottom + 3], text: fmt(strokeLen, 1) + ' mm' }
    ],
    levels: [{ axis: 'Z', v: zAppr, text: 'Z' + fmt(zAppr, 1), role: 'clear' }],
    labels: [{ text: title(p), sel: 'width' }, { text: strokes + ' strokes of ' + fmt(step, 3) + ' mm' + (p.keyways > 1 ? ', ' + p.keyways + ' keyways' : '') }],
    note: 'Spindle locked'
  };
  return out;
}

const LATHE_KEYWAY = { DEFAULTS, STANDARDS, MATERIALS, sizeFor, title, fileName, applyEdit, generate };
export default LATHE_KEYWAY;
