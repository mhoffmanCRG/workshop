/*
 * The common ISO indexable turning tools: the insert and the holder it sits in. A tool fixes the
 * entering angle (kr, of the main cutting edge to the feed along Z) and the nose angle (eps), and
 * from them the trailing edge angle (180 - kr - eps): how steep a taper getting smaller toward the
 * chuck (or a bore getting wider deeper in) it can follow, less a few degrees so the edge never
 * rubs. All of them have kr of 90° or more, so they cut square shoulders and can face.
 *
 * n: the neutral (centre) holder the insert also comes in, [code, kr], with the insert pointing
 * straight at the work: kr = (180 - eps) / 2, so both edges stand at the same angle and the tool
 * follows slopes up and down alike, but cannot cut a square shoulder (hand 'N' on Turning).
 *
 * 'custom' is a ground HSS tool or anything else: its nose radius and trailing edge angle are typed in.
 * No DOM access.
 */

// shape: the insert outline; l: cutting edge length (mm); radii: the nose radii sold for it.
const T = (code, holder, kr, eps, shape, l, radii, r, extra = {}) => ({ code, holder, kr, eps, shape, l, radii, r, ...extra });

export const TURNING_TOOLS = {
  ccmt06: T('CCMT 0602', 'SCLCR', 95, 80, 'rhombic', 6.4, [0.2, 0.4, 0.8], 0.4, { pos: true }),
  ccmt09: T('CCMT 09T3', 'SCLCR', 95, 80, 'rhombic', 9.7, [0.2, 0.4, 0.8], 0.4, { pos: true }),
  dcmt07: T('DCMT 0702', 'SDJCR', 93, 55, 'rhombic', 7.75, [0.2, 0.4, 0.8], 0.4, { pos: true, n: ['SDNCN', 62.5] }),
  dcmt11: T('DCMT 11T3', 'SDJCR', 93, 55, 'rhombic', 11.6, [0.2, 0.4, 0.8], 0.4, { pos: true, n: ['SDNCN', 62.5] }),
  tcmt11: T('TCMT 1102', 'STGCR', 91, 60, 'triangle', 11, [0.2, 0.4, 0.8], 0.4, { pos: true }),
  vcmt11: T('VCMT 1103', 'SVJCR', 93, 35, 'rhombic', 11.1, [0.2, 0.4, 0.8], 0.4, { pos: true, n: ['SVVCN', 72.5] }),
  vbmt16: T('VBMT 1604', 'SVJBR', 93, 35, 'rhombic', 16.6, [0.2, 0.4, 0.8], 0.4, { pos: true, n: ['SVVBN', 72.5] }),
  cnmg12: T('CNMG 1204', 'PCLNR', 95, 80, 'rhombic', 12.9, [0.4, 0.8, 1.2], 0.8),
  dnmg15: T('DNMG 1504', 'PDJNR', 93, 55, 'rhombic', 15.5, [0.4, 0.8, 1.2], 0.8, { n: ['PDNNN', 62.5] }),
  tnmg16: T('TNMG 1604', 'MTJNR', 93, 60, 'triangle', 16.5, [0.4, 0.8, 1.2], 0.8),
  vnmg16: T('VNMG 1604', 'MVJNR', 93, 35, 'rhombic', 16.6, [0.4, 0.8, 1.2], 0.4, { n: ['MVVNN', 72.5] }),
  wnmg08: T('WNMG 0804', 'PWLNR', 95, 80, 'trigon', 8.7, [0.4, 0.8, 1.2], 0.8)
};

