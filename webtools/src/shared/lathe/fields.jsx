import { useContext, useEffect, useRef, useState } from 'react';
import { Num, Sel, Check, Section, FormContext } from '../components/tool/Fields.jsx';
import { LATHE_MATERIAL_OPTIONS, INSERTS, speedInfo } from './cutting.js';
import { catalog, toolNote, grooveHolder, handTool } from './inserts.js';
import ToolPicker from './ToolPicker.jsx';

/*
 * The tool and spindle section every lathe page shares. ctx is what ToolPage hands the page's fields
 * function: { values, result, ok, last, locked }; locked here means the speeds come from the material.
 *
 * feeds: 'turn' (roughing and finishing feed), 'blade' (one feed, for grooving and parting) or 'none'
 * (threading: the pitch sets the feed). dia(result) is the diameter the suggested speed is for, or
 * info(result) gives the text under the section instead.
 * css: false hides the constant surface speed choice (threading); extra: the names of settings the page
 * adds as children, so "Set to default" covers them too.
 * tools: 1 (turning) or -1 (boring) shows the indexable tool select (inserts.js); a tool from it sets
 * the nose radius choices and is carbide. custom: children shown only for the "type in" tool (the
 * trailing edge angle). hands: the Hand setting (right, neutral or left holder) as a picture list
 * ahead of the tool, for Turning.
 */
