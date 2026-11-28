import THREADING from './lib/threading.js';
import THREAD from '../thread/lib/thread.js';
import LathePage from '../../shared/lathe/LathePage.jsx';
import { makeParams } from '../../shared/toolpath/params.js';
import { ProgramSection } from '../../shared/toolpath/fields.jsx';
import { LatheToolSection } from '../../shared/lathe/fields.jsx';
import { Num, Sel, Section } from '../../shared/components/tool/Fields.jsx';
import { duration } from '../../shared/components/tool/Tiles.jsx';

const params = makeParams(THREADING.DEFAULTS, 'lathe-threading-settings');
const f3 = (v) => (Math.round(v * 1000) / 1000).toString();
const STANDARD_OPTIONS = Object.keys(THREAD.STANDARDS).map((k) => [k, THREAD.STANDARDS[k].label]);

function tiles(r, timeShown) {
  const p = r.params, s = r.stats, g = s.geom;
  return [
    { id: 'thread', label: 'Thread', value: THREADING.threadLabel(p) + (p.hand === 'left' ? ' LH' : ''), key: true },
    { id: 'length', label: 'Length', value: f3(p.length), unit: 'mm' },
    { id: 'crest', label: p.kind === 'internal' ? 'Bore first to' : 'Turn first to', value: 'Ø' + f3(g.crest), unit: 'mm' },
    { id: 'depth', label: 'Thread depth', value: f3(g.depth), unit: 'mm a side' },
    { id: 'passes', label: 'Passes', value: String(s.passes) + (p.starts > 1 ? ' × ' + p.starts + ' starts' : '') },
    { id: 'runin', label: 'Run-in', value: f3(p.runIn), unit: 'mm' },
    { id: 'rpm', label: 'Spindle', value: String(s.rpm), unit: 'rpm' },
    { id: 'speed', label: 'Z speed in the cut', value: (Math.round(s.vz * 10) / 10).toString(), unit: 'mm/s' },
    { id: 'lead', label: 'Lead', value: f3(g.lead), unit: 'mm/rev' },
    { id: 'time', label: 'Estimated run time', value: duration(s.minutes), pressed: timeShown, controls: 'timecalc' }
  ];
}

const setup = (
  <>
    <ol>
      <li>Turn (or bore) the thread&rsquo;s crest diameter first, shown on the tile, with a chamfer at the start and a relief groove at the end.</li>
      <li>Set Z zero on the face and X zero on the centre line, as for the turning pages.</li>
      <li>The threading tool sits at centre height, square to the work: line it up with a thread gauge against the turned diameter.</li>
      <li>LinuxCNC times each pass from the spindle&rsquo;s index pulse, so the spindle encoder must be running. Feed and spindle override are locked during the cut.</li>
      <li>Cut a test piece, or stop before the last passes and try the nut or bolt; raise the fit allowance to loosen it.</li>
    </ol>
    <p>The cycle is LinuxCNC&rsquo;s G76: each pass goes in a little deeper, along the infeed angle so the leading flank does most of the cutting, ending with spring passes at full depth.</p>
  </>
);

export default function App() {
  return (
    <LathePage op={THREADING} params={params} id="lathe-threading" shapeKey="kind"
      heading={(values, edit) => (
        <>
          <select name="kind" className="title-select" aria-label="Kind" title="Kind"
            value={values.kind} onChange={(e) => edit('kind', e.target.value)}>
            <option value="external">Outside thread</option>
            <option value="internal">Inside thread</option>
          </select> G-code
        </>
      )}
      about="Cuts a thread with a single-point tool using LinuxCNC's G76 cycle: metric, UN or BSP, outside or inside, right or left hand, one or more starts."
      setup={setup}
      fields={(ctx) => {
        const sizes = THREAD.sizeList(ctx.values.standard).map((s) => [s[0], s[1]]).concat([['custom', 'Custom']]);
        const custom = ctx.values.standard === 'custom' || ctx.values.size === 'custom';
        return (
          <>
            <Section title="Thread" names={['standard', 'size', 'majorDia', 'pitch', 'angle', 'hand', 'starts', 'allowance']}>
              <Sel name="standard" label="Standard" options={STANDARD_OPTIONS} />
              {ctx.values.standard !== 'custom' && <Sel name="size" label="Size" options={sizes} />}
              <Num name="majorDia" label="Major diameter" unit="mm" min="0" step="0.1" disabled={!custom} />
              <Num name="pitch" label="Pitch" unit="mm" min="0" step="0.05" disabled={!custom} />
              <Num name="angle" label="Thread angle" unit="°" min="29" max="90" step="1" disabled={!custom} />
              <Sel name="hand" label="Hand" options={[['right', 'Right hand'], ['left', 'Left hand']]} />
              <Num name="starts" label="Starts" min="1" max="8" step="1" />
              <Num name="allowance" label="Fit allowance" unit="mm on Ø, + looser" step="0.01" />
            </Section>
            <Section title="Where" names={['stockDia', 'stickout', 'zStart', 'length', 'runIn', 'taperOut']}>
              {ctx.values.kind === 'internal' && <Num name="stockDia" label="Outside of the part" unit="Ø mm" min="0" step="1" />}
              <Num name="stickout" label="Stock out of the chuck" unit="mm" min="0" step="1" />
              <Num name="zStart" label="Thread starts at" unit="Z mm" step="0.5" />
              <Num name="length" label="Thread length" unit="mm toward the chuck" min="0" step="0.5" />
              <Num name="runIn" label="Run-in before the thread" unit="mm" min="0" step="0.5" />
              <Num name="taperOut" label="Run-out taper at the end" unit="mm, 0 = none" min="0" step="0.5" />
            </Section>
            <Section title="Passes" names={['firstCut', 'degression', 'compound', 'springPasses', 'clearance']}>
              <Num name="firstCut" label="First pass depth" unit="mm a side" min="0" step="0.01" />
              <Num name="degression" label="Degression" unit="1 = equal depth, 2 = equal area" min="1" max="3" step="0.1" />
              <Num name="compound" label="Infeed angle" unit="°" min="0" max="45" step="0.5" />
              <Num name="springPasses" label="Spring passes" min="0" max="10" step="1" />
              <Num name="clearance" label="Clearance to the drive line" unit="mm a side" min="0" step="0.1" />
            </Section>
            <LatheToolSection ctx={ctx} feeds="none" css={false} nose={false}
              info={(r) => 'Threading runs at about a third of the turning speed, and slow enough that the Z axis keeps up with the lead: ' +
                r.stats.rpm + ' rpm moves Z at ' + (Math.round(r.stats.vz * 10) / 10) + ' mm/s, which it reaches in ' + (Math.round(r.stats.accDist * 100) / 100) + ' mm.'} />
            <ProgramSection />
          </>
        );
      }}
      tiles={tiles}
      timeRows={[['thread', 'Threading passes'], ['move', 'Infeed and pull-outs']]}
      timeNote="Each pass also waits for the spindle's index pulse, up to one turn, which is not counted."
    />
  );
}
