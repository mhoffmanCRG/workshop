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
import { parseSteps, buildContour, roughPasses, finishPass, flatFinish, flatGouge, partOutline, contourFacts, stepsText } from './contour.js';
import { applyTool, toolEdit, toolName, handParts, upAngleOf, hasNeutral, toolsFor } from './inserts.js';
import { parseSketch, sketchContourHand, sketchOutline, leftWords, sketchFacts, sketchSummary, sketchText, DEFAULT_SKETCH } from './sketch.js';

// "An MGMN", "A DCMT": the article for a code read out letter by letter
const an = (code) => (/^[AEFHILMNORSX]/.test(code) ? 'An ' : 'A ');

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
  hand: 'R',              // turning: 'R' right-hand tool, cuts toward the chuck | 'N' neutral (centre) holder, cuts toward the chuck,
                          // follows slopes both ways but no square shoulders | 'L' left-hand, cuts from a relief groove toward the face
  relief: 4,              // left-hand: width of the relief groove at the chuck end the passes start in
  toolRef: 'left',        // a grooving insert used for turning: the corner it is set on, 'left' (chuck side) | 'right' (face side)
  tool: 'dcmt07',         // inserts.js; 'custom' types in the nose radius and the trailing edge angle
  downAngle: 27,          // steepest taper down (smaller toward the chuck, wider deeper in) the trailing edge clears, degrees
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
    feedRough: 0.12, feedFinish: 0.05,
    tool: 'ccmt06', downAngle: 0, noseRadius: 0.4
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

/*
 * What the views show when the outline breaks a rule: the stock, the shape as entered (not cut) and a
 * mark where each rule breaks, in the shape of a result with no moves, so the 3D view and the drawings
 * draw it as they draw any other. marks: [[z, r]].
 */
