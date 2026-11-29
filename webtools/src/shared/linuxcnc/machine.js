/*
 * Layer 2 of the machine link: one machine controller shared by every page of the suite.
 * Plain JavaScript (the React hooks in react.js are a thin wrapper), started by shared/mount.jsx.
 *
 * It keeps the machine status and drives the machine header on every page: state, DRO, Pause/Resume
 * and Stop are always there. A tool that makes G-code registers it with setProgram() (or the
 * useMachineProgram hook) and the header gains Send and Cycle start for it. Pages that draw the
 * machine's position do so whenever it is connected.
 *
 * Two machines, one set of commands:
 *   LinuxCNC  inside the AXIS Tools tab, through bridge.js; the header is the tab's GTK toolbar
 *   GRBL      in a normal browser, over USB serial (shared/grbl/serial.js) once the user connects;
 *             the header is drawn in the page (shared/grbl/MachineHeader.jsx)
 */
import { connect, request, showToolbar } from './bridge.js';
import * as grbl from '../grbl/serial.js';
import { getPageMessages, subscribePageMessages, openPageMessages } from '../pageMessages.js';

export const SEND_HINT = 'Send loads this G-code into AXIS.';
const GRBL_HINT = 'Send hands this G-code to GRBL; Cycle start streams it to the machine.';

// ------------------------------------------------------------------ status helpers

export function isRunning(st) {
  return !!st && !st.error && st.interp !== 'idle';
}

/** [text, class] for the machine state; class is ok, warn or bad. */
export function stateLabel(st) {
  if (st.label && !st.error) return [st.label, st.labelClass || ''];   // GRBL names its own states
  if (st.error) return ['No status: ' + st.error, 'bad'];
  if (st.task === 'estop') return ['E-stop', 'bad'];
  if (st.task !== 'on') return ['Machine off', 'warn'];
  if (st.paused) return ['Paused', 'warn'];
  if (isRunning(st)) return ['Running', 'ok'];
  if (!st.homed) return ['Not homed', 'warn'];
  return ['Ready', 'ok'];
}

/** Position readout as [[letter, text], ...]: work coordinates, then feed (mm/min) and spindle (rpm). */
export function droEntries(st) {
  if (!st || st.error) return [];
  const pos = st.pos || {};
  return Object.keys(pos).map((k) => [k, pos[k].toFixed(3) + ('ABC'.indexOf(k) >= 0 ? '°' : '')])
    .concat([['F', (st.vel || 0).toFixed(0)], ['S', Math.abs(st.spindle || 0).toFixed(0)]]);
}

/** Is the machine (AXIS, or the GRBL link) holding exactly the G-code the page has registered? */
export function programLoaded(s) {
  return !!(s.status && s.sent && s.program && s.program.gcode && s.sent.gcode === s.program.gcode && s.status.file === s.sent.path);
}

// ------------------------------------------------------------------ store

let state = {
  target: null,       // 'linuxcnc' (AXIS Tools tab) or 'grbl' (normal browser), set by startMachine()
  available: false,   // status is coming in: LinuxCNC up, or GRBL connected
  link: { connected: false, connecting: false, supported: false, error: '' },   // the GRBL serial link
  status: null,       // last status from web_tab.py or GRBL
  program: null,      // {gcode, fileName, hint} registered by the page's tool
  sent: null,         // {path, gcode} last sent to AXIS
  sending: false,
  info: null,         // last message for the toolbar; null shows the program's hint
  blocked: ''         // why this page's G-code must not be sent to this machine ('' = it may)
};
const listeners = new Set();

function set(patch) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
  publish();
}

export function getMachine() { return state; }

