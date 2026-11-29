/*
 * The GRBL link: GRBL 1.1 over USB serial from the browser (Web Serial, Chrome / Edge). The GRBL
 * counterpart of shared/linuxcnc/bridge.js: shared/linuxcnc/machine.js drives it with the same
 * commands ('status', 'load', 'run', 'pause', 'resume', 'stop', plus 'unlock' and 'home'), and it
 * reports status in the same shape as web_tab.py, so the machine header, Send / Cycle start and the
 * pages that draw the machine's position work as they do with LinuxCNC.
 *
 *   load    keeps the program in the page (GRBL has no file store); run streams it
 *   stream  character counting: lines go out while they fit GRBL's 128-byte receive buffer, and
 *           each 'ok' / 'error:n' frees the room of the oldest line
 *   pause   feed hold (!); resume: cycle start (~)
 *   stop    feed hold, wait until the machine has stopped, then soft reset (Ctrl-X), so GRBL
 *           keeps its position instead of raising an alarm
 *   status  asks with '?' five times a second; the work position is MPos - WCO
 *
 * The line it reports is the last one GRBL has taken in; GRBL plans up to 15 lines ahead of the
 * one it is cutting, so the marker can run a little ahead of the cutter.
 */
const RX_BUFFER = 127;            // GRBL's serial receive buffer (128) minus one
const POLL_MS = 200;
const AXES = 'XYZABC';
const enc = new TextEncoder();

let port = null, writer = null, reader = null;
let onStatus = () => {}, onLink = () => {}, onMessage = () => {};
let poll = null, lastJson = '';
let g = { state: 'Unknown', mpos: null, wpos: null, wco: null, feed: 0, speed: 0 };
let program = null;               // { path, gcode }
let stream = null;                // { path, lines, next, acked, sentAll, error }
let inFlight = [];                // [{ len, idx (stream line) | resolve (command) }]

export function serialSupported() {
  return typeof navigator !== 'undefined' && 'serial' in navigator && typeof window !== 'undefined' && window.isSecureContext;
}

/** status(st): machine status; link({connected, connecting, error}); message(text): GRBL's own messages. */
export function init(cb) {
  onStatus = cb.status || onStatus;
  onLink = cb.link || onLink;
  onMessage = cb.message || onMessage;
}

export function isConnected() { return !!port; }

// ------------------------------------------------------------------ port

export async function open() {
  if (port) return;
  if (!serialSupported()) throw new Error('This browser cannot reach serial ports. Use Chrome or Edge, from localhost or https.');
  onLink({ connected: false, connecting: true });
  let p;
  try {
    p = await navigator.serial.requestPort();        // the browser's port chooser (needs a click)
    await p.open({ baudRate: 115200 });
  } catch (e) {
    onLink({ connected: false, connecting: false, error: e.name === 'NotFoundError' ? '' : e.message });
    throw e;
  }
  port = p;
  writer = port.writable.getWriter();
  inFlight = []; stream = null; lastJson = '';
  g = { state: 'Unknown', mpos: null, wpos: null, wco: null, feed: 0, speed: 0 };
  readLoop(port);
  poll = setInterval(() => raw('?'), POLL_MS);
  onLink({ connected: true, connecting: false });
  raw('?');
}

export async function close(reason) {
  const p = port;
  if (!p) return;
  port = null;
  clearInterval(poll);
  stream = null; inFlight = [];
  try { if (reader) await reader.cancel(); } catch (e) { /* already gone */ }
  try { writer.releaseLock(); } catch (e) { /* already gone */ }
  try { await p.close(); } catch (e) { /* already closed */ }
  writer = null; reader = null;
  onLink({ connected: false, connecting: false, error: reason || '' });
  emit();
}

if (typeof navigator !== 'undefined' && navigator.serial && navigator.serial.addEventListener) {
  navigator.serial.addEventListener('disconnect', (e) => { if (port && e.target === port) close('The USB cable was unplugged.'); });
}

function raw(text) {
  if (!writer) return Promise.resolve();
  return writer.write(enc.encode(text)).catch((e) => close('Writing to GRBL failed: ' + e.message));
}

async function readLoop(p) {
  const dec = new TextDecoder();
  let buf = '';
  reader = p.readable.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split(/\r?\n/);
      buf = parts.pop();
      parts.forEach((l) => { const t = l.trim(); if (t) handle(t); });
    }
  } catch (e) {
    if (port === p) close('Lost the connection to GRBL: ' + e.message);
  } finally {
    try { reader.releaseLock(); } catch (e) { /* closed */ }
  }
}

