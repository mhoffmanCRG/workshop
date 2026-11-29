import PARTING from './lib/parting.js';
import LathePage from '../../shared/lathe/LathePage.jsx';
import { makeParams } from '../../shared/toolpath/params.js';
import { ProgramSection } from '../../shared/toolpath/fields.jsx';
import { LatheToolSection } from '../../shared/lathe/fields.jsx';
import { Num, Sel, Section } from '../../shared/components/tool/Fields.jsx';
import { duration } from '../../shared/components/tool/Tiles.jsx';

const params = makeParams(PARTING.DEFAULTS, 'lathe-parting-settings');
const f2 = (v) => (Math.round(v * 100) / 100).toString();

function tiles(r, timeShown) {
  const p = r.params, s = r.stats;
  return [
    { id: 'length', label: 'Part length', value: f2(p.length), unit: 'mm', key: true },
    { id: 'stock', label: 'Stock', value: 'Ø' + f2(p.stockDia) + (p.boreDia > 0 ? ' / Ø' + f2(p.boreDia) : ''), unit: 'mm' },
    { id: 'blade', label: 'Blade', value: f2(p.bladeWidth), unit: 'mm wide' },
    { id: 'depth', label: 'Cut depth', value: f2(s.depth), unit: 'mm' },
    { id: 'chamfer', label: 'Back edge chamfer', value: p.chamfer > 0 ? f2(p.chamfer) : 'none', unit: p.chamfer > 0 ? 'mm' : '' },
    { id: 'pecks', label: 'Pecks', value: p.peck > 0 ? String(Math.ceil(s.depth / p.peck)) : 'none' },
    p.spindleMode === 'css'
      ? { id: 'rpm', label: 'Surface speed', value: String(p.surfaceSpeed), unit: 'm/min' }
      : { id: 'rpm', label: 'Spindle', value: String(Math.min(p.rpm, p.maxRpm)), unit: 'rpm' },
    { id: 'feed', label: 'Feed', value: (Math.round(p.feedRough * 1000) / 1000) + (s.slow ? ' / ' + (Math.round(s.slow.feed * 1000) / 1000) : ''), unit: 'mm/rev' },
    { id: 'path', label: 'Cutting distance', value: Math.round(s.dist.rough || 0).toLocaleString(), unit: 'mm' },
    { id: 'time', label: 'Estimated run time', value: duration(s.minutes), pressed: timeShown, controls: 'timecalc' }
  ];
}

const setup = (
  <>
    <ol>
      <li>Set Z zero on the face of the part and X zero on the centre line.</li>
      <li>Touch the blade off on the corner named in &ldquo;Blade set on&rdquo;. The part&rsquo;s back face is cut by the blade&rsquo;s right side, so &ldquo;Part length&rdquo; is the length of the part that drops off.</li>
      <li>The blade must stand square to the work, exactly at centre height (or a hair below), and stick out a little more than the stock radius.</li>
      <li>Part off as close to the chuck as the part allows, with the tool post and slide locked, and something to catch the part.</li>
    </ol>
    <p>The blade plunges in pecks to break the chip, slowing down for the last few millimetres so the part comes off without a big pip or a snatch. A chamfer, if set, is rolled onto the part&rsquo;s back edge with the blade&rsquo;s corner first.</p>
  </>
);

export default function App() {
  return (
    <LathePage op={PARTING} params={params} id="lathe-parting"
      heading={() => <>Parting off G-code</>}
      about="Parts the finished piece off the bar with a parting blade: pecks in, slows near the centre, with an optional chamfer on the part's back edge."
      setup={setup}
      fields={(ctx) => (
        <>
          <Section title="Stock" names={['stockDia', 'boreDia', 'stickout']}>
            <Num name="stockDia" label="Stock diameter" unit="mm" min="0" step="1" />
            <Num name="boreDia" label="Hole through it" unit="Ø mm, 0 = solid" min="0" step="1" />
            <Num name="stickout" label="Stock out of the chuck" unit="mm" min="0" step="1" />
          </Section>
          <Section title="Part" names={['length', 'chamfer', 'pastCentre']}>
            <Num name="length" label="Part length" unit="mm from the face" min="0" step="0.5" />
            <Num name="chamfer" label="Chamfer on its back edge" unit="mm, 0 = none" min="0" step="0.1" />
            <Num name="pastCentre" label={ctx.values.boreDia > 0 ? 'Run into the hole' : 'Run past the centre'} unit="mm" min="0" step="0.1" />
          </Section>
          <Section title="Cutting" names={['peck', 'peckBack', 'slowDia', 'slowPercent', 'clearance']}>
            <Num name="peck" label="Peck depth" unit="mm, 0 = straight in" min="0" step="0.1" />
            <Num name="peckBack" label="Pull back after each peck" unit="mm" min="0" step="0.05" />
            <Num name="slowDia" label="Slow down below" unit="Ø mm" min="0" step="0.5" />
            <Num name="slowPercent" label="Slow feed" unit="% of the feed" min="5" max="100" step="5" />
            <Num name="clearance" label="Clearance" unit="mm" min="0" step="0.5" />
          </Section>
          <LatheToolSection ctx={ctx} feeds="blade" nose={false} tools={1} kind="groove" extra={['bladeWidth', 'toolRef']} dia={(r) => r.params.stockDia}
            custom={<Num name="bladeWidth" label="Blade width" unit="mm" min="0" step="0.1" />}>
            <Sel name="toolRef" label="Blade set on" options={[['left', 'Left corner (chuck side)'], ['right', 'Right corner (face side)']]} />
          </LatheToolSection>
          <ProgramSection />
        </>
      )}
      tiles={tiles}
      timeRows={[['rough', 'Cutting'], ['move', 'Peck pull-backs']]}
    />
  );
}
