import LathePage from './LathePage.jsx';
import { ProgramSection } from '../toolpath/fields.jsx';
import { LatheToolSection } from './fields.jsx';
import { Num, Section, Text } from '../components/tool/Fields.jsx';
import { duration } from '../components/tool/Tiles.jsx';

/*
 * The page of Turning (side 1) and Boring (side -1): op from makeProfileOp(side), params from
 * makeParams(op.DEFAULTS, ...) made once by the page, id for storage.
 */
const f2 = (v) => (Math.round(v * 100) / 100).toString();

function tiles(side) {
  return function (r, timeShown) {
    const p = r.params, s = r.stats, fx = s.facts;
    const shape = fx.dMin === fx.dMax ? 'Ø' + f2(fx.dMin) : 'Ø' + f2(fx.dMin) + ' to ' + f2(fx.dMax);
    return [
      { id: 'part', label: side > 0 ? 'Turned to' : 'Bored to', value: shape, unit: 'mm', key: true },
      { id: 'length', label: side > 0 ? 'Length' : 'Depth', value: f2(fx.total), unit: 'mm' },
      { id: 'stock', label: side > 0 ? 'From stock' : 'From a hole', value: 'Ø' + f2(side > 0 ? p.stockDia : p.preBore), unit: 'mm' },
      { id: 'passes', label: 'Roughing passes', value: String(s.passes) + (s.finishing ? ' + finish' : '') },
      { id: 'doc', label: 'Depth of cut', value: f2(p.doc), unit: 'mm a side' },
      { id: 'volume', label: 'Metal removed', value: s.volume.toFixed(1), unit: 'cm³' },
      p.spindleMode === 'css'
        ? { id: 'rpm', label: 'Surface speed', value: String(p.surfaceSpeed), unit: 'm/min' }
        : { id: 'rpm', label: 'Spindle', value: String(Math.min(p.rpm, p.maxRpm)), unit: 'rpm' },
      { id: 'feed', label: 'Feeds', value: f2(p.feedRough) + (s.finishing ? ' / ' + f2(p.feedFinish) : ''), unit: 'mm/rev' },
      { id: 'path', label: 'Cutting distance', value: Math.round((s.dist.rough || 0) + (s.dist.finish || 0)).toLocaleString(), unit: 'mm' },
      { id: 'time', label: 'Estimated run time', value: duration(s.minutes), pressed: timeShown, controls: 'timecalc' }
    ];
  };
}

const SETUP = {
  1: (
    <>
      <ol>
        <li>Hold the stock in the chuck with at least &ldquo;Stock out of the chuck&rdquo; showing, and face it first (the Facing page) so the face is square.</li>
        <li>Set Z zero on the face and X zero on the centre line: touch the tool on a turned diameter, measure it, and enter that diameter in AXIS&rsquo;s touch-off for X.</li>
        <li>The tool is a right-hand turning tool on the near side (the front tool post), cutting toward the chuck.</li>
        <li>Run it in air first with Z zero moved a little out from the face, to see that nothing comes near the jaws.</li>
      </ol>
      <p>Each roughing pass cuts along Z toward the chuck, then follows the outline up to the last pass, so the finishing pass meets an even allowance everywhere.</p>
    </>
  ),
  [-1]: (
    <>
      <ol>
        <li>Drill the hole first, at least as big as the boring bar plus a little room to pull off, and as deep as the bore.</li>
        <li>Set Z zero on the face and X zero on the centre line: take a light cut in the bore, measure it, and enter that diameter in AXIS&rsquo;s touch-off for X.</li>
        <li>The bar sits on the centre line with its tip facing out toward the near side; check it is long enough for the depth with its holder clear of the face.</li>
        <li>Run it in air first with Z zero moved out from the face.</li>
      </ol>
      <p>Each roughing pass cuts along Z into the bore, follows the outline back to the last pass and pulls off toward the centre before coming out.</p>
    </>
  )
};

