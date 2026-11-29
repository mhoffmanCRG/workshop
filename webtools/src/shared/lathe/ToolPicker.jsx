import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FormContext } from '../components/tool/Fields.jsx';
import { catalog, downAngleOf, grooveParts, grooveHolder, handParts, handTool, hasNeutral } from './inserts.js';
import { toolShape } from './cutting.js';

/*
 * The tool setting as a picker with a picture of each tool: the insert in its holder (or boring bar)
 * as the top view draws it, Z to the right and X down, with the cut surface beside the tip. A native
 * select cannot show pictures, so this is a button and a list over the page, worked by mouse or keys.
 * side: 1 turning tools, -1 boring bars (inserts.js); kind 'groove': the grooving and parting inserts,
 * in outside (1) or inside (-1) holders.
 *
 * The turning tools and boring bars are in groups (positive inserts, negative inserts, grooving
 * inserts, a tool typed in), so there are two controls: a picture list of the groups (each shown by
 * its first tool) and the picture list of the tools in the chosen one. Both work the one setting; choosing a group picks the tool last used in
 * it, or its first. The grooving and parting inserts are one group, so there the list stands alone.
 *
 * hands (Turning): a third picture list ahead of them, the Hand setting: a right-hand holder (..R),
 * a neutral one (..N, the insert pointing straight in) or a left-hand one (..L). The tool lists and
 * their pictures follow it; with a neutral holder only the inserts that come in one are listed.
 */
const HANDS = [
  ['R', 'Right hand (..R)', 'Cuts toward the chuck; square shoulders, faces'],
  ['N', 'Neutral (..N)', 'Points straight in: follows slopes down and back up, no square shoulders'],
  ['L', 'Left hand (..L)', 'Cuts toward the face, from a relief groove at the chuck end']
];

// [key, label, test(tool)] in the order shown; 'custom' is the tool typed in
function groupsFor(side, kind) {
  if (kind === 'groove') return null;
  return [
    ['pos', 'Positive (..MT)', (t) => t.pos && !t.groove, 'Screw-on inserts with a free-cutting edge: light cuts, small lathes'],
    ['neg', 'Negative (..MG)', (t) => !t.pos && !t.groove, 'Clamped double-sided inserts: strong, need more power'],
    ...(side > 0 ? [['groove', 'Grooving (MGMN)', (t) => !!t.groove, 'Flat-fronted inserts that also turn and profile both ways']] : []),
    ['custom', side < 0 ? 'Other bar' : 'HSS or other', null, 'Type in the nose radius and trailing edge']
  ];
}

// the picture: holder and insert, cropped to the business end; hand 'L' mirrors a turning tool, 'N' puts it in its neutral holder
export function ToolIcon({ id, side, kind = 'turn', hand = 'R', w = 52, h = 38 }) {
  const t = kind === 'groove' ? catalog(kind, side)[id] : handTool(catalog(kind, side)[id], hand, side);
  const flip = (pts) => (hand === 'L' && side > 0 ? pts.map(([z, r]) => [-z, r]) : pts);
  const parts = kind === 'groove'
    ? (t ? grooveParts(t, 'left', side) : { outline: toolShape('blade', { w: 2.5, h: 14, side }), insert: null })
    : t ? handParts(t, t.r, side, Math.max(t.minBar || 10, 10), hand)
      : { outline: side < 0 ? toolShape('bore', { bar: 10 }) : flip(toolShape('turn', { down: 30, neutral: hand === 'N' })), insert: null };
  // cropped a little past the insert: the bar's length, the shank's height
  const insR = parts.insert ? Math.max(...parts.insert.map((q) => Math.abs(q[1]))) : 12;
  const reach = kind === 'groove' ? insR + 6 : side < 0 ? 22 : insR + 4;
  const clip = (pts) => pts.map(([z, r]) => [Math.min(z, reach), side < 0 ? Math.max(r, -reach) : Math.min(r, reach)]);
  const out = clip(parts.outline), ins = parts.insert ? clip(parts.insert) : null;
  const zs = out.map((q) => q[0]).concat([hand === 'L' && side > 0 ? 6 : -6]), rs = out.map((q) => q[1]).concat([0]);
  const pad = 2, x0 = Math.min(...zs) - pad, x1 = Math.max(...zs) + pad, y0 = Math.min(...rs) - pad, y1 = Math.max(...rs) + pad;
  const pts = (a) => a.map(([z, r]) => z.toFixed(2) + ',' + r.toFixed(2)).join(' ');
  const sw = Math.max(x1 - x0, y1 - y0) / 60;
  return (
    <svg className="tool-icon" width={w} height={h} viewBox={x0 + ' ' + y0 + ' ' + (x1 - x0) + ' ' + (y1 - y0)} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {/* the cut surface the tip runs along, and the face it turns up */}
      <path d={hand === 'L' && side > 0 ? 'M' + x1 + ' 0H0' : 'M' + x0 + ' 0H0'} className="tool-icon-work" strokeWidth={sw * 1.4} />
      <polygon points={pts(out)} className="tool-icon-holder" strokeWidth={sw} />
      {ins && <polygon points={pts(ins)} className="tool-icon-insert" strokeWidth={sw} />}
      <circle cx="0" cy="0" r={sw * 2} className="tool-icon-tip" />
    </svg>
  );
}