export function LatheToolSection({ ctx, feeds = 'turn', dia, info, css = true, nose = true, extra = [], tools = 0, kind = 'turn', taper = true, hands = false, custom, children }) {
  const names = [...extra, ...(tools ? ['tool'] : []), 'material', 'insert', 'speedAuto', 'spindleMode', 'rpm', 'surfaceSpeed', 'maxRpm', 'feedRough', 'feedFinish', 'noseRadius'];
  const r = ctx.ok ? ctx.result : ctx.last;
  const isCss = css && ctx.values.spindleMode === 'css';
  const tool = tools ? (kind === 'groove' ? catalog(kind, tools)[ctx.values.tool] : handTool(catalog(kind, tools)[ctx.values.tool], ctx.values.hand, tools)) : null;
  const groove = kind === 'groove';
  const radii = tool && !groove ? tool.radii.map(String) : [];
  const nr = String(ctx.values.noseRadius);
  return (
    <Section title="Tool and spindle" names={names}>
      {tools !== 0 && <ToolPicker side={tools} kind={kind} hands={hands} label={groove ? 'Insert' : tools < 0 ? 'Boring bar' : 'Tool'} />}
      {tool && <p className="hint">{groove
        ? tool.code + ' carbide insert, ' + tool.w + ' mm wide with R' + tool.r + ' corners, in an ' + grooveHolder(tools) + ' holder. ' +
          (tools < 0 ? 'The bar fits bores from about Ø' + tool.minBore + '.' : 'The blade reaches about ' + tool.reach + ' mm deep (parts up to about Ø' + 2 * tool.reach + ').')
        : (tools > 0 && ctx.values.hand === 'L' ? toolNote(tool, tools, taper).replace(/down toward the chuck/g, 'getting bigger toward the chuck').replace('drop toward the chuck', 'step up toward the chuck') : toolNote(tool, tools, taper))}</p>}
      {children}
      {!tool && custom}
      {nose && tool && !groove && <Sel name="noseRadius" label="Nose radius" options={(radii.indexOf(nr) === -1 ? [nr].concat(radii) : radii).map((v) => [v, tool.groove ? 'R' + v + ' mm' : 'R' + v + ' mm (' + tool.code.split(' ')[1] + String(Math.round(Number(v) * 10)).padStart(2, '0') + ')'])} />}
      {nose && !tool && <Num name="noseRadius" label="Nose radius" unit="mm" min="0" step="0.1" />}
      <Sel name="material" label="Material" options={LATHE_MATERIAL_OPTIONS} />
      {!tool && <Sel name="insert" label={tools ? 'Tool material' : 'Tool'} options={Object.keys(INSERTS).map((k) => [k, INSERTS[k].label])} />}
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

/*
 * The steps of Turning and Boring as a table: one row per step from the face, each a diameter, an
 * optional diameter at its far end (a taper) and a length, with where it ends. The setting itself
 * stays text ("16 10; 20 15; 20 24 12", read by contour.js parseSteps), so saved settings still load;
 * a box left empty is written as "?" so the generator can say which one is missing.
 * side: 1 outside (diameters grow toward the chuck), -1 inside (the bore narrows going deeper).
 */
function rowsOf(text) {
  const rows = String(text || '').split(/[;\n]+/).map((t) => t.trim()).filter(Boolean).map((t) => {
    const w = t.split(/[\s,x×*]+/i).filter(Boolean).map((v) => (v === '?' ? '' : v));
    return w.length >= 3 ? { d: w[0], taper: w[1], L: w[2] } : { d: w[0] || '', taper: '', L: w[1] || '' };
  });
  return rows.length ? rows : [{ d: '', taper: '', L: '' }];
}
function textOf(rows) {
  return rows.map((r) => {
    const d = r.d.trim() || '?', L = r.L.trim() || '?', t = r.taper.trim();
    return t ? d + ' ' + t + ' ' + L : d + ' ' + L;
  }).join('; ');
}

export function StepsTable({ name = 'steps', side = 1, shape, maxDown = 0, maxUp = 90, hand = 'R' }) {
  // a left-hand tool cuts from the chuck end toward the face: the rules on diameters turn round
  const rule = hand === 'L' ? -side : side;
  const f = useContext(FormContext);
  const text = f.values[name] ?? '';
  const [rows, setRows] = useState(() => rowsOf(text));
  const rowsRef = useRef(rows);      // the latest rows, so quick edits never build on stale ones
  // settings changed from outside (Set to default, reset): show them
  useEffect(() => {
    if (textOf(rowsRef.current) !== text) { rowsRef.current = rowsOf(text); setRows(rowsRef.current); }
  }, [text]);
  const hidden = shape ? shape.split(' ').indexOf(f.shape) === -1 : false;

  function change(fn) { const next = fn(rowsRef.current); rowsRef.current = next; setRows(next); f.edit(name, textOf(next)); }
  const set = (i, k, v) => change((cur) => cur.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const remove = (i) => change((cur) => (cur.length > 1 ? cur.filter((_, j) => j !== i) : [{ d: '', taper: '', L: '' }]));
  function addRow() {
    change((cur) => {
      const last = cur[cur.length - 1] || { d: '', taper: '', L: '' };
      const from = Number(last.taper || last.d);
      return cur.concat([{ d: isFinite(from) && from > 0 ? String(Math.max(1, from + rule * 4)) : '', taper: '', L: last.L || '10' }]);
    });
  }

  // where each step ends, and which rows break the rule on diameters
  let z = 0, prev = null;
  const info = rows.map((r) => {
    const d = Number(r.d), t = r.taper.trim() ? Number(r.taper) : d, L = Number(r.L);
    const okNums = r.d.trim() !== '' && r.L.trim() !== '' && isFinite(d) && isFinite(t) && L > 0;
    if (okNums) z -= L;
    // a sudden drop is an undercut; a taper down may be no steeper than the tool follows
    const fall = rule * (d - t) / 2, ang = fall > 1e-9 && L > 0 ? Math.atan2(fall, L) * 180 / Math.PI : 0;
    // a neutral tool (maxUp under 90): no square shoulder up, and a taper up no steeper than it follows
    const rise = -rule * (d - t) / 2, angUp = rise > 1e-9 && L > 0 ? Math.atan2(rise, L) * 180 / Math.PI : 0;
    const bad = okNums && ((prev !== null && rule * (d - prev) < -1e-9 && maxDown < 90) || ang > maxDown + 1e-6 ||
      (maxUp < 90 && ((prev !== null && rule * (d - prev) > 1e-9) || angUp > maxUp + 1e-6)));
    if (okNums) prev = t;
    return { z: okNums ? z : null, bad, missing: !okNums };
  });

  return (
    <div className="steps-table" hidden={hidden}>
      <table>
        <thead>
          <tr><th>#</th><th>Diameter</th><th title="Leave empty for a straight step">Taper to</th><th>Length</th><th>Ends at</th><th /></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={info[i].bad ? 'bad' : ''}>
              <td className="n">{i + 1}</td>
              <td><input type="number" min="0" step="0.1" aria-label={'Step ' + (i + 1) + ' diameter'} value={r.d} onChange={(e) => set(i, 'd', e.target.value)} /></td>
              <td><input type="number" min="0" step="0.1" placeholder="—" aria-label={'Step ' + (i + 1) + ' taper to diameter (empty = straight)'} value={r.taper} onChange={(e) => set(i, 'taper', e.target.value)} /></td>
              <td><input type="number" min="0" step="0.5" aria-label={'Step ' + (i + 1) + ' length'} value={r.L} onChange={(e) => set(i, 'L', e.target.value)} /></td>
              <td className="z">{info[i].z !== null ? 'Z' + (Math.round(info[i].z * 100) / 100) : ''}</td>
              <td><button type="button" className="quiet step-remove" title={'Remove step ' + (i + 1)} aria-label={'Remove step ' + (i + 1)} onClick={() => remove(i)}>×</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="quiet step-add" onClick={addRow}>+ Add a step</button>
      <p className="hint">
        Steps run from the face toward the {side > 0 ? 'chuck' : 'bottom of the bore'}, each starting where the last ended. Diameters in mm; leave &ldquo;Taper to&rdquo; empty for a straight step.{' '}
        {hand === 'L' ? 'With a left-hand tool a step may not start bigger than the last one ended; to get bigger toward the chuck, taper up (Taper to bigger)'
          : side > 0 ? 'A step may not start smaller than the last one ended; to get smaller toward the chuck, taper down (Taper to smaller)'
          : 'A step may not start bigger than the last one ended; to get wider deeper in, taper (Taper to bigger)'}
        {maxDown >= 90 ? '; with this grooving insert a step may also go straight ' + (hand === 'L' ? 'up' : 'down') + ', cut by its other corner.' : maxDown > 0 ? ', no steeper than ' + Math.round(maxDown) + '\u00b0 (what the tool\u2019s trailing edge clears).' : '; this tool cannot follow a taper that way.'}
        {maxUp < 90 ? ' A neutral tool cannot cut a square shoulder: to get bigger toward the chuck, taper up (Taper to bigger) no steeper than ' + Math.round(maxUp * 10) / 10 + '\u00b0; the end of the cut climbs to the stock at that slope.' : ''}
        {info.some((q) => q.bad) ? ' Rows in red break ' + (maxUp < 90 ? 'these rules.' : 'that rule.') : ''}
      </p>
    </div>
  );
}
