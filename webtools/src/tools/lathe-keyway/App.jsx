import KEYWAY from './lib/keyway.js';
import LathePage from '../../shared/lathe/LathePage.jsx';
import { makeParams } from '../../shared/toolpath/params.js';
import { Num, Sel, Check, Section } from '../../shared/components/tool/Fields.jsx';
import { duration } from '../../shared/components/tool/Tiles.jsx';

const params = makeParams(KEYWAY.DEFAULTS, 'lathe-keyway-settings');
const f2 = (v) => (Math.round(v * 100) / 100).toString();
const STANDARD_OPTIONS = Object.keys(KEYWAY.STANDARDS).map((k) => [k, KEYWAY.STANDARDS[k].label]);
const MATERIAL_OPTIONS = Object.keys(KEYWAY.MATERIALS).map((k) => [k, KEYWAY.MATERIALS[k].label]);

function tiles(r, timeShown) {
  const p = r.params, s = r.stats;
  return [
    { id: 'width', label: 'Keyway width', value: f2(p.width), unit: 'mm', key: true },
    { id: 'depth', label: 'Depth from bore', value: f2(p.depth), unit: 'mm' },
    { id: 'over', label: 'Over bore + keyway', value: f2(s.over), unit: 'mm' },
    { id: 'length', label: 'Keyway length', value: f2(p.ends === 'blind' ? p.keyLength : p.hubLength), unit: p.ends === 'blind' ? 'mm, blind' : 'mm, through' },
    { id: 'strokes', label: p.keyways > 1 ? 'Strokes per keyway' : 'Strokes', value: String(s.strokes) },
    { id: 'stroke', label: 'Stroke length', value: f2(s.strokeLen), unit: 'mm' },
    { id: 'doc', label: 'Depth per stroke', value: s.step.toFixed(3), unit: 'mm' },
    { id: 'feed', label: 'Stroke feed', value: String(p.strokeFeed), unit: 'mm/min' },
    { id: 'volume', label: 'Material removed', value: s.volume < 1000 ? s.volume.toFixed(0) : (s.volume / 1000).toFixed(2), unit: s.volume < 1000 ? 'mm³' : 'cm³' },
    { id: 'time', label: 'Estimated run time', value: duration(s.minutes), pressed: timeShown, controls: 'timecalc' }
  ];
}

function sizeInfo(values) {
  const st = values.standard, bore = Number(values.boreDia);
  if (st === 'custom') return 'Custom size: width and depth as entered.';
  const s = KEYWAY.sizeFor(st, bore);
  if (!s) return 'This bore is outside the ' + KEYWAY.STANDARDS[st].label + ' table; enter the width and depth by hand.';
  return KEYWAY.STANDARDS[st].label + ' for bores ' + s.range + ': key ' + s.width + ' × ' + s.height + ', hub depth ' + s.depth + ' mm.';
}

const setup = (
  <>
    <ol>
      <li>Set Z zero on the face of the hub and X zero on the centre line.</li>
      <li>Hold the hub so its back stands clear of the chuck face for a through keyway (the tool runs out past it).</li>
      <li>Mount the slotting tool on a bar in the tool post, edge facing you (+X), square to the bore and exactly at centre height. Touch it off with the centre of its edge on Z and X.</li>
      <li>Turn the chuck so the keyway position faces the tool, then lock the spindle. It must not turn while the program runs.</li>
    </ol>
    <p>Each stroke steps out a little in front of the face, feeds the tool into the bore toward the chuck, pulls it back clear of the cut and returns. For more than one keyway the program stops so the chuck can be turned by hand.</p>
  </>
);