// Boring bars, named the ISO way (S<bar>-<holder><size>); minBar is the thinnest bar the insert comes on.
export const BORING_TOOLS = {
  ccmt06: T('CCMT 0602', 'SCLCR', 95, 80, 'rhombic', 6.4, [0.2, 0.4, 0.8], 0.4, { pos: true, minBar: 8 }),
  ccmt09: T('CCMT 09T3', 'SCLCR', 95, 80, 'rhombic', 9.7, [0.2, 0.4, 0.8], 0.4, { pos: true, minBar: 16 }),
  dcmt07: T('DCMT 0702', 'SDUCR', 93, 55, 'rhombic', 7.75, [0.2, 0.4, 0.8], 0.4, { pos: true, minBar: 10 }),
  dcmt11: T('DCMT 11T3', 'SDUCR', 93, 55, 'rhombic', 11.6, [0.2, 0.4, 0.8], 0.4, { pos: true, minBar: 16 }),
  tcmt11: T('TCMT 1102', 'STFCR', 91, 60, 'triangle', 11, [0.2, 0.4, 0.8], 0.4, { pos: true, minBar: 12 }),
  vcmt11: T('VCMT 1103', 'SVUCR', 93, 35, 'rhombic', 11.1, [0.2, 0.4, 0.8], 0.4, { pos: true, minBar: 16 }),
  cnmg12: T('CNMG 1204', 'PCLNR', 95, 80, 'rhombic', 12.9, [0.4, 0.8, 1.2], 0.8, { minBar: 20 }),
  dnmg15: T('DNMG 1504', 'PDUNR', 93, 55, 'rhombic', 15.5, [0.4, 0.8, 1.2], 0.8, { minBar: 25 })
};

const MARGIN = 5;    // degrees kept clear between the trailing edge and the work

export function toolsFor(side) { return side < 0 ? BORING_TOOLS : TURNING_TOOLS; }

/**
 * A turning tool as its hand holds it: hand 'N' puts the insert in its neutral holder (t.n), which
 * has its own code and entering angle. Right and left hand keep the catalogue's geometry (a left-hand
 * holder is the right-hand one mirrored). Boring bars (side -1) have no hand.
 */
export function handTool(t, hand, side = 1) {
  if (!t || side < 0 || hand !== 'N' || !t.n) return t;
  return { ...t, holder: t.n[0], kr: t.n[1], neutral: true };
}
/** Whether the tool comes in a neutral holder (a typed-in tool can be ground either way). */
export const hasNeutral = (id, side = 1) => side > 0 && (id === 'custom' || !!(TURNING_TOOLS[id] && TURNING_TOOLS[id].n));

export function toolOf(p, side) {
  const t = p.tool && p.tool !== 'custom' ? toolsFor(side)[p.tool] || null : null;
  return handTool(t, p.hand, side);
}

/** The steepest taper down (toward the chuck, or wider deeper in a bore) the tool can follow, degrees. */
export function downAngleOf(t) { return t.groove ? 90 : Math.max(0, 180 - t.kr - t.eps - MARGIN); }

/**
 * The steepest rise toward the chuck (a shoulder) the tool can follow, degrees: 90 for a tool whose
 * main edge stands at 90° or more (a square shoulder), less for a neutral tool, whose main edge leans
 * toward the chuck. A typed-in neutral tool (custom) is taken as ground the same both ways.
 */
export function upAngleOf(t, p = {}) {
  if (!t) return p.hand === 'N' ? Math.min(90, Number(p.downAngle) || 0) : 90;
  return t.groove || t.kr >= 90 ? 90 : Math.max(0, t.kr - MARGIN);
}

/** The options of the tool select. */
export function toolOptions(side) {
  const list = toolsFor(side);
  return Object.keys(list).map((k) => {
    const t = list[k];
    return [k, t.code + ' ' + (side < 0 ? 'S..-' : '') + t.holder];
  }).concat([['custom', side < 0 ? 'Other bar (type in)' : 'HSS or other (type in)']]);
}

