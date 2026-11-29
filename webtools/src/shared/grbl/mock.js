/*
 * Development-only stand-in for a GRBL board on a serial port, so the GRBL machine header can be
 * tried with no hardware: open any page with ?mock-grbl under `npm run dev`
 * (for example http://localhost:5173/drill/?mock-grbl), then Connect.
 *
 * It replaces navigator.serial with one fake port that answers like GRBL 1.1: the start-up banner
 * and an alarm until unlocked ($X) or homed ($H), '?' status reports (MPos with a work offset),
 * 'ok' per line with a 15-line planner and a 128-byte receive buffer, feed hold (!), resume (~) and
 * soft reset (Ctrl-X; an alarm if the machine was moving). Moves take 40 ms each.
 * shared/mount.jsx only calls it when import.meta.env.DEV, so it is never in the build.
 */
export function installMock() {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const WCO = [-100, -50, -60];
  let out = null, rx = '', planner = [], state = 'Alarm', work = [0, 0, 0], feed = 0, spindle = 0, timer = null, open = false;

  const say = (t) => { if (out && open) out.enqueue(enc.encode(t + '\r\n')); };
  const report = () => {
    const m = work.map((v, i) => (v + WCO[i]).toFixed(3)).join(',');
    say('<' + state + '|MPos:' + m + '|FS:' + feed + ',' + spindle + '|WCO:' + WCO.map((v) => v.toFixed(3)).join(',') + '>');
  };

  function execute(line) {
    const w = {};
    line.replace(/([A-Z])(-?\d*\.?\d+)/g, (_, k, v) => { w[k] = Number(v); return ''; });
    ['X', 'Y', 'Z'].forEach((k, i) => { if (w[k] !== undefined) work[i] = w[k]; });
    if (w.F !== undefined) feed = w.F;
    if (w.S !== undefined) spindle = w.S;
    if (/M5/.test(line)) spindle = 0;
  }
  function tick() {
    if (state.startsWith('Hold')) { state = 'Hold:0'; return; }
    if (!planner.length) { if (state === 'Run') state = 'Idle'; return; }
    state = 'Run';
    execute(planner.shift());
    take();
  }
  // Lines leave the receive buffer for the planner while it has room; each one gets its 'ok'.
  function take() {
    let i;
    while (planner.length < 15 && (i = rx.indexOf('\n')) >= 0) {
      const line = rx.slice(0, i).trim();
      rx = rx.slice(i + 1);
      if (!line) continue;
      if (line === '$X') { state = 'Idle'; say('[MSG:Caution: Unlocked]'); say('ok'); continue; }
      if (line === '$H') { state = 'Home'; setTimeout(() => { work = [0, 0, 0].map((v, k) => -WCO[k]); state = 'Idle'; say('ok'); }, 800); continue; }
      if (state === 'Alarm') { say('error:9'); continue; }
      planner.push(line);                 // spindle, coolant and dwell lines run in order too
      say('ok');
    }
  }
  function reset() {
    const moving = state === 'Run';
    planner = []; rx = ''; feed = 0; spindle = 0;
    say("Grbl 1.1h ['$' for help]");
    if (moving) { state = 'Alarm'; say('ALARM:3'); } else state = state === 'Alarm' ? 'Alarm' : 'Idle';
    if (state === 'Alarm') say("[MSG:'$H'|'$X' to unlock]");
  }
  function receive(text) {
    for (const ch of text) {
      if (ch === '?') report();
      else if (ch === '!') { if (state === 'Run') state = 'Hold:1'; }
      else if (ch === '~') { if (state.startsWith('Hold')) state = planner.length ? 'Run' : 'Idle'; }
      else if (ch === '\x18') reset();
      else rx += ch;
    }
    take();
  }

  const port = {
    readable: new ReadableStream({ start(c) { out = c; } }),
    writable: new WritableStream({ write(chunk) { receive(dec.decode(chunk)); } }),
    async open() {
      open = true;
      timer = setInterval(tick, 40);
      setTimeout(() => { say("Grbl 1.1h ['$' for help]"); say("[MSG:'$H'|'$X' to unlock]"); }, 100);
    },
    async close() { open = false; clearInterval(timer); },
    getInfo() { return { usbVendorId: 0x2341, usbProductId: 0x0043 }; }
  };
  Object.defineProperty(navigator, 'serial', {
    configurable: true,
    value: { requestPort: async () => port, getPorts: async () => [port], addEventListener() {}, removeEventListener() {} }
  });
}