// ------------------------------------------------------------------ what GRBL says

function handle(line) {
  if (line[0] === '<') { parseStatus(line); return; }
  if (line === 'ok') { ack(null); return; }
  let m = line.match(/^error:(\d+)/);
  if (m) { ack(Number(m[1])); return; }
  m = line.match(/^ALARM:(\d+)/);
  if (m) {
    abortStream('GRBL alarm ' + m[1] + (ALARMS[m[1]] ? ': ' + ALARMS[m[1]] : '') + '. Unlock or home it before going on.');
    return;
  }
  if (/^Grbl /.test(line)) {           // GRBL started or was reset: everything in flight is gone
    inFlight.forEach((x) => x.resolve && x.resolve({ ok: false, message: 'GRBL was reset.', extra: {} }));
    inFlight = [];
    if (stream) abortStream('GRBL was reset, so the program stopped.');
    onMessage(line);
    return;
  }
  m = line.match(/^\[MSG:(.*)\]$/);
  if (m) onMessage(m[1]);
}

function parseStatus(line) {
  const parts = line.slice(1, -1).split('|');
  g.state = parts[0];
  parts.slice(1).forEach((f) => {
    const i = f.indexOf(':'), k = f.slice(0, i), v = f.slice(i + 1).split(',').map(Number);
    if (k === 'MPos') { g.mpos = v; g.wpos = null; }
    else if (k === 'WPos') { g.wpos = v; g.mpos = null; }
    else if (k === 'WCO') g.wco = v;
    else if (k === 'FS') { g.feed = v[0]; g.speed = v[1]; }
    else if (k === 'F') g.feed = v[0];
  });
  // the program has gone out and GRBL has finished it
  if (stream && stream.sentAll && !inFlight.length && g.state === 'Idle') stream = null;
  emit();
}

function ack(err) {
  const x = inFlight.shift();
  if (!x) return;
  if (x.resolve) {
    x.resolve(err === null ? { ok: true, message: '', extra: {} } : { ok: false, message: 'GRBL error ' + err + (ERRORS[err] ? ': ' + ERRORS[err] : '') + '.', extra: {} });
    return;
  }
  if (!stream) return;
  stream.acked = x.idx + 1;
  if (err !== null) {
    abortStream('GRBL error ' + err + (ERRORS[err] ? ' (' + ERRORS[err] + ')' : '') + ' on line ' + (x.idx + 1) + ': ' + stream.lines[x.idx].trim() + '. The program stopped.');
    return;
  }
  pump();
  emit();
}

function abortStream(message) {
  if (stream) stream = null;
  onMessage(message);
  emit();
}

// ------------------------------------------------------------------ streaming

// What GRBL needs of a line: no comments, no spaces, capitals.
function clean(line) {
  return line.replace(/\([^)]*\)/g, '').replace(/;.*$/, '').replace(/\s+/g, '').toUpperCase().replace(/^%$/, '');
}

function pump() {
  if (!stream || !writer) return;
  let used = inFlight.reduce((a, x) => a + x.len, 0);
  while (stream.next < stream.lines.length) {
    const text = clean(stream.lines[stream.next]);
    if (!text) { stream.next++; continue; }
    const len = text.length + 1;
    if (used + len > RX_BUFFER && inFlight.length) break;
    inFlight.push({ len, idx: stream.next });
    used += len;
    stream.next++;
    raw(text + '\n');
  }
  if (stream.next >= stream.lines.length) stream.sentAll = true;
}

function command(text) {
  if (!writer) return Promise.resolve({ ok: false, message: 'Connect to GRBL first.', extra: {} });
  return new Promise((resolve) => {
    inFlight.push({ len: text.length + 1, resolve });
    raw(text + '\n');
  });
}

// ------------------------------------------------------------------ status for the machine controller

function base() { return g.state.split(':')[0]; }

const LABELS = {
  Idle: ['Ready', 'ok'], Run: ['Running', 'ok'], Hold: ['Paused', 'warn'], Jog: ['Jogging', 'ok'],
  Alarm: ['Alarm: unlock or home', 'bad'], Door: ['Door open', 'warn'], Check: ['Check mode', 'warn'],
  Home: ['Homing', 'warn'], Sleep: ['Asleep', 'warn'], Unknown: ['Waiting for GRBL…', '']
};

