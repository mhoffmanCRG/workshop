import GROOVING from './lib/grooving.js';
import LathePage from '../../shared/lathe/LathePage.jsx';
import { makeParams } from '../../shared/toolpath/params.js';
import { ProgramSection } from '../../shared/toolpath/fields.jsx';
import { LatheToolSection } from '../../shared/lathe/fields.jsx';
import { Num, Sel, Section } from '../../shared/components/tool/Fields.jsx';
import { duration } from '../../shared/components/tool/Tiles.jsx';

const params = makeParams(GROOVING.DEFAULTS, 'lathe-grooving-settings');
const f2 = (v) => (Math.round(v * 100) / 100).toString();

function tiles(r, timeShown) {
  const p = r.params, s = r.stats;
  return [
    { id: 'groove', label: 'Groove to', value: 'Ø' + f2(p.bottomDia), unit: 'mm', key: true },
    { id: 'width', label: 'Width', value: f2(p.width), unit: 'mm' },
    { id: 'position', label: 'From the face', value: 'Z' + f2(p.zGroove) },
    { id: 'count', label: 'Grooves', value: String(p.count) + (p.count > 1 ? ', ' + f2(p.pitch) + ' apart' : '') },
    { id: 'plunges', label: 'Plunges', value: String(s.plunges) + (s.finishing ? ' + finish' : '') },
    { id: 'depth', label: 'Depth', value: f2(Math.abs((p.kind === 'id' ? p.boreDia : p.stockDia) - p.bottomDia) / 2), unit: 'mm' },
    p.spindleMode === 'css'
      ? { id: 'rpm', label: 'Surface speed', value: String(p.surfaceSpeed), unit: 'm/min' }
      : { id: 'rpm', label: 'Spindle', value: String(Math.min(p.rpm, p.maxRpm)), unit: 'rpm' },
    { id: 'feed', label: 'Feeds', value: f2(p.feedRough) + (s.finishing ? ' / ' + f2(p.feedFinish) : ''), unit: 'mm/rev' },
    { id: 'dwell', label: 'Dwell at the bottom', value: s.dwellSec > 0 ? f2(s.dwellSec) : 'none', unit: s.dwellSec > 0 ? 's' : '' },
    { id: 'time', label: 'Estimated run time', value: duration(s.minutes), pressed: timeShown, controls: 'timecalc' }
  ];
}

const setup = (
  <>
    <ol>
      <li>Set Z zero on the face of the part and X zero on the centre line.</li>
      <li>Touch the blade off on the corner named in &ldquo;Blade set on&rdquo;: its left corner (the chuck side) is usual, so Z positions are to the edge of the blade nearer the chuck.</li>
      <li>The blade must stand square to the work at centre height, and stick out further than the groove is deep.</li>
      <li>For a groove in a bore, the blade sits on a bar; check it reaches the groove with the bar clear of the bore wall.</li>
    </ol>
    <p>A groove wider than the blade is roughed in overlapping plunges, then finished down the wall nearer the face, along the bottom and up the other wall, leaving square, clean sides.</p>
  </>
);

export default function App() {
  return (
    <LathePage op={GROOVING} params={params} id="lathe-grooving" shapeKey="kind"
      heading={(values, edit) => (
        <>
          <select name="kind" className="title-select" aria-label="Kind" title="Kind"
            value={values.kind} onChange={(e) => edit('kind', e.target.value)}>
            {Object.keys(GROOVING.KINDS).map((k) => <option key={k} value={k}>{GROOVING.KINDS[k]}</option>)}
          </select> G-code
        </>
      )}
      about="Cuts square grooves with a grooving blade, outside or in a bore, one or a row of them: plunges in pecks, then a finishing pass round the groove."
      setup={setup}
      fields={(ctx) => (
        <>
          <Section title="Stock" names={['stockDia', 'boreDia', 'stickout']}>
            <Num name="stockDia" label="Stock diameter" unit="mm" min="0" step="1" />
            <Num name="boreDia" label="Bore" unit="Ø mm" min="0" step="0.5" shape="id" />
            <Num name="stickout" label="Stock out of the chuck" unit="mm" min="0" step="1" />
          </Section>
          <Section title="Groove" names={['zGroove', 'width', 'bottomDia', 'count', 'pitch']}>
            <Num name="zGroove" label="Wall nearer the face at" unit="Z mm" step="0.5" />
            <Num name="width" label="Width" unit="mm toward the chuck" min="0" step="0.1" />
            <Num name="bottomDia" label={ctx.values.kind === 'id' ? 'Groove diameter (outer)' : 'Groove diameter (bottom)'} unit="mm" min="0" step="0.1" />
            <Num name="count" label="Number of grooves" min="1" step="1" />
            <Num name="pitch" label="Spacing" unit="mm, wall to wall" min="0" step="0.5" />
          </Section>
          <Section title="Cutting" names={['peck', 'peckBack', 'dwellRevs', 'allowance', 'overlap', 'clearance']}>
            <Num name="peck" label="Peck depth" unit="mm, 0 = straight in" min="0" step="0.1" />
            <Num name="peckBack" label="Pull back after each peck" unit="mm" min="0" step="0.05" />
            <Num name="dwellRevs" label="Dwell at the bottom" unit="turns" min="0" step="1" />
            <Num name="allowance" label="Finishing allowance" unit="mm, 0 = none" min="0" step="0.01" />
            <Num name="overlap" label="Plunges overlap" unit="% of the blade" min="5" max="75" step="5" />
            <Num name="clearance" label="Clearance" unit="mm" min="0" step="0.5" />
          </Section>
          <LatheToolSection ctx={ctx} tools={ctx.values.kind === 'id' ? -1 : 1} kind="groove" extra={['bladeWidth', 'toolRef']} dia={(r) => (r.params.kind === 'id' ? r.params.bottomDia : r.params.stockDia)}
            custom={<Num name="bladeWidth" label="Blade width" unit="mm" min="0" step="0.1" />}>
            <Sel name="toolRef" label="Blade set on" options={[['left', 'Left corner (chuck side)'], ['right', 'Right corner (face side)']]} />
          </LatheToolSection>
          <ProgramSection />
        </>
      )}
      tiles={tiles}
      timeRows={[['rough', 'Plunges'], ['finish', 'Finishing passes'], ['move', 'Peck pull-backs'], ['pause', 'Dwells at the bottom']]}
    />
  );
}