/** Call fn(state) on every change; returns the unsubscribe function. */
export function subscribeMachine(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function startMachine() {
  if (state.target) return;
  if (connect({ status: onStatus, toolbar: onToolbar })) { set({ available: true, target: 'linuxcnc' }); return; }
  // no LinuxCNC: the GRBL link, which the user connects from the machine header
  grbl.init({ status: onStatus, link: onLink, message: (text) => set({ info: text }) });
  set({ target: 'grbl', link: { ...state.link, supported: grbl.serialSupported() } });
}

function onLink(l) {
  set({ link: { ...state.link, ...l }, available: !!l.connected, ...(l.connected ? {} : { status: null, sent: null }) });
}

// Commands go to whichever machine this is.
function ask(cmd, args) {
  return state.target === 'grbl' ? grbl.request(cmd, args) : request(cmd, args);
}

export function targetLabel(s = state) { return s.target === 'grbl' ? 'GRBL' : 'LinuxCNC'; }

function onStatus(st) {
  const patch = { status: st };
  if (!st.error && isRunning(state.status) && !isRunning(st) && programLoaded({ ...state, status: st })) {
    patch.info = 'Program finished or stopped.';
  }
  set(patch);
}

// ------------------------------------------------------------------ program and actions

/** Register the page's G-code (null when the page has none). */
export function setProgram(program) {
  const p = state.program;
  if (p === program || (p && program && p.gcode === program.gcode && p.fileName === program.fileName &&
    p.hint === program.hint)) return;
  set({ program });
}

/** Stop the page's G-code going to this machine (a mill tool on a lathe); '' allows it again. */
export function setBlocked(reason) {
  if ((reason || '') !== state.blocked) set({ blocked: reason || '' });
}

export function sendProgram() {
  const p = state.program;
  if (!p || !p.gcode || state.sending || state.blocked) return;
  const gcode = p.gcode, name = p.fileName || 'program.ngc';
  set({ info: 'Sending ' + name + '…', sending: true });
  ask('load', { name, gcode })
    .then((r) => (!r.ok && r.extra.exists && window.confirm(r.message + '\n\nReplace it?'))
      ? ask('load', { name, gcode, overwrite: true }) : r)
    .then((r) => {
      // saved but not opened still counts as sent; a file left as it was (replace declined) does not
      const saved = r.ok || (r.extra.path && !r.extra.exists);
      set({ sending: false, info: r.message, ...(saved ? { sent: { path: r.extra.path, gcode } } : {}) });
    });
}

export function runProgram() {
  if (!programLoaded(state) || state.blocked) return;
  const path = state.sent.path;
  if (!window.confirm('Start ' + path + ' on the machine now?\n\nCheck the stock, work offset and tool before starting.')) return;
  ask('run', { path }).then((r) => set({ info: r.message }));
}

export function pauseOrResume() {
  ask(state.status && state.status.paused ? 'resume' : 'pause').then((r) => set({ info: r.message }));
}

export function stopMachine() {
  ask('stop').then((r) => set({ info: r.message }));
}

// ------------------------------------------------------------------ GRBL only

export function grblConnect() {
  grbl.open().then(() => set({ info: 'Connected to GRBL.' }), (e) => { if (e && e.name !== 'NotFoundError') set({ info: 'Could not connect: ' + e.message }); });
}
export function grblDisconnect() { grbl.close(); set({ info: 'Disconnected.' }); }
export function grblUnlock() { grbl.request('unlock').then((r) => set({ info: r.message })); }
export function grblHome() { set({ info: 'Homing…' }); grbl.request('home').then((r) => set({ info: r.message })); }

// messages: the toolbar's warnings indicator opens or closes the list in the page
const ACTIONS = { send: sendProgram, run: runProgram, pause: pauseOrResume, stop: stopMachine, messages: () => openPageMessages() };
function onToolbar(action, arg) {
  const fn = ACTIONS[action];
  if (fn) fn(arg);
}

// ------------------------------------------------------------------ toolbar

/** What the machine header shows and allows (the AXIS toolbar, or the GRBL header in the page). */
export function toolbarUi(s) {
  const st = s.status, p = s.program, busy = isRunning(st), ours = programLoaded(s);
  const [stateText, stateClass] = st ? stateLabel(st) : ['', ''];
  return {
    // the toolbar's controls: all of them on every page, greyed out while they cannot be used
    controls: ['send', 'run', 'pause', 'stop', 'messages'],
    state: stateText,
    stateClass,
    dro: droEntries(st),
    canSend: !!(p && p.gcode && st && !st.error && !busy && !s.sending && !s.blocked),
    canRun: !!(st && !busy && st.task === 'on' && st.homed && ours && !s.blocked),
    runTitle: !st ? '' : s.blocked ? s.blocked : st.task !== 'on' ? 'Machine is not on' :
      !st.homed ? (s.target === 'grbl' ? 'Unlock or home GRBL first' : 'Home the machine first') :
      !ours ? 'Send this G-code to ' + targetLabel(s) + ' first' : '',
    canPause: busy,
    // the page's warnings and errors, for the toolbar's indicator
    messages: { errors: getPageMessages().errors.length, warnings: getPageMessages().warnings.length },
    paused: !!(st && st.paused),
    info: p && s.blocked ? s.blocked : s.info !== null ? s.info : p ? (s.target === 'grbl' ? GRBL_HINT : p.hint || SEND_HINT) : ''
  };
}

// the toolbar's warnings indicator follows the page's messages
subscribePageMessages(() => publish());

function publish() {
  if (state.available && state.target === 'linuxcnc') showToolbar(toolbarUi(state));
}