function describe(id, side, kind, hand = 'R') {
  const t = kind === 'groove' ? catalog(kind, side)[id] : handTool(catalog(kind, side)[id], hand, side);
  if (kind === 'groove') {
    if (!t) return { title: 'Other blade', sub: 'Type in the blade width' };
    return { title: t.code + ' · ' + grooveHolder(side), sub: t.w + ' mm wide, R' + t.r + ' corners, ' + (side < 0 ? 'bores from about Ø' + t.minBore : 'reaches about ' + t.reach + ' mm') };
  }
  if (!t) return { title: side < 0 ? 'Other boring bar' : hand === 'N' ? 'HSS or other, ground neutral' : 'HSS or other tool', sub: hand === 'N' ? 'Type in the nose radius and the edge angle, the same both ways' : 'Type in the nose radius and trailing edge' };
  if (t.groove) return { title: t.code + ' · MGEHR', sub: 'grooving, ' + t.w + ' mm wide, R' + t.r + ', profiles both ways' };
  const d = downAngleOf(t);
  const holder = hand === 'L' && side > 0 ? t.holder.replace(/R$/, 'L') : t.holder;
  if (t.neutral) return { title: t.code + ' · ' + holder, sub: t.eps + '° ' + (t.pos ? 'positive' : 'negative') + ', ' + t.kr + '° neutral, slopes to ' + d + '° both ways' };
  return {
    title: t.code + ' · ' + (side < 0 ? 'S..-' : '') + holder,
    sub: t.eps + '° ' + (t.pos ? 'positive' : 'negative') + ', ' + t.kr + '° ' + (side < 0 ? 'bar' : 'holder') + (d > 0 ? ', tapers to ' + d + '°' : ', no taper down')
  };
}

/*
 * One picture list: a button showing the chosen item and a list over the page, worked by mouse or keys.
 * items: [{ id, title, sub, short, icon(w, h) }]
 */
