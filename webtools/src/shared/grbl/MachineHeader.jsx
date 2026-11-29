import { useLayoutEffect, useRef } from 'react';
import { useController } from '../controller.js';
import {
  useMachine, toolbarUi, sendProgram, runProgram, pauseOrResume, stopMachine,
  grblConnect, grblDisconnect, grblUnlock, grblHome
} from '../linuxcnc/index.js';
import { PlayIcon, PauseIcon, StopIcon, SendIcon, HomeIcon, HomingIcon, UnlockIcon, PlugIcon, UnplugIcon } from '../buttonIcons.jsx';
import { MessagesIndicator } from '../components/MessagesPanel.jsx';
import './MachineHeader.css';

// An icon-only button; its name shows on hover (and is what screen readers say).
function Btn({ name, why, icon, kind, disabled, onClick }) {
  return (
    <button type="button" className={'mh-btn' + (kind ? ' ' + kind : '')} disabled={disabled} onClick={onClick}
      aria-label={name} title={why ? name + '\n' + why : name}>
      {icon}
    </button>
  );
}

// Back to the tools page: the house, first in the panel, as Home is in the AXIS Tools tab's toolbar.
// Tool pages sit one folder below it (dist/<tool>/); on the tools page itself it is greyed out.
function ToolsLink({ home }) {
  if (home) return <Btn name="Tools" why="This is the tools page" icon={<HomeIcon />} disabled />;
  return <a className="mh-btn" href="../" aria-label="Tools" title="Tools: back to the list of tools"><HomeIcon /></a>;
}

const NO_DRO = [['X', '—'], ['Y', '—'], ['Z', '—'], ['F', '—'], ['S', '—']];

/**
 * The machine panel across the top of the page, in a normal browser. The AXIS Tools tab has its own
 * (web_tab.py's GTK toolbar, with the same icons); this is the panel everywhere else:
 *
 *   GRBL      Connect picks the USB serial port; then the machine state and position, Send and Cycle
 *             start for the page's G-code, Pause / Resume, Stop, Unlock and Home
 *   LinuxCNC  the AXIS toolbar's buttons, greyed out: a browser cannot reach LinuxCNC, so the page has
 *             to be opened in the AXIS Tools tab to control the machine
 *
 * The house goes back to the tools page (`home`: this is that page); the triangle shows the page's
 * warnings and errors (shared/components/MessagesPanel.jsx). Every button is always there,
 * icon only (the name on hover), greyed out while it cannot be used.
 * The panel's height goes into --machine-bar on <html>, so the full-height page layouts leave room.
 */
export default function MachineHeader({ home }) {
  const c = useController();
  const m = useMachine();
  const box = useRef(null);
  const grbl = c.id === 'grbl' && m.target === 'grbl';
  const shown = grbl || (c.id === 'linuxcnc' && c.from !== 'linuxcnc');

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

  if (!grbl) {
    return (
      <header className="machine-header offline" ref={box} aria-label="LinuxCNC machine">
        <ToolsLink home={home} />
        <span className="mh-name">LinuxCNC</span>
        <span className="mh-state">Not connected</span>
        <span className="mh-dro" aria-label="Position">{NO_DRO.map(([k, v]) => <span key={k}><b>{k}</b>{v}</span>)}</span>
        <Btn name="Send to LinuxCNC" why="Open this page in the AXIS Tools tab" icon={<SendIcon />} disabled />
        <Btn name="Cycle start" why="Open this page in the AXIS Tools tab" icon={<PlayIcon />} kind="primary" disabled />
        <Btn name="Pause" why="Open this page in the AXIS Tools tab" icon={<PauseIcon />} disabled />
        <Btn name="Stop" why="Open this page in the AXIS Tools tab" icon={<StopIcon />} kind="danger" disabled />
        <MessagesIndicator />
        <span className="mh-info" title="A browser cannot reach LinuxCNC: open this page in the AXIS Tools tab to send and run the G-code. It can still be downloaded here.">
          Open this page in the AXIS Tools tab to control the machine. The G-code can still be downloaded here.
        </span>
      </header>
    );
  }

  const link = m.link, ui = toolbarUi(m), st = m.status;
  const on = !!link.connected;
  const alarm = on && st && st.grbl === 'Alarm';
  const idle = on && st && st.interp === 'idle';
  const info = !link.supported
    ? 'Connecting to a machine needs Chrome or Edge (Web Serial), opened from localhost or https. The G-code can still be downloaded.'
    : !on ? (link.error || (m.info && m.info !== 'Disconnected.' ? m.info : 'Click the plug to connect to the GRBL board over USB.'))
      : ui.info;
  const dro = on && ui.dro.length ? ui.dro : NO_DRO;
  const notOn = on ? '' : 'Connect first';

  return (
    <header className={'machine-header' + (on ? '' : ' offline')} ref={box} aria-label="GRBL machine">
      <ToolsLink home={home} />
      <span className="mh-name">GRBL</span>
      {on
        ? <Btn name="Disconnect" why="Close the serial port" icon={<UnplugIcon />} kind="quiet" onClick={grblDisconnect} />
        : <Btn name={link.connecting ? 'Connecting…' : 'Connect'} why={link.supported ? "Pick the GRBL board's USB serial port" : 'Needs Chrome or Edge'}
            icon={<PlugIcon />} kind="primary" disabled={!link.supported || link.connecting} onClick={grblConnect} />}
      <span className={'mh-state ' + (on ? ui.stateClass : '')}>{on ? ui.state || '…' : 'Not connected'}</span>
      <span className="mh-dro" aria-label="Position">{dro.map(([k, v]) => <span key={k}><b>{k}</b>{v}</span>)}</span>
      <Btn name="Send to GRBL" why={notOn || (m.program ? '' : 'This page has no G-code to send')} icon={<SendIcon />}
        disabled={!on || !ui.canSend} onClick={sendProgram} />
      <Btn name="Cycle start" why={notOn || ui.runTitle} icon={<PlayIcon />} kind="primary" disabled={!on || !ui.canRun} onClick={runProgram} />
      <Btn name={ui.paused ? 'Resume' : 'Pause'} why={notOn} icon={ui.paused ? <PlayIcon /> : <PauseIcon />} disabled={!on || !ui.canPause} onClick={pauseOrResume} />
      <Btn name="Stop" why={notOn} icon={<StopIcon />} kind="danger" disabled={!on} onClick={stopMachine} />
      <Btn name="Unlock" why={notOn || '$X: clears an alarm without homing'} icon={<UnlockIcon />} disabled={!alarm} onClick={grblUnlock} />
      <Btn name="Home" why={notOn || '$H: home the machine (homing must be set up in GRBL)'} icon={<HomingIcon />} disabled={!idle && !alarm} onClick={grblHome} />
      <MessagesIndicator />
      <span className="mh-info" title={info || ''}>{info}</span>
    </header>
  );
}
