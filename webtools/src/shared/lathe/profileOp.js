/*
 * Turning (outside, side 1) and Boring (inside, side -1): a plain diameter, a taper, a list of steps
 * or a sketched outline (sketch.js), with chamfers on the edges and radii in the corners, roughed out in passes along Z and finished in
 * one pass along the outline. No DOM access here, so it also loads in Node.
 *
 * Program frame: Z0 on the face of the part, +Z toward the tailstock; X0 on the spindle centre line.
 */
import { createLatheProgram, fmt } from './program.js';
import {
  LATHE_TOOL_DEFAULTS, LATHE_PROGRAM_DEFAULTS, autoSpeeds, checkLathe, checkNumbers, latheSpindleWarnings,
  spindleOf, spindleComment, startLathe, endLathe, toolComment, toolShape
} from './cutting.js';
import { parseSteps, buildContour, roughPasses, finishPass, partOutline, contourFacts, stepsText } from './contour.js';
import { parseSketch, sketchContour, sketchFacts, sketchSummary, sketchText, DEFAULT_SKETCH } from './sketch.js';

const SHAPES = {
  1: { plain: 'Turn a diameter', taper: 'Turn a taper', steps: 'Turn steps', sketch: 'Turn a sketch' },
  [-1]: { plain: 'Bore a diameter', taper: 'Bore a taper', steps: 'Bore steps', sketch: 'Bore a sketch' }
};

const COMMON = {
  shape: 'plain',
  chamfer: 0.5,           // on each edge, 0 = none
  fillet: 0,              // in each inside corner, 0 = sharp (as sharp as the nose radius)
  doc: 1,                 // depth of cut per roughing pass, on the radius
  allowX: 0.2,            // left for the finishing pass, on the radius; 0 with allowZ 0 = no finishing pass
  allowZ: 0.1,            // and on the shoulders
  retract: 0.5,           // pull-off after each pass
  clearance: 2,           // in front of the face and outside the stock
  downAngle: 30,          // turning: steepest taper getting smaller toward the chuck the tool's trailing edge clears, degrees
  ...LATHE_TOOL_DEFAULTS,
  ...LATHE_PROGRAM_DEFAULTS
};

const DEFAULTS = {
  1: {
    stockDia: 30, stickout: 60,
    dia: 20, length: 30,
    diaStart: 16, diaEnd: 24,
    steps: '16 10; 20 15; 20 24 12',
    sketch: sketchText(DEFAULT_SKETCH[1]),
    ...COMMON
  },
  [-1]: {
    stockDia: 50, stickout: 40,
    preBore: 16,            // the drilled hole
    bar: 12,                // boring bar diameter
    dia: 24, length: 20,
    diaStart: 26, diaEnd: 22,
    steps: '30 8; 24 12',
    sketch: sketchText(DEFAULT_SKETCH[-1]),
    ...COMMON,
    doc: 0.5, allowX: 0.15, allowZ: 0.05, retract: 0.3, chamfer: 0.5,
    feedRough: 0.12, feedFinish: 0.05
  }
};

// The steps of the shape; a sketch gives one per piece that runs along Z (for the labels and speeds).
function stepsOf(p, side) {
  if (p.shape === 'sketch') {
    const sk = parseSketch(p.sketch, side), steps = [];
    for (let i = 1; i < sk.pts.length; i++) {
      const a = sk.pts[i - 1], b = sk.pts[i], L = a.z - b.z;
      if (L > 1e-9) steps.push({ dA: a.d, dB: b.d, L });
    }
    return steps.length ? { steps, sketch: sk } : { error: 'The sketch needs at least one line along Z.', sketch: sk };
  }
  if (p.shape === 'taper') return { steps: [{ dA: p.diaStart, dB: p.diaEnd, L: p.length }] };
  if (p.shape === 'steps') return parseSteps(p.steps);
  return { steps: [{ dA: p.dia, dB: p.dia, L: p.length }] };
}

