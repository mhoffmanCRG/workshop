import FACING from './lib/facing.js';
import LathePage from '../../shared/lathe/LathePage.jsx';
import { makeParams } from '../../shared/toolpath/params.js';
import { ProgramSection } from '../../shared/toolpath/fields.jsx';
import { LatheToolSection } from '../../shared/lathe/fields.jsx';
import { Num, Section } from '../../shared/components/tool/Fields.jsx';
import { duration } from '../../shared/components/tool/Tiles.jsx';

const params = makeParams(FACING.DEFAULTS, 'lathe-facing-settings');
const f2 = (v) => (Math.round(v * 100) / 100).toString();

function tiles(r, timeShown) {
  const p = r.params, s = r.stats;
  return [
    { id: 'depth', label: 'Taken off', value: f2(p.depth), unit: 'mm', key: true },
    { id: 'stock', label: 'Stock', value: 'Ø' + f2(p.stockDia) + (p.boreDia > 0 ? ' / Ø' + f2(p.boreDia) : ''), unit: 'mm' },
    { id: 'levels', label: 'Passes', value: String(s.levels) },
    { id: 'step', label: 'Depth per pass', value: f2(p.stepdown), unit: 'mm' },
    { id: 'finish', label: 'Finishing pass', value: p.finishDepth > 0 ? f2(p.finishDepth) : 'none', unit: p.finishDepth > 0 ? 'mm' : '' },
    { id: 'volume', label: 'Metal removed', value: s.volume.toFixed(1), unit: 'cm³' },
    p.spindleMode === 'css'
      ? { id: 'rpm', label: 'Surface speed', value: String(p.surfaceSpeed), unit: 'm/min' }
      : { id: 'rpm', label: 'Spindle', value: String(Math.min(p.rpm, p.maxRpm)), unit: 'rpm' },
    { id: 'feed', label: 'Feeds', value: f2(p.feedRough) + ' / ' + f2(p.feedFinish), unit: 'mm/rev' },
    { id: 'path', label: 'Cutting distance', value: Math.round((s.dist.rough || 0) + (s.dist.finish || 0)).toLocaleString(), unit: 'mm' },
    { id: 'time', label: 'Estimated run time', value: duration(s.minutes), pressed: timeShown, controls: 'timecalc' }
  ];
}

const setup = (
  <>
    <ol>
      <li>Hold the stock in the chuck with the end to face sticking out.</li>
      <li>Touch the tool on the end of the stock and set Z there to &ldquo;Depth to take off&rdquo;, so Z0 is the finished face. X0 is the centre line.</li>
      <li>The tool is a right-hand turning or facing tool on the near side, at centre height: a tool above or below centre leaves a pip in the middle.</li>
    </ol>
    <p>Each pass feeds in from outside the stock to just past the centre, pulls off the face and comes back out at rapid. Constant surface speed keeps the cutting speed up as the tool moves in, until the spindle reaches its limit.</p>
  </>
);

export default function App() {
  return (
    <LathePage op={FACING} params={params} id="lathe-facing"
      heading={() => <>Lathe facing G-code</>}
      about="Faces the end of the stock back to Z0: passes from the outside in to the centre, in depth steps, the last a light finishing cut."
      setup={setup}
      fields={(ctx) => (
        <>
          <Section title="Stock" names={['stockDia', 'boreDia', 'stickout']}>
            <Num name="stockDia" label="Stock diameter" unit="mm" min="0" step="1" />
            <Num name="boreDia" label="Hole through it" unit="Ø mm, 0 = solid" min="0" step="1" />
            <Num name="stickout" label="Stock out of the chuck" unit="mm" min="0" step="1" />
          </Section>
          <Section title="Cut" names={['depth', 'stepdown', 'finishDepth', 'pastCentre', 'retract', 'clearance']}>
            <Num name="depth" label="Depth to take off" unit="mm" min="0" step="0.1" />
            <Num name="stepdown" label="Depth per pass" unit="mm" min="0" step="0.1" />
            <Num name="finishDepth" label="Finishing pass" unit="mm, 0 = none" min="0" step="0.05" />
            <Num name="pastCentre" label={ctx.values.boreDia > 0 ? 'Run into the hole' : 'Run past the centre'} unit="mm" min="0" step="0.1" />
            <Num name="retract" label="Pull-off" unit="mm" min="0" step="0.1" />
            <Num name="clearance" label="Clearance outside the stock" unit="mm" min="0" step="0.5" />
          </Section>
          <LatheToolSection ctx={ctx} tools={1} taper={false} dia={(r) => r.params.stockDia} />
          <ProgramSection />
        </>
      )}
      tiles={tiles}
      timeRows={[['rough', 'Roughing passes'], ['finish', 'Finishing pass'], ['move', 'Pull-offs']]}
    />
  );
}