export default function ProfilePage({ op, params, side, id }) {
  const what = side > 0 ? 'Length' : 'Depth';
  return (
    <LathePage op={op} params={params} id={id} shapeKey="shape"
      heading={(values, edit) => (
        <>
          <select name="shape" className="title-select" aria-label="Shape" title="Shape"
            value={values.shape} onChange={(e) => edit('shape', e.target.value)}>
            {Object.keys(op.SHAPES).map((k) => <option key={k} value={k}>{op.SHAPES[k]}</option>)}
          </select> G-code
        </>
      )}
      about={side > 0
        ? 'Turns the outside of the stock to a diameter, a taper or a row of steps: roughing passes along Z, each following the outline at its end, then one finishing pass.'
        : 'Bores a drilled hole out to a diameter, a taper or a row of steps: roughing passes along Z, each following the outline at its end, then one finishing pass.'}
      setup={SETUP[side]}
      fields={(ctx) => (
        <>
          <Section title="Stock" names={side > 0 ? ['stockDia', 'stickout'] : ['stockDia', 'stickout', 'preBore']}>
            <Num name="stockDia" label="Stock diameter" unit="mm" min="0" step="1" />
            <Num name="stickout" label="Stock out of the chuck" unit="mm" min="0" step="1" />
            {side < 0 && <Num name="preBore" label="Drilled hole" unit="Ø mm" min="0" step="0.5" />}
          </Section>
          <Section title="Shape" names={['dia', 'length', 'diaStart', 'diaEnd', 'steps', 'chamfer', 'fillet']}>
            <Num name="dia" label="Diameter" unit="mm" min="0" step="0.1" shape="plain" />
            <Num name="diaStart" label="Diameter at the face" unit="mm" min="0" step="0.1" shape="taper" />
            <Num name="diaEnd" label={side > 0 ? 'Diameter at the end' : 'Diameter at the bottom'} unit="mm" min="0" step="0.1" shape="taper" />
            <Num name="length" label={what} unit="mm from the face" min="0" step="0.5" shape="plain taper" />
            <Text name="steps" label="Steps from the face: diameter and length, or two diameters and a length for a taper" shape="steps" placeholder="16 10; 20 15; 20 24 12" />
            <p className="hint" hidden={ctx.values.shape !== 'steps'}>
              {side > 0 ? 'Separate the steps with semicolons; each starts where the last ended. The diameters must grow toward the chuck.'
                : 'Separate the steps with semicolons; each starts where the last ended. The bore must narrow going deeper.'}
            </p>
            <Num name="chamfer" label="Chamfer on the edges" unit="mm, 0 = none" min="0" step="0.1" />
            <Num name="fillet" label="Radius in the corners" unit="mm, 0 = none" min="0" step="0.1" />
          </Section>
          <Section title="Cutting" names={['doc', 'allowX', 'allowZ', 'retract', 'clearance']}>
            <Num name="doc" label="Depth of cut" unit="mm a side" min="0" step="0.1" />
            <Num name="allowX" label="Finishing allowance" unit="mm a side" min="0" step="0.05" />
            <Num name="allowZ" label="Allowance on the shoulders" unit="mm" min="0" step="0.05" />
            <Num name="retract" label="Pull-off after each pass" unit="mm" min="0" step="0.1" />
            <Num name="clearance" label="Clearance" unit="mm" min="0" step="0.5" />
            <p className="hint">With both allowances 0 the roughing passes cut to size and there is no finishing pass.</p>
          </Section>
          <LatheToolSection ctx={ctx} extra={side < 0 ? ['bar'] : []} dia={(r) => (side > 0 ? r.params.stockDia : r.stats.facts.dMax)}>
            {side < 0 && <Num name="bar" label="Boring bar diameter" unit="mm" min="0" step="1" />}
          </LatheToolSection>
          <ProgramSection />
        </>
      )}
      tiles={tiles(side)}
      timeRows={[['rough', 'Roughing passes'], ['finish', 'Finishing pass'], ['move', 'Pull-offs and lead-ins']]}
    />
  );
}
