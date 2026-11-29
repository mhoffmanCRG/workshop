/*
 * Rewrites a LinuxCNC program for GRBL 1.1 (3-axis mill). Plain text in, plain text out, so it
 * works for every generator; no DOM access, so it also loads in Node.
 *
 *   canned drilling cycles  G81 / G82 / G83 / G73 (with G98 / G99) are written out as the G0 / G1 /
 *                           G4 moves LinuxCNC makes for them (interp_cycles.cc): GRBL has no cycles
 *   tool change             T.. M6 becomes M5, a comment and M0 (GRBL has no tool changer)
 *   tool length offset      G43 H.. is left out (GRBL has no tool table; touch off each tool)
 *   anything else GRBL cannot run (lathe modes, G76, G33.1 rigid tapping, M19 spindle orient,
 *   a 4th axis, ...) is reported as an error, with what to do about it.
 *
 * Returns { gcode, lineMap, errors, warnings }. lineMap[i] is the line of the new program where line
 * i of the old one starts, so the preview's moves can be pointed at the new lines.
 */
import { fmt } from '../toolpath/program.js';

const SUPPORTED_G = new Set(['0', '1', '2', '3', '4', '10', '17', '18', '19', '20', '21', '28', '28.1', '30', '30.1',
  '38.2', '38.3', '38.4', '38.5', '40', '43.1', '49', '53', '54', '55', '56', '57', '58', '59', '61', '80',
  '90', '91', '91.1', '92', '92.1', '93', '94']);
const SUPPORTED_M = new Set(['0', '1', '2', '3', '4', '5', '7', '8', '9', '30', '56']);
const CYCLES = new Set(['73', '81', '82', '83']);
const AXES = new Set(['X', 'Y', 'Z']);
const BACKOFF = 0.254;     // LinuxCNC's peck back-off (0.010 in): G73 lifts this far, G83 comes back down to it

const LATHE = 'Lathe programs need LinuxCNC.';
const WHY = {
  G7: ['diameter mode', LATHE], G8: ['radius mode', LATHE], G95: ['feed per revolution', LATHE],
  G96: ['constant surface speed', LATHE], G97: ['spindle speed mode', LATHE], G76: ['the threading cycle', LATHE],
  G33: ['spindle-synchronised motion', LATHE], 'G33.1': ['rigid tapping', 'Pick a drilling cycle instead, or switch the G-code to LinuxCNC.'],
  G41: ['cutter compensation', ''], G42: ['cutter compensation', ''], G64: ['path blending', ''],
  M19: ['spindle orient', 'Untick spindle orient and lock the spindle by hand.']
};

function num(v) { return fmt(v, 4); }