/** One line on what the tool is and what it can follow. */
export function toolNote(t, side, taper = true) {
  if (!t) return '';
  if (t.groove) {
    return t.code + ' grooving insert, ' + t.w + ' mm wide with R' + t.r + ' corners, in an MGEHR holder, set on its chuck-side corner. ' +
      (taper ? 'Follows any taper, radius or drop toward the chuck: the path keeps its flat front clear of the part and the face-side corner cuts where the outline falls. Hollows narrower than the insert cannot be reached. ' : '') + 'Keep the depth of cut to about half its width.';
  }
  const d = downAngleOf(t);
  if (t.neutral) {
    return (t.pos ? 'Positive' : 'Negative') + ' ' + t.eps + '° ' + t.shape + ' insert on a ' + t.kr + '° neutral ' + t.holder + ' holder, pointing straight in. ' +
      (taper ? 'Cuts toward the chuck and follows slopes down and back up to ' + d + '° (hollows, balls, vees), but cannot cut a square shoulder: shoulders need a slope, and the end of the cut climbs to the stock at ' + d + '°.' : 'Cannot cut a square shoulder.') +
      (t.pos ? '' : ' Needs more power than a positive insert: heavy for a small lathe.');
  }
  return (t.pos ? 'Positive' : 'Negative') + ' ' + t.eps + '° ' + t.shape + ' insert on a ' + t.kr + '° ' + (side < 0 ? 'boring bar' : 'holder') + '. ' +
    (!taper ? '' : d > 0 ? 'Follows tapers ' + (side < 0 ? 'widening deeper in' : 'down toward the chuck') + ' up to ' + d + '°.'
      : 'Cuts square shoulders, but cannot follow a taper ' + (side < 0 ? 'widening deeper in' : 'down toward the chuck') + '.') +
    (t.pos ? '' : ' Needs more power than a positive insert: heavy for a small lathe.');
}

/**
 * Settles the tool settings in params p before generating: a catalogue tool sets the trailing edge
 * angle and is carbide. Returns the tool, or null for a custom one.
 */
export function applyTool(p, side) {
  const t = toolOf(p, side);
  if (!t) return null;
  p.downAngle = downAngleOf(t);
  p.insert = 'carbide';
  return t;
}

/**
 * Form edit hook: choosing a tool sets its usual nose radius (and the trailing edge angle shown).
 * Choosing the neutral hand with a tool that has no neutral holder picks one that has, of the same
 * kind (positive or negative) where there is one.
 */
export function toolEdit(values, name, value, side) {
  const next = { ...values, [name]: value };
  if (name === 'hand' && side > 0 && value === 'N' && !hasNeutral(values.tool, side)) {
    const cur = TURNING_TOOLS[values.tool], ids = Object.keys(TURNING_TOOLS).filter((k) => TURNING_TOOLS[k].n);
    return toolEdit(next, 'tool', ids.find((k) => cur && !!TURNING_TOOLS[k].pos === !!cur.pos) || ids[0], side);
  }
  if (name === 'hand' && 'downAngle' in values) {
    const t = handTool(toolsFor(side)[values.tool], value, side);
    if (t) next.downAngle = String(downAngleOf(t));
  }
  if (name === 'tool') {
    const t = handTool(toolsFor(side)[value], values.hand, side);
    if (t) {
      if (t.radii.indexOf(Number(values.noseRadius)) === -1) next.noseRadius = String(t.r);
      if ('downAngle' in values) next.downAngle = String(downAngleOf(t));
      if (side < 0 && t.minBar && Number(values.bar) < t.minBar) next.bar = String(t.minBar);
    } else if ('downAngle' in values && !(Number(values.downAngle) <= 60)) {
      // coming from a grooving insert (which follows any drop): a typed-in tool takes 0 to 60 degrees
      next.downAngle = side < 0 ? '0' : '30';
    }
  }
  return next;
}

/** "DCMT 070204, SDJCR holder", for the program comments. */
export function toolName(t, nose, side, hand = 'R', ref = 'left') {
  if (t.groove) return t.code + ', MGEH' + hand + ' holder, ' + t.w + ' mm wide, set on the ' + (ref === 'right' ? 'face-side' : 'chuck-side') + ' corner';
  const rr = String(Math.round(nose * 10)).padStart(2, '0'), holder = hand === 'L' ? t.holder.replace(/R$/, 'L') : t.holder;
  return t.code + rr + ', ' + (side < 0 ? 'S..-' : '') + holder + ' ' + (side < 0 ? 'boring bar' : 'holder');
}

/**
 * The outline of an insert in its holder around the controlled point (the imaginary tip, where the
 * tangents to the nose along X and Z meet), in (z, r) for a tool on the outside; side -1 gives a
 * boring bar of diameter bar running out of the bore toward +Z.
 */
export function insertShape(t, nose = 0.4, side = 1, bar = 12) { return insertParts(t, nose, side, bar).outline; }