export default function App() {
  return (
    <LathePage op={KEYWAY} params={params} id="lathe-keyway" shapeKey="ends"
      heading={(values, edit) => (
        <>
          <select name="standard" className="title-select" aria-label="Key standard" title="Key standard"
            value={values.standard} onChange={(e) => edit('standard', e.target.value)}>
            {STANDARD_OPTIONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select> keyway
        </>
      )}
      about="Slots an internal keyway in a bore on the lathe, with the spindle locked: a slotting tool strokes into the bore on Z, stepping out a little each stroke and pulling clear on the way back. Standard key sizes or any width and depth."
      setup={setup}
      fields={(ctx) => (
        <>
          <Section title="Keyway" names={['boreDia', 'width', 'depth', 'hubLength', 'ends', 'keyLength', 'stockDia', 'keyways']}>
            <Num name="boreDia" label="Bore diameter" unit="mm" min="0" step="0.5" />
            <Num name="width" label="Keyway width" unit="mm" min="0" step="0.1" />
            <Num name="depth" label="Depth from bore" unit="mm, t2" min="0" step="0.1" />
            <Num name="hubLength" label="Hub length" unit="mm" min="0" step="1" />
            <Sel name="ends" label="Keyway" options={[['through', 'Through the hub'], ['blind', 'Blind (stops short)']]} />
            <Num name="keyLength" label="Keyway length" unit="mm" shape="blind" min="0" step="1" />
            <Num name="stockDia" label="Hub outside dia" unit="mm" min="0" step="1" />
            <Num name="keyways" label="Number of keyways" min="1" max="8" step="1" />
            <p className="hint">{sizeInfo(ctx.values)} The depth is measured from the bore wall on the keyway centre line.</p>
          </Section>
          <Section title="Tool" names={['toolWidth', 'headDepth', 'reach']}>
            <Num name="toolWidth" label="Cutting edge width" unit="mm" min="0" step="0.1" />
            <Num name="headDepth" label="Head, edge to back" unit="mm" min="0" step="0.5" />
            <Num name="reach" label="Edge to holder" unit="mm" min="0" step="1" />
            <p className="hint">The edge must be as wide as the keyway: a lathe cannot step the tool sideways.</p>
          </Section>
          <Section title="Cutting" names={['material', 'docAuto', 'doc', 'springStrokes', 'strokeFeed', 'returnRapid', 'returnFeed', 'relief', 'sideFeed', 'overtravel', 'clearance']}>
            <Sel name="material" label="Material" options={MATERIAL_OPTIONS} />
            <Check name="docAuto">Set the depth per stroke from the material</Check>
            <Num name="doc" label="Depth per stroke" unit="mm" min="0" step="0.01" disabled={!!(ctx.result && ctx.result.params.docAuto)} />
            <Num name="springStrokes" label="Spring strokes" min="0" max="10" step="1" />
            <Num name="strokeFeed" label="Cutting stroke feed" unit="mm/min" min="0" step="100" />
            <Check name="returnRapid">Return at rapid</Check>
            <Num name="returnFeed" label="Return feed" unit="mm/min" min="0" step="100" disabled={!!ctx.values.returnRapid} />
            <Num name="relief" label="Pull back before return" unit="mm" min="0" step="0.05" />
            <Num name="sideFeed" label="Feed in and out" unit="mm/min" min="0" step="50" />
            <Num name="overtravel" label="Overtravel past the hub" unit="mm" shape="through" min="0" step="0.5" />
            <Num name="clearance" label="Clearance in front" unit="mm" min="0" step="0.5" />
            <p className="hint">Spring strokes repeat the full depth to clean up what the tool sprang away from.</p>
          </Section>
          <Section title="Program" names={['wcs', 'toolChange', 'toolNumber', 'coolant']}>
            <Sel name="wcs" label="Work offset" options={[['', 'None'], ...['G54', 'G55', 'G56', 'G57', 'G58', 'G59'].map((w) => [w, w])]} />
            <Check name="toolChange">Tool change (T, M6, G43)</Check>
            <Num name="toolNumber" label="Tool number" min="1" max="99" step="1" />
            <Sel name="coolant" label="Coolant" options={[['off', 'Off'], ['flood', 'Flood (M8)'], ['mist', 'Mist (M7)']]} />
          </Section>
        </>
      )}
      tiles={tiles}
      timeRows={[['cut', 'Cutting strokes'], ['move', 'Stepping in and pulling back']]}
      timeNote="The spindle does not turn, so feeds are in mm/min."
    />
  );
}