function problemScene(p, st, steps, marks, side) {
  const inside = side < 0, rStock = p.stockDia / 2, z1 = -p.stickout;
  let part;
  if (st.sketch) part = sketchOutline(st.sketch, inside ? -1 : 1);
  else {
    part = [[0, steps[0].dA / 2]];
    let z = 0;
    steps.forEach((q) => { if (Math.abs(part[part.length - 1][1] - q.dA / 2) > 1e-9) part.push([z, q.dA / 2]); z -= q.L; part.push([z, q.dB / 2]); });
  }
  const last = part[part.length - 1];
  part.push([last[0], inside ? p.preBore / 2 : rStock]);
  const first = marks[0] || [last[0], last[1]];
  return {
    scene: {
      stock: { r: rStock, rIn: inside ? p.preBore / 2 : 0, z0: 0, z1 },
      part, feat: 0, marks,
      tool: { shape: [[0, 0]], kind: inside ? 'bore' : 'turn' },
      rest: null, focus: { X: first[1], Z: first[0] }, dims: [], levels: [],
      labels: [{ text: 'No toolpath: ' + (marks.length ? 'the problem is ringed in red' : 'see the errors') }, { text: 'The shape as entered' }]
    },
    program: { start: { X: rStock + 2, Z: 2 }, moves: [] }
  };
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

  function check(p, steps, tool) {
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
    if (!tool && !(p.downAngle >= 0 && p.downAngle <= 60)) e.push('The trailing edge angle must be from 0° to 60°.');
    if (p.tool !== 'custom' && !tool) e.push('Unknown tool.');
    if (!inside && p.hand === 'N' && tool && !hasNeutral(p.tool)) {
      const t = toolsFor(side)[p.tool];
      e.push(t.groove ? 'A grooving insert already profiles both ways in its MGEHR holder: set Hand to Right.' : 'The ' + t.code + ' does not come in a neutral holder: pick a D or V insert (DCMT, VCMT, VBMT, DNMG, VNMG), or set Hand to Right.');
    }
    if (!inside && p.hand === 'L') c.pos('relief', 'Relief groove width');
    checkLathe(p, e, 'turn');
    if (inside && !e.length && !(p.preBore < p.stockDia)) e.push('The drilled hole must be smaller than the stock.');
    if (inside && !e.length && p.bar >= p.preBore - 2 * p.retract) e.push('The boring bar (Ø' + fmt(p.bar, 1) + ') does not fit in the drilled hole (Ø' + fmt(p.preBore, 1) + ') with room to pull off.');
    return e;
  }

  // Any error that leaves a shape to show brings a problem scene: the stock, the shape as entered and
  // (out.marks, [[z, r]], or the outline's own) a ring where the trouble is.
  function generate(p) {
    const out = work(p);
    // an error found with the outline sound (the jaws, the relief groove) still gets its toolpath, to simulate and see
    // what is wrong; the page does not send, download or copy a program with errors
    if (out.errors.length && out.gcode && out.scene) out.scene.marks = out.marks || [];
    if (out.errors.length && !out.gcode && !out.problem) {
      try {
        const st = stepsOf(p, side);
        if (st.steps && st.steps.length && p.stockDia > 0 && p.stickout > 0 && (side > 0 || p.preBore > 0)) out.problem = problemScene(p, st, st.steps, out.marks || [], side);
      } catch (err) { /* nothing to show */ }
    }
    return out;
  }

  function work(p) {
    const st = stepsOf(p, side), tool = applyTool(p, side);
    const out = { params: p, errors: check(p, st, tool), warnings: [], gcode: '' };
    const steps = st.steps || [];
    if (!out.errors.length) autoSpeeds(p, out, inside ? Math.max(...steps.map((s) => Math.max(s.dA, s.dB))) : p.stockDia, 'turn');
    if (out.errors.length) return out;
    const w = out.warnings;
    const rStock = p.stockDia / 2, qStock = inside ? -p.preBore / 2 : rStock;
    // A left-hand tool cuts from the chuck end of the shape out past the face. The job is worked end
    // for end, as a right-hand one in a mirrored frame (z -> M - z, M the Z of the shape's far end),
    // and its moves are turned back as they are written. The passes start in a relief groove there.
    const left = !inside && p.hand === 'L', neutral = !inside && p.hand === 'N';
    // the steepest rise toward the chuck the tool follows: 90° (a square shoulder) but for a neutral tool
    const maxUp = neutral ? upAngleOf(tool, p) : 90;
    const total = st.sketch ? -st.sketch.pts[st.sketch.pts.length - 1].z : steps.reduce((t, q) => t + q.L, 0);
    const M = -total, zReal = (z) => (left ? M - z : z);
    const contour = st.sketch
      ? sketchContourHand(st.sketch, { side, qStock, maxDown: p.downAngle, maxUp, hand: left ? 'L' : 'R', runOff: p.clearance })
      : buildContour({ side, zFace: 0, steps: left ? steps.slice().reverse().map((q) => ({ dA: q.dB, dB: q.dA, L: q.L })) : steps, qStock, chamfer: p.chamfer, fillet: p.fillet, maxDown: p.downAngle, maxUp, open: left, runOff: p.clearance, zReal });
    out.errors.push(...(left && !st.sketch ? contour.errors.map((t) => leftWords(t)) : contour.errors));
    if (out.errors.length) {
      out.problem = problemScene(p, st, steps, (contour.marks || []).map(([z, q]) => [st.sketch ? z : zReal(z), Math.abs(q)]), side);
      return out;
    }
    w.push(...contour.warnings);
    const segs = contour.segs, facts = st.sketch ? sketchFacts(st.sketch, segs) : contourFacts(steps, segs), zEnd = left ? M : contour.zEnd;
    const z1 = -p.stickout;
    // a flat-fronted (grooving) insert: its width, and how far its edge runs behind the controlled point in the working frame
    const width = tool && tool.groove ? tool.w : 0, ref = width && p.toolRef === 'right' ? 'right' : 'left';
    const leadReal = ref === 'right' ? width : 0, lead = left ? width - leadReal : leadReal;
    // Nose radius compensation. The paths are worked out from the real cutting front, with the controlled
    // point the sharp tip the radius is rounded off (where the tool touches off in X and in Z): a
    // grooving insert's flat edge between two rounds, a pointed tool's nose as a flat of no width
    // between them. cw: that front's width, cLead: how far it runs behind the controlled point.
    const rc = width ? Math.max(0, Math.min(p.noseRadius, width / 2)) : Math.max(0, p.noseRadius);
    const cw = width || 2 * rc, cLead = width ? lead : 0;
    const aZ = p.allowX > 0 || p.allowZ > 0 ? p.allowZ : 0;
    if (left) {
      const need = width ? width + aZ + 0.3 : Math.max(1, aZ + 0.3 + 2 * rc);
      if (p.relief < need) out.errors.push('The relief groove must be at least ' + fmt(need, 1) + ' mm wide for this tool to start in.');
      if (out.errors.length) out.marks = [[M - p.relief / 2, steps.length ? steps[steps.length - 1].dB / 2 : rStock]];   // the relief groove
      else if (M - p.relief < z1 + 0.5 && (out.marks = [[z1, rStock]])) out.errors.push('The relief groove behind the shape (to Z' + fmt(M - p.relief, 1) + ') reaches the chuck jaws: give more stock out of the chuck.');
    } else if (!inside) {
      // a neutral tool's cut ends climbing to the stock past the end of the part
      const zCut = Math.min(zEnd, segs[segs.length - 1].b[0]), past = zEnd - zCut > 0.05;
      if (zCut - p.allowZ < z1 + 0.5) out.errors.push(past ? 'The cut climbs to the stock at ' + fmt(maxUp, 1) + '° past the end of the part, to Z' + fmt(zCut, 1) + ', further than the stock sticks out of the chuck (' + fmt(p.stickout, 1) + ' mm): the tool would hit the jaws.'
        : 'The part (' + fmt(facts.total, 1) + ' mm) is longer than the stock sticks out of the chuck (' + fmt(p.stickout, 1) + ' mm): the tool would hit the jaws.');
      if (out.errors.length) out.marks = [[z1, rStock]];      // the jaws
      else if (zCut < z1 + 3) w.push('The tool comes within ' + fmt(zCut - z1, 1) + ' mm of the chuck jaws.');
    } else if (-zEnd > p.stickout) {
      w.push('The bore goes deeper than the stock sticks out of the chuck. That is fine if the stock is that long inside the jaws.');
    }
    // these errors (out.marks) are about the setup, not the outline: the toolpath is still worked out, for the simulation only
    if (tool && inside && tool.minBar && p.bar < tool.minBar) w.push(an(tool.code) + tool.code + ' insert does not come on a bar thinner than about Ø' + tool.minBar + '.');
    if (tool && tool.radii.indexOf(p.noseRadius) === -1) w.push(an(tool.code) + tool.code + ' insert usually comes with a ' + tool.radii.join(', ') + ' mm nose radius.');
    if (p.noseRadius > 0 && p.feedRough > 0.6 * p.noseRadius) w.push('The roughing feed (' + fmt(p.feedRough, 2) + ' mm/rev) is heavy for a ' + fmt(p.noseRadius, 1) + ' mm nose radius and may chip it; keep it under about ' + fmt(0.6 * p.noseRadius, 2) + ' mm/rev, or use a bigger radius.');
    const flatPath = cw > 0 ? flatFinish(segs, cw, left ? -Infinity : qStock, cLead, rc) : { segs, left: 0 };
    if (flatPath.left > 0.01) w.push((width ? 'A hollow is narrower than the ' + tool.w + ' mm insert' : 'A hollow is too narrow for the R' + fmt(rc, 1) + ' nose') + ': up to ' + fmt(flatPath.left, 2) + ' mm is left in it near Z' + fmt(zReal(flatPath.at), 1) + '. Widen it, or use a ' + (width ? 'narrower insert' : 'smaller nose radius') + '.');
    if (rc > 0 && facts.shaped) w.push('Nose radius compensation is on' + (tool ? ' for the ' + tool.code : '') + ': the R' + fmt(rc, 1) + (width ? ' on both corners' : ' nose') + ' is allowed for, so tapers, chamfers and radii come out to size. Inside corners keep an R' + fmt(rc, 1) + ' fillet. Touch the tool off on a diameter for X and on a face for Z.');
    else if (width && flatPath.segs !== segs) w.push('The ' + tool.code + '\u2019s ' + tool.w + ' mm front edge is kept clear of the part: where the corner it is set on cannot reach, its other corner cuts the outline.');
    if (left) {
      const dEnd = st.sketch ? st.sketch.pts[st.sketch.pts.length - 1].d : steps[steps.length - 1].dB;
      w.push('Left-hand tool: cut the relief groove first (the Grooving page), from Z' + fmt(M, 2) + ' to Z' + fmt(M - p.relief, 2) + ' and down to Ø' + fmt(dEnd, 2) + ' or smaller. Every pass starts in it and cuts toward the face.');
    }
    if (tool && tool.groove && p.doc > tool.w / 2) w.push('A depth of cut of ' + fmt(p.doc, 2) + ' mm is heavy for a ' + tool.w + ' mm grooving insert turning sideways; keep it to about ' + fmt(tool.w / 2, 2) + ' mm.');
    if (p.doc > 1.5 && !inside) w.push('More than 1.5 mm a side is a heavy cut for a small lathe.');
    if (inside && p.doc > 0.8) w.push('More than about 0.8 mm a side is heavy for a boring bar; it chatters as it gets longer.');
    latheSpindleWarnings(p, w);

    const finishing = p.allowX > 0 || p.allowZ > 0;
    // where the passes start, in the working frame: in front of the face, or (left-hand) in the relief groove
    const zStart = left ? (width ? p.relief - 0.1 - width + lead : Math.max(aZ + 0.2, Math.min(p.relief / 2, p.relief - 2 * rc - 0.1))) : p.clearance + lead;
    const xClear = rStock + p.clearance;
    const b = createLatheProgram(p, spindleOf(p));
    startLathe(b, p, {
      comments: [
        title(p),
        st.sketch ? (inside ? 'Bore a ' : 'Turn a ') + sketchSummary(st.sketch) : ((inside ? 'Bore ' : 'Turn ') + stepsText(steps) + (p.chamfer > 0 ? ', ' + fmt(p.chamfer, 2) + ' mm chamfers' : '') + (p.fillet > 0 ? ', R' + fmt(p.fillet, 2) + ' in the corners' : '')),
        'Stock Ø' + fmt(p.stockDia, 2) + (inside ? ' with a Ø' + fmt(p.preBore, 2) + ' hole' : '') + ', ' + fmt(p.stickout, 1) + ' mm out of the chuck',
        'Roughing ' + fmt(p.doc, 2) + ' mm a side at F' + fmt(p.feedRough, 3) + ' mm/rev' + (finishing ? ', leaving ' + fmt(p.allowX, 2) + ' mm (Z ' + fmt(p.allowZ, 2) + ') for one finishing pass at F' + fmt(p.feedFinish, 3) : ''),
        tool ? 'Tool: ' + toolName(tool, p.noseRadius, side, left ? 'L' : 'R', ref) + (inside ? ' Ø' + fmt(p.bar, 1) : '') + ', ' + fmt(p.noseRadius, 1) + ' mm nose radius' + (rc > 0 ? (width ? ', compensated on both corners' : ', compensated') : '')
          : toolComment(p, inside ? 'boring bar Ø' + fmt(p.bar, 1) : left ? 'left-hand turning tool' : neutral ? 'neutral turning tool' : 'right-hand turning tool') + (rc > 0 ? ', nose radius compensated' : ''),
        ...(left ? ['Left-hand tool: passes start in the relief groove at Z' + fmt(M, 2) + ' to Z' + fmt(M - p.relief, 2) + ' and cut toward the face'] : []),
        spindleComment(p),
        'SETUP: Z0 on the face of the part, X0 on the centre line'
      ],
      xClear, zClear: zReal(zStart)
    });

    b.feat = 0;
    // the builder as the mirrored frame sees it: Z turned back as each move is written (arcs find their own direction)
    const mt = (t) => (t.Z === undefined ? t : { ...t, Z: M - t.Z });
    const mb = !left ? b : {
      get phase() { return b.phase; }, set phase(v) { b.phase = v; },
      rapid: (t) => b.rapid(mt(t)), line: (t, F) => b.line(mt(t), F), arc: (to, c, F) => b.arc(mt(to), mt(c), F)
    };
    const rough = roughPasses(mb, { side, segs, width: cw, lead: cLead, rc, up: !!width, open: left, qStock, zStart, doc: p.doc, allowX: finishing ? p.allowX : 0, allowZ: finishing ? p.allowZ : 0, retract: p.retract, feed: p.feedRough });
    if (finishing) finishPass(mb, { side, segs: flatPath.segs, zStart, qStock, retract: p.retract, feed: p.feedFinish });
    b.done = 1;
    endLathe(b, p, xClear, left ? p.clearance : zStart);
    const fin = b.finish();
    const parts = tool ? handParts(tool, p.noseRadius, side, p.bar, left ? 'L' : 'R', ref) : null;
    if (cw > 0) {
      // the rule: the tool's cutting front (a grooving insert's whole edge, corner to corner; a nose's round) never in the part
      const g = flatGouge(fin.program, segs, cw, { side, lead: cLead, rc, mz: left ? (z) => M - z : undefined, reach: width ? parts.reach : 0, shank: width ? parts.shank : 0 });
      if (g.cut > 0.02) {
        out.errors.push((width ? 'The ' + tool.w + ' mm front edge of the ' + tool.code : 'The nose of the tool') + ' would cut ' + fmt(g.cut, 2) + ' mm into the part near Z' + fmt(g.at.z, 1) + ', so no program is made. This is a fault in the page: please report the shape.');
        return out;
      }
      if (g.holder > 0.02) w.push('The holder behind the blade would touch the part: a wall beside it stands more than the blade\u2019s ' + fmt(parts.reach, 0) + ' mm reach above the cut. Check the holder clears it.');
    }
    out.gcode = fin.gcode;
    out.program = fin.program;

    // metal removed: the stock (or hole) down to the outline, by the theorem of Pappus on the samples
    let outline = partOutline(segs, side);
    // left-hand: back in the part's own frame, face first, without the run-off past the face, then up to the stock
    if (left) outline = outline.map(([z, r]) => [M - z, r]).filter(([z]) => z <= 1e-9).reverse().concat([[M, rStock]]);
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
      tool: { shape: parts ? parts.outline : inside ? toolShape('bore', { bar: p.bar }) : toolShape('turn', { down: p.downAngle, neutral }).map(([z, r]) => [left ? -z : z, r]), cut: parts ? parts.cut : undefined, kind: inside ? 'bore' : 'turn' },
      rest: { X: xClear, Z: zReal(zStart) },
      focus: left ? { X: segs[0].a[1], Z: M } : { X: side * segs[segs.length - 1].a[1], Z: zEnd },
      dims,
      levels: [{ axis: 'Z', v: zReal(zStart), text: (left ? 'Start Z' : 'Clear Z') + fmt(zReal(zStart), 1), role: 'clear' }],
      labels: [{ text: title(p), sel: 'part' }, { text: st.sketch ? sketchSummary(st.sketch) : stepsText(steps) }],
      note: (tool ? tool.code + ' ' : '') + (inside ? 'Ø' + fmt(p.bar, 1) + ' bar' : 'R' + fmt(p.noseRadius, 1) + ' nose')
    };
    return out;
  }

  const applyEdit = (values, name, value) => toolEdit(values, name, value, side);
  return { DEFAULTS: DEFAULTS[side], SHAPES: shapes, title, fileName, generate, applyEdit };
}