/** The outline (holder and insert together) and the insert alone, for pictures of the tool. */
export function insertParts(t, nose = 0.4, side = 1, bar = 12) {
  if (t.groove) return grooveParts(t, 'left', side);
  const rad = Math.PI / 180, kr = t.kr * rad, eps = t.eps * rad, l = t.l;
  const dL = [Math.cos(Math.PI - kr), Math.sin(Math.PI - kr)];                 // along the main edge, away from the nose
  const dT = [Math.cos(Math.PI - kr - eps), Math.sin(Math.PI - kr - eps)];     // along the trailing edge
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
  // the sharp outline with its nose corner at the origin
  const A = add([0, 0], dL, l), B = add([0, 0], dT, l);
  let back;
  if (t.shape === 'triangle') back = [];
  else if (t.shape === 'trigon') back = [[(A[0] + B[0]) * 0.62, (A[1] + B[1]) * 0.62]];
  else back = [add(A, dT, l)];
  // the nose radius: centre on the bisector, the arc between its tangent points on the two edges
  const rn = Math.max(0.05, nose), u = [(dL[0] + dT[0]), (dL[1] + dT[1])], un = Math.hypot(u[0], u[1]);
  const c = [u[0] / un * rn / Math.sin(eps / 2), u[1] / un * rn / Math.sin(eps / 2)];
  const a0 = Math.atan2(-dT[0], dT[1]), a1 = a0 - (Math.PI - eps);              // normal of the trailing edge, round to the main edge's
  const arc = [];
  for (let k = 0; k <= 8; k++) { const a = a0 + (a1 - a0) * k / 8; arc.push([c[0] + rn * Math.cos(a), c[1] + rn * Math.sin(a)]); }
  // the imaginary tip: the lowest z and the lowest r of the nose
  const z0 = Math.min(...arc.map((q) => q[0])), r0 = Math.min(...arc.map((q) => q[1]));
  const mv = (q) => [q[0] - z0, q[1] - r0];
  const ins = arc.map(mv), Am = mv(A), Bm = mv(B), backM = back.map(mv);
  let pts, insert = [...ins, Am, ...backM, Bm];
  if (side < 0) {
    // a boring bar: the bar under the insert (toward the centre), running out toward +Z
    const top = Math.max(0.6, Bm[1]), d = Math.max(bar, Am[1] - top + 1), zL = Math.min(Am[0], 0) - 0.5;
    pts = [...ins.slice().reverse(), Bm, [80, top], [80, top + d], [zL, top + d], [zL, Am[1]], Am];
    pts = pts.map(([z, r]) => [z, -r]);
    insert = insert.map(([z, r]) => [z, -r]);
  } else {
    // a square shank above the insert
    const all = [Am, Bm, ...backM], zL = Math.min(Am[0], 0) - 1, zR = Math.max(...all.map((q) => q[0])) + 1;
    const H = Math.max(...all.map((q) => q[1])) + 14;
    pts = [...ins.slice().reverse(), Bm, [zR, Math.max(Bm[1], 1.5)], [zR, H], [zL, H], [zL, Am[1]], Am];
  }
  return { outline: pts, insert, cut: [insert] };
}

/*
 * Grooving and parting: MGMN-style double-ended inserts in a blade holder (MGEHR outside, MGIVR in a
 * bore). w: width (the blade width), r: corner radius, reach: about how deep the holder's blade
 * cuts (outside: radial, so parting up to twice that diameter), minBore: about the smallest bore an
 * MGIVR bar of that width fits. Sizes vary a little between makers, so these are guides.
 */
const G = (code, w, r, reach, minBore) => ({ code, w, r, reach, minBore, groove: true });
export const GROOVE_TOOLS = {
  mgmn150: G('MGMN 150', 1.5, 0.2, 12, 16),
  mgmn200: G('MGMN 200', 2, 0.2, 17, 20),
  mgmn250: G('MGMN 250', 2.5, 0.2, 18, 22),
  mgmn300: G('MGMN 300', 3, 0.4, 20, 25),
  mgmn400: G('MGMN 400', 4, 0.4, 24, 32),
  mgmn500: G('MGMN 500', 5, 0.4, 25, 40)
};
export const grooveHolder = (side) => (side < 0 ? 'MGIVR' : 'MGEHR');

