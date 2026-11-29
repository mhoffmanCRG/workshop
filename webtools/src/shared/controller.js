/*
 * Which control the G-code is written for: LinuxCNC or GRBL.
 *
 * In the AXIS Tools tab (web_tab.py sets window.linuxcncMachine, and provides the LinuxCNC bridge
 * when LinuxCNC is up) it is always LinuxCNC. In a normal browser no LinuxCNC is detected, so the
 * default is GRBL; the user can switch, remembered in this browser, and ?controller=linuxcnc|grbl
 * in the URL picks one too.
 *
 * The generators all write LinuxCNC G-code; for GRBL the pages pass their result through
 * shared/gcode/dialect.js, which rewrites it (shared/gcode/grbl.js).
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { loadItem, storeItem } from './storage.js';
import { bridgeAvailable } from './linuxcnc/bridge.js';

export const CONTROLLERS = {
  linuxcnc: { label: 'LinuxCNC' },
  // stock GRBL 1.1: a 3-axis mill, or a lathe on X and Z (lathe modes are converted); no 4th axis,
  // no spindle-synchronised motion
  grbl: { label: 'GRBL', axes: 'XYZ' }
};
const STORE_KEY = 'gcode-controller';
const DEFAULT = 'grbl';

function detected() {
  return typeof window !== 'undefined' && (!!window.linuxcncMachine || bridgeAvailable());
}

function chosen() {
  let pick = null;
  try { pick = new URLSearchParams(window.location.search).get('controller'); } catch (e) { /* no URL */ }
  if (CONTROLLERS[pick]) storeItem(STORE_KEY, pick);
  else pick = loadItem(STORE_KEY, DEFAULT);
  return { id: CONTROLLERS[pick] ? pick : DEFAULT, from: 'chosen' };
}

// Worked out on first use, not at load, so the dev-server stand-ins (?mock-linuxcnc) are in place first.
let current = null;
const listeners = new Set();

/** { id: 'linuxcnc' | 'grbl', from: 'linuxcnc' (detected, fixed) | 'chosen' } */
export function getController() {
  if (!current) current = detected() ? { id: 'linuxcnc', from: 'linuxcnc' } : chosen();
  return current;
}

/** Switch in a normal browser. Ignored when LinuxCNC is detected. */
export function chooseController(id) {
  const now = getController();
  if (now.from === 'linuxcnc' || !CONTROLLERS[id] || id === now.id) return;
  storeItem(STORE_KEY, id);
  current = { id, from: 'chosen' };
  listeners.forEach((fn) => fn());
}

export function useController() {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, getController);
}

/** Call fn (the page's regenerate) when the user switches control; not on the first render. */
export function useOnControllerChange(fn) {
  const c = useController();
  const latest = useRef(fn);
  latest.current = fn;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    latest.current();
  }, [c.id]);
}

/**
 * Why a tool cannot make G-code for the chosen control, or '' if it can.
 * tool: an entry of src/tools.js (machines: kinds it is for; needs: extra axis letters).
 */
export function controllerProblem(tool, c = getController()) {
  const ctl = CONTROLLERS[c.id];
  if (!tool || !ctl) return '';
  if (tool.controllers && tool.controllers.indexOf(c.id) < 0) {
    return tool.title + ' needs ' + tool.controllers.map((k) => CONTROLLERS[k].label).join(' or ') + ': ' + (tool.controllerWhy || ctl.label + ' cannot run its G-code') + '.';
  }
  const missing = ctl.axes ? (tool.needs || '').split('').filter((a) => ctl.axes.indexOf(a) < 0) : [];
  if (missing.length) return tool.title + ' needs the ' + missing.join(', ') + ' axis, and ' + ctl.label + ' drives ' + ctl.axes.split('').join(', ').replace(/, (\w)$/, ' and $1') + ' only.';
  return '';
}
