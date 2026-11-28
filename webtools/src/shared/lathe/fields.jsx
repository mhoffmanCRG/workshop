import { useContext, useEffect, useRef, useState } from 'react';
import { Num, Sel, Check, Section, FormContext } from '../components/tool/Fields.jsx';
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

export function StepsTable({ name = 'steps', side = 1, shape }) {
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
      return cur.concat([{ d: isFinite(from) && from > 0 ? String(from + side * 4) : '', taper: '', L: last.L || '10' }]);
    });
  }

  // where each step ends, and which rows break the rule on diameters
  let z = 0, prev = null;
  const info = rows.map((r) => {
    const d = Number(r.d), t = r.taper.trim() ? Number(r.taper) : d, L = Number(r.L);
    const okNums = r.d.trim() !== '' && r.L.trim() !== '' && isFinite(d) && isFinite(t) && L > 0;
    if (okNums) z -= L;
    // a sudden drop is an undercut; inside, the bore may not widen going deeper at all
    const bad = okNums && ((prev !== null && side * (d - prev) < -1e-9) || (side < 0 && side * (t - d) < -1e-9));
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
        {side > 0 ? 'A step may not start smaller than the last one ended; to get smaller toward the chuck, taper down (Taper to smaller), no steeper than the tool\u2019s trailing edge clears.'
          : 'Each diameter must be the same or smaller than the one before.'}
        {info.some((q) => q.bad) ? ' Rows in red break that rule.' : ''}
      </p>
    </div>
  );
}
