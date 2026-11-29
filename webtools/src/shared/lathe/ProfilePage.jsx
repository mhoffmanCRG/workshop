import { useState } from 'react';
import { createPortal } from 'react-dom';
import LathePage from './LathePage.jsx';
import SketchEditor from './SketchEditor.jsx';
import { parseSketch, sketchSummary } from './sketch.js';
import { toolsFor, downAngleOf, upAngleOf, handTool } from './inserts.js';
import { ProgramSection } from '../toolpath/fields.jsx';
import { LatheToolSection, StepsTable } from './fields.jsx';
import { Num, Sel, Section } from '../components/tool/Fields.jsx';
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
        <li>The tool is a right-hand (or, with Hand set to Neutral, a neutral) turning tool on the near side (the front tool post), cutting toward the chuck. With Hand set to Left it is a left-hand tool cutting toward the face.</li>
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

// the steepest taper down, and rise toward the chuck, the chosen tool follows (as the generator works them out)
const toolIn = (v, side) => (v.tool !== 'custom' && handTool(toolsFor(side)[v.tool], v.hand, side)) || null;
function maxDownOf(v, side) {
  const t = toolIn(v, side);
  return t ? downAngleOf(t) : Number(v.downAngle) || 0;
}
const maxUpOf = (v, side) => (side > 0 && v.hand === 'N' ? upAngleOf(toolIn(v, side), v) : 90);

// The sketch shape in the settings: what is drawn, and the button that opens the editor over the page.
function SketchField({ ctx, side }) {
  const [open, setOpen] = useState(false);
  const v = ctx.values;
  if (v.shape !== 'sketch') return null;
  const sk = parseSketch(v.sketch, side);
  const stock = { dia: Number(v.stockDia) || 30, hole: Number(v.preBore) || 0, stickout: Number(v.stickout) || 50 };
  return (
    <div className="sketch-field">
      <p className="sketch-summary">{sketchSummary(sk).replace(/^./, (c) => c.toUpperCase())}.</p>
      <button type="button" onClick={() => setOpen(true)}>Edit the sketch</button>
      <p className="hint">Draw the outline with lines and arcs, round or cut each corner, and type exact sizes. The toolpath follows as you draw.</p>
      {/* over the whole window, outside the settings column so its scrollbar cannot show through */}
      {open && createPortal(
        <SketchEditor side={side} value={v.sketch} stock={stock} maxDown={maxDownOf(v, side)} maxUp={maxUpOf(v, side)} hand={side > 0 && v.hand === 'L' ? 'L' : 'R'}
          onChange={(text) => ctx.edit('sketch', text)} onStock={(name, n) => ctx.edit(name, String(n))} onClose={() => setOpen(false)} />,
        document.body
      )}
    </div>
  );
}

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
          <LatheToolSection ctx={ctx} tools={side} hands={side > 0} extra={side < 0 ? ['bar', 'downAngle'] : ['downAngle', 'hand', 'relief', 'toolRef']} dia={(r) => (side > 0 ? r.params.stockDia : r.stats.facts.dMax)}
            custom={side > 0 && ctx.values.hand === 'N'
              ? <Num name="downAngle" label="Steepest slope" unit="° down or up, ground the same both ways" min="0" max="60" step="1" />
              : <Num name="downAngle" label="Trailing edge" unit={side > 0 ? '° taper down' : '° widening'} min="0" max="60" step="1" />}>
            {side < 0 && <Num name="bar" label="Boring bar diameter" unit="mm" min="0" step="1" />}
            {side > 0 && ctx.values.hand === 'L' && <Num name="relief" label="Relief groove" unit="mm wide, at the chuck end" min="0" step="0.5" />}
            {side > 0 && ctx.values.hand === 'L' && <p className="hint">A left-hand tool starts each pass in a relief groove behind the shape and cuts out past the face, so diameters may only get smaller toward the chuck. Cut the groove first with the Grooving page.</p>}
            {side > 0 && /^mgmn/.test(ctx.values.tool) && <Sel name="toolRef" label="Insert set on" options={[['left', 'Left corner (chuck side)'], ['right', 'Right corner (face side)']]} />}
          </LatheToolSection>
          <Section title="Shape" names={['dia', 'length', 'diaStart', 'diaEnd', 'steps', 'sketch', 'chamfer', 'fillet']}>
            <Num name="dia" label="Diameter" unit="mm" min="0" step="0.1" shape="plain" />
            <Num name="diaStart" label="Diameter at the face" unit="mm" min="0" step="0.1" shape="taper" />
            <Num name="diaEnd" label={side > 0 ? 'Diameter at the end' : 'Diameter at the bottom'} unit="mm" min="0" step="0.1" shape="taper" />
            <Num name="length" label={what} unit="mm from the face" min="0" step="0.5" shape="plain taper" />
            <StepsTable side={side} shape="steps" maxDown={maxDownOf(ctx.values, side)} maxUp={maxUpOf(ctx.values, side)} hand={side > 0 && ctx.values.hand === 'L' ? 'L' : 'R'} />
            <SketchField ctx={ctx} side={side} />
            <Num name="chamfer" label="Chamfer on the edges" unit="mm, 0 = none" min="0" step="0.1" shape="plain taper steps" />
            <Num name="fillet" label="Radius in the corners" unit="mm, 0 = none" min="0" step="0.1" shape="plain taper steps" />
          </Section>
          <Section title="Cutting" names={['doc', 'allowX', 'allowZ', 'retract', 'clearance']}>
            <Num name="doc" label="Depth of cut" unit="mm a side" min="0" step="0.1" />
            <Num name="allowX" label="Finishing allowance" unit="mm a side" min="0" step="0.05" />
            <Num name="allowZ" label="Allowance on the shoulders" unit="mm" min="0" step="0.05" />
            <Num name="retract" label="Pull-off after each pass" unit="mm" min="0" step="0.1" />
            <Num name="clearance" label="Clearance" unit="mm" min="0" step="0.5" />
            <p className="hint">With both allowances 0 the roughing passes cut to size and there is no finishing pass.</p>
          </Section>
          <ProgramSection />
        </>
      )}
      tiles={tiles(side)}
      timeRows={[['rough', 'Roughing passes'], ['finish', 'Finishing pass'], ['move', 'Pull-offs and lead-ins']]}
    />
  );
}
