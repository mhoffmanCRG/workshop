import { createRoot } from 'react-dom/client';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { startMachine, setBlocked } from './linuxcnc/machine.js';
import { installMock } from './linuxcnc/mock.js';
import { installMock as installGrblMock } from './grbl/mock.js';
import MachineHeader from './grbl/MachineHeader.jsx';
import MessagesPanel from './components/MessagesPanel.jsx';
import { getMachineKind, unsuitable } from './machineKind.js';
import { controllerProblem } from './controller.js';
import { toolById } from '../tools.js';
import './theme.css';

/**
 * Start a page of the tool suite: connects the shared LinuxCNC link (inside the AXIS Tools tab),
 * then renders `element` into #root inside the error boundary. Every page's main.jsx calls this,
 * so they all get the shared theme, crash screen and machine toolbar.
 *
 * A tool page passes its id from src/tools.js. If LinuxCNC says the machine does not suit the tool
 * (a mill tool on a lathe, Gear without an A axis) the page still works, under a warning, but its
 * G-code cannot be sent. The landing page does not list such tools; this catches old links.
 *
 * No StrictMode: tools like Gear own a WebGL context and canvas overlays, and StrictMode's
 * double mount in development would set them up twice.
 */
export function mount(element, name, toolId) {
  // dev server only: ?mock-linuxcnc fakes web_tab.py (see linuxcnc/mock.js); dropped from the build
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock-linuxcnc')) installMock();
  // dev server only: ?mock-grbl fakes a GRBL board on a serial port (see grbl/mock.js)
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock-grbl')) installGrblMock();
  const m = getMachineKind();
  const reason = toolId && m.from === 'linuxcnc' ? unsuitable(toolById(toolId), m) : '';
  setBlocked(reason);
  startMachine();
  // in a normal browser the G-code is for GRBL by default, which cannot run every tool's output
  const ctlReason = !reason && toolId ? controllerProblem(toolById(toolId)) : '';
  createRoot(document.getElementById('root')).render(
    <ErrorBoundary name={name}>
      <MachineHeader home={!toolId} />
      <MessagesPanel />
      {reason && (
        <p className="machine-mismatch" role="alert">
          {reason} You can work out the G-code here, but it will not be sent to LinuxCNC.
        </p>
      )}
      {ctlReason && (
        <p className="machine-mismatch" role="alert">
          {ctlReason} Switch the G-code to LinuxCNC (next to the G-code box) to use this page.
        </p>
      )}
      {element}
    </ErrorBoundary>
  );
}
