/*
 * Puts a generator's result into the chosen control's dialect (shared/controller.js). The generators
 * write LinuxCNC G-code; for GRBL it is rewritten (grbl.js) and the preview's moves are pointed at the
 * new line numbers, so playback still marks the right line. Every page calls this on each result.
 */
import { getController } from '../controller.js';
import { toGrbl } from './grbl.js';

export function forController(r, c = getController()) {
  if (!r || c.id !== 'grbl' || !r.gcode || (r.errors && r.errors.length)) return r;
  const g = toGrbl(r.gcode);
  const errors = (r.errors || []).concat(g.errors);
  const warnings = (r.warnings || []).concat(g.warnings);
  const last = g.gcode.split('\n').length - 2;
  const at = (line) => (line >= 0 && line < g.lineMap.length ? g.lineMap[line] : Math.max(0, last));
  const program = r.program && r.program.moves
    ? { ...r.program, moves: r.program.moves.map((m) => (m.line >= 0 ? { ...m, line: at(m.line) } : m)) }
    : r.program;
  return {
    ...r,
    errors,
    warnings,
    gcode: errors.length ? '' : g.gcode,
    program,
    stats: r.stats ? { ...r.stats, lines: last + 1 } : r.stats
  };
}