/** The tools of a catalogue: 'turn' (TURNING_TOOLS or BORING_TOOLS by side) or 'groove'. */
export function catalog(kind, side) { return kind === 'groove' ? GROOVE_TOOLS : toolsFor(side); }

/** A grooving tool from params, or null for a custom blade; sets the blade width and corner radius. */
export function applyGroove(p) {
  const t = p.tool && p.tool !== 'custom' ? GROOVE_TOOLS[p.tool] || null : null;
  if (!t) return null;
  p.bladeWidth = t.w;
  p.noseRadius = t.r;
  p.insert = 'carbide';
  return t;
}

/** Form edit hook for grooving and parting: choosing an insert shows its width and corner radius. */
export function grooveEdit(values, name, value) {
  const next = { ...values, [name]: value };
  const t = name === 'tool' && GROOVE_TOOLS[value];
  if (t) {
    next.bladeWidth = String(t.w);
    if ('noseRadius' in values) next.noseRadius = String(t.r);
  }
  return next;
}

export function grooveName(t, side) { return t.code + ', ' + grooveHolder(side) + ' holder, ' + t.w + ' mm wide, R' + t.r + ' corners'; }

/**
 * A grooving insert in its blade holder around the controlled corner (ref 'left', the chuck side, or
 * 'right'), in (z, r) for outside; side -1 mirrors it into a bore. The insert is the cutting head at
 * the tip; the blade behind it reaches t.reach, then the shank steps out toward +Z.
 */
export function grooveParts(t, ref = 'left', side = 1) {
  const w = t.w, z0 = ref === 'right' ? -w : 0, rc = Math.min(t.r, w / 4), Hi = Math.max(4, w * 1.6), rel = Math.min(0.12, w * 0.05);
  const corner = (cz, cr, a0, a1) => { const o = []; for (let k = 0; k <= 4; k++) { const a = a0 + (a1 - a0) * k / 4; o.push([cz + rc * Math.cos(a), cr + rc * Math.sin(a)]); } return o; };
  const tip = [...corner(z0 + rc, rc, Math.PI, 1.5 * Math.PI), ...corner(z0 + w - rc, rc, 1.5 * Math.PI, 2 * Math.PI)];
  const insert = [[z0 + rel, Hi], ...tip, [z0 + w - rel, Hi]];
  const D = Math.max(t.reach, Hi + 2), S = 12;
  const outline = [[z0 + rel, Hi], ...tip, [z0 + w - rel, Hi], [z0 + w - rel, D], [z0 + w + S, D], [z0 + w + S, D + S], [z0 + rel, D + S]];
  const blade = [...tip, [z0 + w - rel, D], [z0 + rel, D]];          // all that goes into the cut
  const m = (pts) => (side < 0 ? pts.map(([z, r]) => [z, -r]) : pts);
  return { outline: m(outline), insert: m(insert), cut: [m(blade)], reach: D, shank: S };
}

// MGMN inserts also turn: along Z toward the chuck on the chuck-side corner (Turning and Facing)
Object.keys(GROOVE_TOOLS).forEach((k) => {
  const g = GROOVE_TOOLS[k];
  TURNING_TOOLS[k] = { ...g, holder: 'MGEHR', kr: 90, eps: 90, shape: 'grooving', radii: [g.r], pos: true };
});

/**
 * The picture of a turning tool for its hand and (a grooving insert) the corner it is set on:
 * { outline, cut, reach?, shank? } around the controlled point. hand 'L' mirrors it end for end: a
 * left-hand holder, cutting toward the face.
 */
export function handParts(t, nose, side, bar, hand = 'R', ref = 'left') {
  const left = hand === 'L' && side > 0;
  const p = t.groove ? grooveParts(t, left ? (ref === 'right' ? 'left' : 'right') : ref, side) : insertParts(t, nose, side, bar);
  if (!left) return p;
  const flip = (pts) => pts.map(([z, r]) => [-z, r]);
  return { ...p, outline: flip(p.outline), insert: p.insert && flip(p.insert), cut: p.cut.map(flip) };
}
