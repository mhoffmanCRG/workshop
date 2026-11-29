import TileGrid from '../shared/components/TileGrid.jsx';
import NavTile from '../shared/components/NavTile.jsx';
import { KINDS, useMachineKind, chooseMachineKind, unsuitable } from '../shared/machineKind.js';
import { CONTROLLERS, useController, chooseController, controllerProblem } from '../shared/controller.js';
import { TOOLS } from '../tools.js';

// A row of toggle buttons: options [[value, label]], one of them on.
function Picker({ label, value, options, onPick }) {
  return (
    <div className="kind-picker" role="radiogroup" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={text} type="button" role="radio" aria-checked={value === k}
          className={value === k ? 'on' : ''} onClick={() => onPick(k)}>{text}</button>
      ))}
    </div>
  );
}

// Landing page: one tile per tool that suits the machine and the control (src/tools.js).
// In a normal browser there is no LinuxCNC to say what the machine is, so the user picks the
// machine and the control the G-code is for (GRBL by default).
export default function Home() {
  const m = useMachineKind();
  const c = useController();
  const fits = TOOLS.filter((t) => !unsuitable(t, m));
  const tools = fits.filter((t) => !controllerProblem(t, c));
  const byMachine = TOOLS.length - fits.length, byControl = fits.length - tools.length;
  const forWhat = m.kind ? 'the ' + m.kind : 'the mill and lathe';
  const ctl = CONTROLLERS[c.id].label;
  const notes = [];
  if (m.from === 'linuxcnc' && byMachine > 0) notes.push(byMachine + (byMachine === 1 ? ' tool that does' : ' tools that do') + ' not suit this machine ' + (byMachine === 1 ? 'is' : 'are') + ' hidden.');
  if (byControl > 0) notes.push(byControl + (byControl === 1 ? ' tool that needs' : ' tools that need') + ' LinuxCNC ' + (byControl === 1 ? 'is' : 'are') + ' hidden.');
  return (
    <main className="home">
      <header className="home-head">
        <div>
          <h1>Workshop tools</h1>
          <p>
            G-code generators and calculators for {forWhat}, written for {ctl}.
            {notes.length > 0 && ' ' + notes.join(' ')}
          </p>
        </div>
        <div className="home-pickers">
          {m.from !== 'linuxcnc' && (
            <Picker label="Show tools for" value={m.kind} onPick={chooseMachineKind}
              options={[[null, 'All']].concat(Object.keys(KINDS).map((k) => [k, KINDS[k]]))} />
          )}
          {c.from !== 'linuxcnc' && (
            <Picker label="Write G-code for" value={c.id} onPick={chooseController}
              options={Object.keys(CONTROLLERS).map((k) => [k, CONTROLLERS[k].label])} />
          )}
        </div>
      </header>
      <TileGrid label="Tools">
        {tools.map((t) => (
          <NavTile key={t.id} title={t.title} description={t.description} icon={t.icon} href={t.href} />
        ))}
        {tools.length === 0 && (byControl > 0
          ? <NavTile title={'No ' + (m.kind ? m.kind + ' ' : '') + 'tools for ' + ctl} badge="LinuxCNC only"
              description="These tools write G-code that only LinuxCNC can run. Switch to LinuxCNC above." />
          : <NavTile title={'No ' + m.kind + ' tools yet'} badge="Coming soon"
              description={'The tools so far are for the ' + Object.keys(KINDS).filter((k) => k !== m.kind).join(' and ') + '.'} />
        )}
      </TileGrid>
    </main>
  );
}
