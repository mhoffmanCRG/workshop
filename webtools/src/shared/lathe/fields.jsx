import { Num, Sel, Check, Section } from '../components/tool/Fields.jsx';
import { LATHE_MATERIAL_OPTIONS, INSERTS, speedInfo } from './cutting.js';

/*
 * The tool and spindle section every lathe page shares. ctx is what ToolPage hands the page's fields
 * function: { values, result, ok, last, locked }; locked here means the speeds come from the material.
 *
 * feeds: 'turn' (roughing and finishing feed), 'blade' (one feed, for grooving and parting) or 'none'
 * (threading: the pitch sets the feed). dia(result) is the diameter the suggested speed is for, or
 * info(result) gives the text under the section instead.
 * css: false hides the constant surface speed choice (threading); extra: the names of settings the page
 * adds as children, so "Set to default" covers them too.
 */
export function LatheToolSection({ ctx, feeds = 'turn', dia, info, css = true, nose = true, extra = [], children }) {
  const names = [...extra, 'material', 'insert', 'speedAuto', 'spindleMode', 'rpm', 'surfaceSpeed', 'maxRpm', 'feedRough', 'feedFinish', 'noseRadius'];
  const r = ctx.ok ? ctx.result : ctx.last;
  const isCss = css && ctx.values.spindleMode === 'css';
  return (
    <Section title="Tool and spindle" names={names}>
      {children}
      {nose && <Num name="noseRadius" label="Nose radius" unit="mm" min="0" step="0.1" />}
      <Sel name="material" label="Material" options={LATHE_MATERIAL_OPTIONS} />
      <Sel name="insert" label="Tool" options={Object.keys(INSERTS).map((k) => [k, INSERTS[k].label])} />
      <Check name="speedAuto">Set the speed{feeds !== 'none' ? ' and feeds' : ''} from the material</Check>
      {css && <Sel name="spindleMode" label="Spindle" options={[['rpm', 'Constant speed (G97)'], ['css', 'Constant surface speed (G96)']]} />}
      {!isCss && <Num name="rpm" label="Spindle speed" unit="rpm" min="0" step="10" disabled={ctx.locked} />}
      {isCss && <Num name="surfaceSpeed" label="Surface speed" unit="m/min" min="0" step="5" disabled={ctx.locked} />}
      <Num name="maxRpm" label="Spindle speed limit" unit="rpm" min="0" step="50" />
      {feeds === 'turn' && <Num name="feedRough" label="Roughing feed" unit="mm/rev" min="0" step="0.01" disabled={ctx.locked} />}
      {feeds === 'turn' && <Num name="feedFinish" label="Finishing feed" unit="mm/rev" min="0" step="0.01" disabled={ctx.locked} />}
      {feeds === 'blade' && <Num name="feedRough" label="Feed" unit="mm/rev" min="0" step="0.005" disabled={ctx.locked} />}
      <p className="hint">{r && r.gcode ? (info ? info(r) : speedInfo(r, dia(r))) : ''}</p>
    </Section>
  );
}
