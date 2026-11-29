import { useLayoutEffect, useRef } from 'react';
import { useController } from '../controller.js';
import {
  useMachine, toolbarUi, sendProgram, runProgram, pauseOrResume, stopMachine, setFollow,
  grblConnect, grblDisconnect, grblUnlock, grblHome
} from '../linuxcnc/index.js';
import { PlayIcon, PauseIcon, StopIcon, SendIcon, HomeIcon, UnlockIcon, PlugIcon, UnplugIcon } from '../buttonIcons.jsx';
import './MachineHeader.css';

/**
 * The machine header for GRBL: what the AXIS Tools tab's toolbar is for LinuxCNC, drawn at the top
 * of the page. Connect picks the USB serial port; then the machine state and position, Send and
 * Cycle start for the page's G-code, Pause / Resume, Stop, Unlock and Home, and "Show machine" on
 * pages that draw it. Shown on every page while the G-code is for GRBL (shared/mount.jsx).
 *
 * Its height goes into --machine-bar on <html>, so the full-height page layouts leave room for it.
 */
export default function MachineHeader() {
  const c = useController();
  const m = useMachine();
  const box = useRef(null);
  const shown = c.id === 'grbl' && m.target === 'grbl';

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!shown || !box.current) { root.style.removeProperty('--machine-bar'); return undefined; }
    const set = () => root.style.setProperty('--machine-bar', box.current.offsetHeight + 'px');
    set();
    const ro = new ResizeObserver(set);
    ro.observe(box.current);
    return () => { ro.disconnect(); root.style.removeProperty('--machine-bar'); };
  }, [shown]);

  if (!shown) return null;
  const link = m.link, ui = toolbarUi(m), st = m.status;
  const alarm = st && st.grbl === 'Alarm';
  const p = m.program;

  return (
    <header className="machine-header" ref={box} aria-label="GRBL machine">
      <span className="mh-name">GRBL</span>
      {!link.supported ? (
        <span className="mh-info">Connecting to a machine needs Chrome or Edge (Web Serial), opened from localhost or https. The G-code can still be downloaded.</span>
      ) : !link.connected ? (
        <>
          <button type="button" className="mh-btn primary" disabled={link.connecting} onClick={grblConnect}>
            <PlugIcon />{link.connecting ? 'Connecting…' : 'Connect'}
          </button>
          <span className="mh-info" title={link.error || m.info || ''}>
            {link.error || (m.info && m.info !== 'Disconnected.' ? m.info : 'Connect to the GRBL board over USB to send and run this G-code.')}
          </span>
        </>
      ) : (
        <>
          <span className={'mh-state ' + ui.stateClass}>{ui.state || '…'}</span>
          <span className="mh-dro" aria-label="Position">
            {ui.dro.map(([k, v]) => <span key={k}><b>{k}</b>{v}</span>)}
          </span>
          {p && <button type="button" className="mh-btn" disabled={!ui.canSend} onClick={sendProgram}><SendIcon />Send to GRBL</button>}
          {p && <button type="button" className="mh-btn primary" disabled={!ui.canRun} title={ui.runTitle || undefined} onClick={runProgram}><PlayIcon />Cycle start</button>}
          <button type="button" className="mh-btn" disabled={!ui.canPause} onClick={pauseOrResume}>{ui.paused ? <><PlayIcon />Resume</> : <><PauseIcon />Pause</>}</button>
          <button type="button" className="mh-btn danger" onClick={stopMachine}><StopIcon />Stop</button>
          {alarm && <button type="button" className="mh-btn" onClick={grblUnlock} title="$X: clears the alarm without homing"><UnlockIcon />Unlock</button>}
          <button type="button" className="mh-btn" disabled={!st || (st.interp !== 'idle')} onClick={grblHome} title="$H: home the machine (homing must be set up in GRBL)"><HomeIcon />Home</button>
          {p && p.follow && (
            <label className="mh-follow"><input type="checkbox" checked={ui.follow} onChange={(e) => setFollow(e.target.checked)} /> Show machine</label>
          )}
          <span className="mh-info" title={ui.info || ''}>{ui.info}</span>
          <button type="button" className="mh-btn quiet" onClick={grblDisconnect} title="Close the serial port"><UnplugIcon />Disconnect</button>
        </>
      )}
    </header>
  );
}