function PicList({ id, label, items, value, onPick }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState(null);
  const btn = useRef(null), list = useRef(null);
  const cur = items.find((it) => it.id === value) || items[0];

  function place() {
    const b = btn.current.getBoundingClientRect(), W = Math.min(300, window.innerWidth - 16);
    const below = window.innerHeight - b.bottom - 8, above = b.top - 8;
    const down = below >= 220 || below >= above;
    setPos({ left: Math.max(8, Math.min(b.right - W, window.innerWidth - W - 8)), width: W, top: down ? b.bottom + 2 : undefined,
      bottom: down ? undefined : window.innerHeight - b.top + 2, maxHeight: Math.max(120, down ? below : above) });
  }
  function show() { place(); setHi(Math.max(0, items.findIndex((it) => it.id === value))); setOpen(true); }
  function pick(v) { setOpen(false); if (v !== value) onPick(v); btn.current && btn.current.focus(); }

  useLayoutEffect(() => {
    if (!open || !list.current) return;
    const el = list.current.children[hi];
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [open, hi]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!list.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false); };
    const moved = (e) => { if (!list.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', moved);
    document.addEventListener('scroll', moved, true);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('resize', moved); document.removeEventListener('scroll', moved, true); };
  }, [open]);

  function onKey(e) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((i) => Math.min(items.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setHi(0); }
    else if (e.key === 'End') { e.preventDefault(); setHi(items.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(items[hi].id); }
    else if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') e.preventDefault(); setOpen(false); }
  }

  return (
    <div className="tool-pick-row">
      <span id={'lbl-' + id}>{label}</span>
      <button type="button" ref={btn} className="tool-pick" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={'lbl-' + id + ' val-' + id}
        title={cur.title + ' — ' + cur.sub} onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}>
        {cur.icon(40, 28)}
        <span id={'val-' + id} className="tool-pick-text">{cur.short || cur.title}</span>
      </button>
      {open && pos && createPortal(
        <ul ref={list} className="tool-pick-list" role="listbox" aria-labelledby={'lbl-' + id} style={pos}>
          {items.map((it, i) => (
            <li key={it.id} role="option" aria-selected={it.id === value} className={(i === hi ? 'hi ' : '') + (it.id === value ? 'cur' : '')}
              onPointerEnter={() => setHi(i)} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(it.id)}>
              {it.icon(52, 38)}
              <span><b>{it.title}</b><small>{it.sub}</small></span>
            </li>
          ))}
        </ul>,
        document.body
      )}
    </div>
  );
}

export default function ToolPicker({ name = 'tool', side = 1, kind = 'turn', label = 'Tool', hands = false }) {
  const f = useContext(FormContext);
  const all = catalog(kind, side), hand = hands && side > 0 && kind !== 'groove' ? f.values.hand || 'R' : 'R';
  // with a neutral holder: only the tools that come in one, and only the groups that have any
  const usable = (id) => hand !== 'N' || hasNeutral(id, side);
  const groups = groupsFor(side, kind) && groupsFor(side, kind).filter((g) => g[0] === 'custom' || Object.keys(all).some((id) => usable(id) && g[2](all[id])));
  const value = f.values[name];
  const groupOf = (id) => (!groups ? null : !all[id] ? 'custom' : (groups.find((g) => g[2] && g[2](all[id])) || groups[0])[0]);
  const inGroup = (g) => (g === 'custom' ? ['custom'] : Object.keys(all).filter((id) => usable(id) && groupOf(id) === g));
  const group = groupOf(value);
  const ids = groups ? inGroup(group) : Object.keys(all).concat(['custom']);
  // the tool last used in each group, so going to another group and back keeps it
  const lastIn = useRef({});
  if (group) lastIn.current[group] = value;
  function pickGroup(g) {
    const mine = inGroup(g);
    f.edit(name, mine.indexOf(lastIn.current[g]) >= 0 ? lastIn.current[g] : mine[0]);
  }
  const toolItem = (id) => {
    const d = describe(id, side, kind, hand);
    return { id, title: d.title, sub: d.sub, short: d.title.split(' · ')[0], icon: (w, h) => <ToolIcon id={id} side={side} kind={kind} hand={hand} w={w} h={h} /> };
  };
  // each hand shown with the chosen tool in it, or (one with no neutral holder) a DCMT
  const handShown = (k) => (k !== 'N' || hasNeutral(value, side) ? value : 'dcmt07');
  return (
    <>
      {hands && side > 0 && kind !== 'groove' && (
        <PicList id="hand" label="Hand" value={hand} onPick={(k) => f.edit('hand', k)}
          items={HANDS.map(([k, title, sub]) => ({ id: k, title, sub, short: title.split(' (')[0], icon: (w, h) => <ToolIcon id={handShown(k)} side={side} kind={kind} hand={k} w={w} h={h} /> }))} />
      )}
      {groups && (
        <PicList id={name + '-group'} label={side < 0 ? 'Bar type' : 'Tool type'} value={group} onPick={pickGroup}
          items={groups.map(([k, title, , sub]) => {
            const first = inGroup(k)[0];        // a group is shown by its first tool
            return { id: k, title, sub, icon: (w, h) => <ToolIcon id={first} side={side} kind={kind} hand={hand} w={w} h={h} /> };
          })} />
      )}
      {group !== 'custom' && <PicList id={name} label={label} value={value} onPick={(id) => f.edit(name, id)} items={ids.map(toolItem)} />}
    </>
  );
}