export function makeProfileOp(side) {
  const shapes = SHAPES[side], inside = side < 0;

  function title(p) {
    const st = stepsOf(p, side);
    if (!st.steps) return shapes[p.shape] || shapes.plain;
    const s = st.steps;
    if (p.shape === 'steps') return shapes.steps + ' (' + s.length + ')';
    if (p.shape === 'sketch') return shapes.sketch + ' (' + st.sketch.pts.length + ' points)';
    return (shapes[p.shape] || shapes.plain) + ' ' + (s[0].dA === s[0].dB ? 'Ø' + fmt(s[0].dA, 2) : 'Ø' + fmt(s[0].dA, 2) + '→' + fmt(s[0].dB, 2)) + ' × ' + fmt(s[0].L, 2);
  }
  function fileName(p) {
    const st = stepsOf(p, side), n = (v) => String(Math.round(v * 100) / 100);
    if (p.shape === 'sketch' && st.steps) return (inside ? 'bore' : 'turn') + '-sketch' + n(Math.max(...st.sketch.pts.map((q) => q.d))) + 'x' + n(-st.sketch.pts[st.sketch.pts.length - 1].z) + '.ngc';
    const s = st.steps && st.steps[0];
    return (inside ? 'bore' : 'turn') + (s ? n(s.dA) + (s.dA !== s.dB ? '-' + n(s.dB) : '') + 'x' + n(st.steps.reduce((t, q) => t + q.L, 0)) : '') + '.ngc';
  }

  function check(p, steps) {
    const e = [], c = checkNumbers(p, e);
    if (!shapes[p.shape]) e.push('Unknown shape.');
    c.pos('stockDia', 'Stock diameter'); c.pos('stickout', 'Stock out of the chuck');
    if (inside) { c.pos('preBore', 'Drilled hole'); c.pos('bar', 'Boring bar diameter'); }
    if (p.shape === 'plain') { c.pos('dia', 'Diameter'); c.pos('length', inside ? 'Depth' : 'Length'); }
    if (p.shape === 'taper') { c.pos('diaStart', 'Diameter at the face'); c.pos('diaEnd', 'Diameter at the end'); c.pos('length', inside ? 'Depth' : 'Length'); }
    if (steps.error) e.push(steps.error);
    c.nonNeg('chamfer', 'Chamfer'); c.nonNeg('fillet', 'Corner radius');
    c.pos('doc', 'Depth of cut'); c.nonNeg('allowX', 'Finishing allowance'); c.nonNeg('allowZ', 'Finishing allowance on the shoulders');
    c.nonNeg('retract', 'Pull-off'); c.nonNeg('clearance', 'Clearance');
    if (!inside && !(p.downAngle >= 0 && p.downAngle <= 60)) e.push('The trailing edge angle must be from 0° to 60°.');
    checkLathe(p, e, 'turn');
    if (inside && !e.length && !(p.preBore < p.stockDia)) e.push('The drilled hole must be smaller than the stock.');
    if (inside && !e.length && p.bar >= p.preBore - 2 * p.retract) e.push('The boring bar (Ø' + fmt(p.bar, 1) + ') does not fit in the drilled hole (Ø' + fmt(p.preBore, 1) + ') with room to pull off.');
    return e;
  }

  function generate(p) {
    const st = stepsOf(p, side);
    const out = { params: p, errors: check(p, st), warnings: [], gcode: '' };
    const steps = st.steps || [];
    if (!out.errors.length) autoSpeeds(p, out, inside ? Math.max(...steps.map((s) => Math.max(s.dA, s.dB))) : p.stockDia, 'turn');
    if (out.errors.length) return out;
    const w = out.warnings;
    const rStock = p.stockDia / 2, qStock = inside ? -p.preBore / 2 : rStock;
    const contour = st.sketch
      ? sketchContour(st.sketch, { side, qStock, maxDown: p.downAngle })
      : buildContour({ side, zFace: 0, steps, qStock, chamfer: p.chamfer, fillet: p.fillet, maxDown: p.downAngle });
    out.errors.push(...contour.errors);
    if (out.errors.length) return out;
    w.push(...contour.warnings);
    const segs = contour.segs, facts = st.sketch ? sketchFacts(st.sketch, segs) : contourFacts(steps, segs), zEnd = contour.zEnd;
    const z1 = -p.stickout;
    if (!inside) {
      if (zEnd - p.allowZ < z1 + 0.5) out.errors.push('The part (' + fmt(facts.total, 1) + ' mm) is longer than the stock sticks out of the chuck (' + fmt(p.stickout, 1) + ' mm): the tool would hit the jaws.');
      else if (zEnd < z1 + 3) w.push('The tool comes within ' + fmt(zEnd - z1, 1) + ' mm of the chuck jaws.');
    } else if (-zEnd > p.stickout) {
      w.push('The bore goes deeper than the stock sticks out of the chuck. That is fine if the stock is that long inside the jaws.');
    }
    if (out.errors.length) return out;
    if (facts.shaped && p.noseRadius > 0) {
      w.push('There is no nose radius compensation, so tapers, chamfers and radii come out a little off: up to about ' + fmt(p.noseRadius * 0.3, 2) +
        ' mm with a ' + fmt(p.noseRadius, 1) + ' mm nose radius. Shoulders and plain diameters are exact.');
    }
    if (p.doc > 1.5 && !inside) w.push('More than 1.5 mm a side is a heavy cut for a small lathe.');
    if (inside && p.doc > 0.8) w.push('More than about 0.8 mm a side is heavy for a boring bar; it chatters as it gets longer.');
    latheSpindleWarnings(p, w);

    const finishing = p.allowX > 0 || p.allowZ > 0;
    const zStart = p.clearance, xClear = rStock + p.clearance;
    const b = createLatheProgram(p, spindleOf(p));
    startLathe(b, p, {
      comments: [
        title(p),
        st.sketch ? (inside ? 'Bore a ' : 'Turn a ') + sketchSummary(st.sketch) : ((inside ? 'Bore ' : 'Turn ') + stepsText(steps) + (p.chamfer > 0 ? ', ' + fmt(p.chamfer, 2) + ' mm chamfers' : '') + (p.fillet > 0 ? ', R' + fmt(p.fillet, 2) + ' in the corners' : '')),
        'Stock Ø' + fmt(p.stockDia, 2) + (inside ? ' with a Ø' + fmt(p.preBore, 2) + ' hole' : '') + ', ' + fmt(p.stickout, 1) + ' mm out of the chuck',
        'Roughing ' + fmt(p.doc, 2) + ' mm a side at F' + fmt(p.feedRough, 3) + ' mm/rev' + (finishing ? ', leaving ' + fmt(p.allowX, 2) + ' mm (Z ' + fmt(p.allowZ, 2) + ') for one finishing pass at F' + fmt(p.feedFinish, 3) : ''),
        toolComment(p, inside ? 'boring bar Ø' + fmt(p.bar, 1) : 'right-hand turning tool'),
        spindleComment(p),
        'SETUP: Z0 on the face of the part, X0 on the centre line'
      ],
      xClear, zClear: zStart
    });

    b.feat = 0;
    const rough = roughPasses(b, { side, segs, qStock, zStart, doc: p.doc, allowX: finishing ? p.allowX : 0, allowZ: finishing ? p.allowZ : 0, retract: p.retract, feed: p.feedRough });
    if (finishing) finishPass(b, { side, segs, zStart, qStock, retract: p.retract, feed: p.feedFinish });
    b.done = 1;
    endLathe(b, p, xClear, zStart);
    const fin = b.finish();
    out.gcode = fin.gcode;
    out.program = fin.program;

    // metal removed: the stock (or hole) down to the outline, by the theorem of Pappus on the samples
    const outline = partOutline(segs, side);
    let vol = 0;
    for (let i = 1; i < outline.length; i++) {
      const [za, ra] = outline[i - 1], [zb, rb] = outline[i];
      const rr = (ra + rb) / 2, dz = za - zb;
      vol += Math.PI * Math.abs(rStock * rStock - rr * rr) * dz * (inside ? 0 : 1);
      if (inside) vol += Math.PI * Math.abs(rr * rr - (p.preBore / 2) ** 2) * dz;
    }
    out.stats = { ...fin.stats, passes: rough.levels.length, finishing, volume: vol / 1000, facts, zEnd, per: { word: 'pass', count: rough.levels.length + (finishing ? 1 : 0) } };

    const dims = [];
    const lenR = inside ? -p.preBore / 2 - 3 : rStock + 4;
    dims.push({ sel: 'length', a: [0, lenR], b: [-facts.total, lenR], text: fmt(facts.total, 2) + ' mm' });
    steps.forEach((s, i) => {
      const zMid = -steps.slice(0, i).reduce((t, q) => t + q.L, 0) - s.L / 2, d = (s.dA + s.dB) / 2;
      dims.push({ sel: 'part', a: [zMid, -d / 2], b: [zMid, d / 2], text: 'Ø' + fmt(d, 2) });
    });
    dims.push({ sel: 'stock', a: [z1 + 4, -(inside ? p.preBore : p.stockDia) / 2], b: [z1 + 4, (inside ? p.preBore : p.stockDia) / 2], text: 'Ø' + fmt(inside ? p.preBore : p.stockDia, 2) });
    out.scene = {
      stock: { r: rStock, rIn: inside ? p.preBore / 2 : 0, z0: 0, z1 },
      part: outline, feat: 0,
      tool: { shape: inside ? toolShape('bore', { bar: p.bar }) : toolShape('turn', { down: p.downAngle }), kind: inside ? 'bore' : 'turn' },
      rest: { X: xClear, Z: zStart },
      focus: { X: side * segs[segs.length - 1].a[1], Z: zEnd },
      dims,
      levels: [{ axis: 'Z', v: zStart, text: 'Clear Z' + fmt(zStart, 1), role: 'clear' }],
      labels: [{ text: title(p), sel: 'part' }, { text: st.sketch ? sketchSummary(st.sketch) : stepsText(steps) }],
      note: inside ? 'Ø' + fmt(p.bar, 1) + ' bar' : 'R' + fmt(p.noseRadius, 1) + ' nose'
    };
    return out;
  }

  return { DEFAULTS: DEFAULTS[side], SHAPES: shapes, title, fileName, generate };
}