function workPos() {
  const v = g.wpos || (g.mpos && g.mpos.map((x, i) => x - ((g.wco && g.wco[i]) || 0)));
  if (!v) return {};
  const pos = {};
  v.forEach((x, i) => { if (AXES[i]) pos[AXES[i]] = Math.round(x * 1e4) / 1e4; });
  return pos;
}

function status() {
  if (!port) return { error: 'not connected', controller: 'grbl' };
  const b = base(), busy = !!stream || b === 'Run' || b === 'Hold' || b === 'Door';
  const [label, labelClass] = LABELS[b] || [g.state, 'warn'];
  return {
    controller: 'grbl', grbl: g.state, label, labelClass,
    task: 'on', interp: busy ? (b === 'Hold' ? 'paused' : 'reading') : 'idle', mode: busy ? 'auto' : 'manual',
    paused: b === 'Hold' || b === 'Door', homed: b !== 'Alarm',
    file: program ? program.path : '', line: stream ? stream.acked : 0,
    pos: workPos(), vel: g.feed || 0, spindle: g.speed || 0
  };
}

function emit() {
  const st = status(), json = JSON.stringify(st);
  if (json === lastJson) return;
  lastJson = json;
  onStatus(st);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The machine controller's commands; resolves with { ok, message, extra }. */
export async function request(cmd, args) {
  const a = args || {}, b = base();
  const reply = (ok, message, extra) => ({ ok, message, extra: extra || {} });
  switch (cmd) {
    case 'status': lastJson = ''; emit(); return reply(true, '');
    case 'load': {
      if (stream) return reply(false, 'GRBL is running a program. Stop it before sending a new one.');
      program = { path: 'GRBL: ' + (a.name || 'program.nc'), gcode: String(a.gcode || '') };
      emit();
      return reply(true, (a.name || 'The program') + ' is ready for GRBL. Cycle start streams it.', { path: program.path });
    }
    case 'run': {
      if (!port) return reply(false, 'Connect to GRBL first.');
      if (b === 'Alarm') return reply(false, 'GRBL is in alarm: unlock or home it first.');
      if (stream || b === 'Run' || b === 'Hold') return reply(false, 'GRBL is already running a program.');
      if (!program || a.path !== program.path) return reply(false, 'Send the program again.');
      stream = { path: program.path, lines: program.gcode.split('\n'), next: 0, acked: 0, sentAll: false };
      pump();
      emit();
      return reply(true, 'Program started.');
    }
    case 'pause': await raw('!'); return reply(true, 'Paused (feed hold).');
    case 'resume': await raw('~'); return reply(true, 'Resumed.');
    case 'stop': {
      if (!port) return reply(false, 'Not connected.');
      const moving = b === 'Run' || b === 'Jog' || !!stream;
      stream = null;
      if (moving) {
        await raw('!');                                // stop on the path first, so the reset keeps the position
        for (let i = 0; i < 30 && base() !== 'Hold' && base() !== 'Idle'; i++) await wait(100);
        for (let i = 0; i < 30 && g.state !== 'Hold:0' && base() === 'Hold'; i++) await wait(100);
      }
      await raw('\x18');
      inFlight = [];
      emit();
      return reply(true, moving ? 'Stopped: feed hold, then reset. Check the spindle has stopped.' : 'GRBL reset.');
    }
    case 'unlock': { const r = await command('$X'); return r.ok ? reply(true, 'Unlocked. Check the position before moving: homing ($H) is safer.') : r; }
    case 'home': { const r = await command('$H'); return r.ok ? reply(true, 'Homed.') : r; }
    default: return reply(false, 'Unknown command.');
  }
}

// GRBL 1.1's codes, shortened.
const ERRORS = {
  1: 'line has no letter', 2: 'bad number', 3: '$ command not recognised', 5: 'homing is not enabled', 8: 'needs Idle', 9: 'locked by an alarm',
  15: 'travel limit', 20: 'unsupported command', 22: 'feed rate not set', 24: 'two commands need the axis words', 33: 'arc does not fit',
  36: 'unused words in the line', 37: 'tool length offset axis'
};
const ALARMS = {
  1: 'hard limit', 2: 'soft limit', 3: 'reset while moving: position lost', 4: 'probe already triggered', 5: 'probe did not touch',
  6: 'homing reset', 7: 'door opened while homing', 8: 'homing could not clear the switch', 9: 'homing switch not found'
};