export function toGrbl(gcode) {
  const src = String(gcode || '').replace(/\n$/, '').split('\n');
  const out = [], lineMap = [], errors = [], warnings = [];
  const bad = new Map();                 // unsupported code -> first line number
  const pos = { X: undefined, Y: undefined, Z: undefined };
  let incremental = false;
  let motion = null;                     // '0'..'3', a cycle code, or null after G80
  let cyc = {};                          // sticky cycle words: Z R Q P F
  let retract = 98;                      // G98 is LinuxCNC's default
  let feed = null;
  let expanded = false, toolChange = false, lengthOffset = false;

  function rapid(t) {
    const ws = [];
    ['X', 'Y', 'Z'].forEach((k) => {
      if (t[k] === undefined || (pos[k] !== undefined && Math.abs(pos[k] - t[k]) < 1e-9)) return;
      ws.push(k + num(t[k]));
      pos[k] = t[k];
    });
    if (ws.length) out.push('G0 ' + ws.join(' '));
  }
  function feedTo(z) {
    out.push('G1 Z' + num(z) + ' F' + fmt(feed, 0));
    pos.Z = z;
  }

  // One hole of a canned cycle at (x, y), as LinuxCNC moves for it.
  function hole(code, x, y) {
    const R = cyc.R, bottom = cyc.Z, Q = cyc.Q;
    let start = pos.Z;
    if (start === undefined || start < R) { rapid({ Z: R }); start = R; }
    const clear = retract === 99 ? R : start;
    rapid({ X: x, Y: y });
    rapid({ Z: R });
    if (code === '83' || code === '73') {
      for (let d = R - Q; d > bottom + 1e-9; d -= Q) {
        feedTo(d);
        if (code === '83') rapid({ Z: R });
        rapid({ Z: d + BACKOFF });
      }
    }
    feedTo(bottom);
    if (code === '82' && cyc.P > 0) out.push('G4 P' + fmt(cyc.P, 2));
    rapid({ Z: clear });
    expanded = true;
  }

  src.forEach((text, i) => {
    lineMap[i] = out.length;
    const code = text.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '');
    const words = [];
    code.replace(/([A-Za-z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g, (_, l, v) => { words.push([l.toUpperCase(), v]); return ''; });
    if (!words.length) { out.push(text); return; }       // a comment or a blank line

    const gs = words.filter((w) => w[0] === 'G').map((w) => String(Number(w[1])));
    const ms = words.filter((w) => w[0] === 'M').map((w) => String(Number(w[1])));
    const val = (l) => { const w = words.find((x) => x[0] === l); return w ? Number(w[1]) : undefined; };
    const has = (l) => words.some((x) => x[0] === l);

    gs.forEach((g) => { if (!SUPPORTED_G.has(g) && !CYCLES.has(g) && g !== '98' && g !== '99' && g !== '43' && !bad.has('G' + g)) bad.set('G' + g, i + 1); });
    ms.forEach((m) => { if (!SUPPORTED_M.has(m) && m !== '6' && !bad.has('M' + m)) bad.set('M' + m, i + 1); });
    words.forEach(([l]) => { if ('ABCUVW'.indexOf(l) >= 0 && !bad.has(l)) bad.set(l, i + 1); });

    if (gs.indexOf('91') >= 0) incremental = true;
    if (gs.indexOf('90') >= 0) incremental = false;
    if (gs.indexOf('98') >= 0) retract = 98;
    if (gs.indexOf('99') >= 0) retract = 99;
    if (has('F')) feed = val('F');

    // tool change: GRBL stops at M0 so the tool can be swapped and touched off by hand
    if (ms.indexOf('6') >= 0) {
      const t = val('T');
      out.push('M5');
      out.push('(Change to tool' + (t !== undefined ? ' ' + t : '') + ', set Z zero for it, then cycle start)');
      out.push('M0');
      toolChange = true;
      return;
    }
    // tool length offset: no tool table on GRBL
    if (gs.indexOf('43') >= 0) {
      lengthOffset = true;
      const rest = words.filter(([l, v]) => !(l === 'G' && String(Number(v)) === '43') && l !== 'H');
      out.push(rest.length ? rest.map(([l, v]) => l + v).join(' ') : '(' + code.trim() + ' left out: GRBL has no tool table)');
      return;
    }

    const cycleCode = gs.find((g) => CYCLES.has(g));
    if (cycleCode) {
      motion = cycleCode;
      ['Z', 'R', 'Q', 'P'].forEach((l) => { if (has(l)) cyc[l] = val(l); });
    } else if (gs.indexOf('80') >= 0) {
      motion = null;
      cyc = {};
    } else {
      const mv = gs.find((g) => g === '0' || g === '1' || g === '2' || g === '3');
      if (mv) motion = mv;
    }

    if (motion && CYCLES.has(motion) && (cycleCode || has('X') || has('Y'))) {
      const x = has('X') ? val('X') : pos.X, y = has('Y') ? val('Y') : pos.Y;
      hole(motion, x, y);
      return;
    }
    // G98 / G99 on their own mean nothing to GRBL
    const rest = words.filter(([l, v]) => !(l === 'G' && (String(Number(v)) === '98' || String(Number(v)) === '99')));
    if (!rest.length) { out.push('(' + code.trim() + ')'); return; }
    out.push(rest.length === words.length ? text : rest.map(([l, v]) => l + v).join(' '));
    words.forEach(([l, v]) => {
      if (!AXES.has(l)) return;
      const n = Number(v);
      pos[l] = incremental && pos[l] !== undefined ? pos[l] + n : n;
    });
  });

  bad.forEach((line, c) => {
    if ('ABCUVW'.indexOf(c) >= 0) {
      errors.push('GRBL drives X, Y and Z only, and this program moves the ' + c + ' axis (line ' + line + '). Switch the G-code to LinuxCNC.');
      return;
    }
    const why = WHY[c];
    errors.push('GRBL cannot run ' + c + (why ? ' (' + why[0] + ')' : '') + ', used on line ' + line + '. ' +
      (why && why[1] ? why[1] : 'Switch the G-code to LinuxCNC to use it.'));
  });
  if (expanded) warnings.push('GRBL has no canned drilling cycles, so each hole is written out as plain G0 / G1 moves (the same moves LinuxCNC makes).');
  if (toolChange) warnings.push('GRBL has no tool changer: the program stops (M0) at the tool change; fit the tool and set Z zero for it, then cycle start.');
  if (lengthOffset) warnings.push('Tool length offsets (G43) are left out, since GRBL has no tool table: set Z zero with the tool in the spindle.');

  return { gcode: out.join('\n') + '\n', lineMap, errors, warnings };
}
