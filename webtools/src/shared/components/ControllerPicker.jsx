import { CONTROLLERS, useController, chooseController } from '../controller.js';
import './ControllerPicker.css';

/**
 * Which control the G-code is for, next to the G-code box. Fixed to LinuxCNC inside the AXIS Tools
 * tab; in a normal browser a choice (GRBL by default), shared by every page.
 */
export default function ControllerPicker() {
  const c = useController();
  if (c.from === 'linuxcnc') {
    return <span className="controller-pick" title="LinuxCNC detected (AXIS Tools tab)">for LinuxCNC</span>;
  }
  return (
    <label className="controller-pick" title="Which control the G-code is written for">
      for{' '}
      <select value={c.id} onChange={(e) => chooseController(e.target.value)} aria-label="G-code for">
        {Object.keys(CONTROLLERS).map((k) => <option key={k} value={k}>{CONTROLLERS[k].label}</option>)}
      </select>
    </label>
  );
}
