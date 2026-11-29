import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FormContext } from '../components/tool/Fields.jsx';
import { catalog, insertParts, downAngleOf, grooveParts, grooveHolder } from './inserts.js';
import { toolShape } from './cutting.js';

/*
 * The tool setting as a picker with a picture of each tool: the insert in its holder (or boring bar)
 * as the top view draws it, Z to the right and X down, with the cut surface beside the tip. A native
 * select cannot show pictures, so this is a button and a list over the page, worked by mouse or keys.
 * side: 1 turning tools, -1 boring bars (inserts.js); kind 'groove': the grooving and parting inserts,
 * in outside (1) or inside (-1) holders.
 */

// the picture: holder and insert, cropped to the business end
export function ToolIcon({ id, side, kind = 'turn', w = 52, h = 38 }) {
  const t = catalog(kind, side)[id];
  const parts = kind === 'groove'
    ? (t ? grooveParts(t, 'left', side) : { outline: toolShape('blade', { w: 2.5, h: 14, side }), insert: null })
    : t ? insertParts(t, t.r, side, Math.max(t.minBar || 10, 10))
      : { outline: side < 0 ? toolShape('bore', { bar: 10 }) : toolShape('turn', { down: 30 }), insert: null };
  // cropped a little past the insert: the bar's length, the shank's height
  const insR = parts.insert ? Math.max(...parts.insert.map((q) => Math.abs(q[1]))) : 12;
  const reach = kind === 'groove' ? insR + 6 : side < 0 ? 22 : insR + 4;
  const clip = (pts) => pts.map(([z, r]) => [Math.min(z, reach), side < 0 ? Math.max(r, -reach) : Math.min(r, reach)]);
  const out = clip(parts.outline), ins = parts.insert ? clip(parts.insert) : null;
  const zs = out.map((q) => q[0]).concat([-6]), rs = out.map((q) => q[1]).concat([0]);
  const pad = 2, x0 = Math.min(...zs) - pad, x1 = Math.max(...zs) + pad, y0 = Math.min(...rs) - pad, y1 = Math.max(...rs) + pad;
  const pts = (a) => a.map(([z, r]) => z.toFixed(2) + ',' + r.toFixed(2)).join(' ');
  const sw = Math.max(x1 - x0, y1 - y0) / 60;
  return (
    <svg className="tool-icon" width={w} height={h} viewBox={x0 + ' ' + y0 + ' ' + (x1 - x0) + ' ' + (y1 - y0)} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {/* the cut surface the tip runs along, and the face it turns up */}
      <path d={'M' + x0 + ' 0H0'} className="tool-icon-work" strokeWidth={sw * 1.4} />
      <polygon points={pts(out)} className="tool-icon-holder" strokeWidth={sw} />
      {ins && <polygon points={pts(ins)} className="tool-icon-insert" strokeWidth={sw} />}
      <circle cx="0" cy="0" r={sw * 2} className="tool-icon-tip" />
    </svg>
  );
}

function describe(id, side, kind) {
  const t = catalog(kind, side)[id];
  if (kind === 'groove') {
    if (!t) return { title: 'Other blade', sub: 'Type in the blade width' };
    return { title: t.code + ' · ' + grooveHolder(side), sub: t.w + ' mm wide, R' + t.r + ' corners, ' + (side < 0 ? 'bores from about Ø' + t.minBore : 'reaches about ' + t.reach + ' mm') };
  }
  if (!t) return { title: side < 0 ? 'Other boring bar' : 'HSS or other tool', sub: 'Type in the nose radius and trailing edge' };
  if (t.groove) return { title: t.code + ' · MGEHR', sub: 'grooving, ' + t.w + ' mm wide, R' + t.r + ', profiles both ways' };
  const d = downAngleOf(t);
  return {
    title: t.code + ' · ' + (side < 0 ? 'S..-' : '') + t.holder,
    sub: t.eps + '° ' + (t.pos ? 'positive' : 'negative') + ', ' + t.kr + '° ' + (side < 0 ? 'bar' : 'holder') + (d > 0 ? ', tapers to ' + d + '°' : ', no taper down')
  };
}

export default function ToolPicker({ name = 'tool', side = 1, kind = 'turn', label = 'Tool' }) {
  const f = useContext(FormContext);
  const ids = Object.keys(catalog(kind, side)).concat(['custom']);
  const value = f.values[name];
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState(null);
  const btn = useRef(null), list = useRef(null);
  const cur = describe(value, side, kind);

  function place() {
    const b = btn.current.getBoundingClientRect(), W = Math.min(300, window.innerWidth - 16);
    const below = window.innerHeight - b.bottom - 8, above = b.top - 8;
    const down = below >= 220 || below >= above;
    setPos({ left: Math.max(8, Math.min(b.right - W, window.innerWidth - W - 8)), width: W, top: down ? b.bottom + 2 : undefined,
      bottom: down ? undefined : window.innerHeight - b.top + 2, maxHeight: Math.max(120, down ? below : above) });
  }
  function show() { place(); setHi(Math.max(0, ids.indexOf(value))); setOpen(true); }
  function pick(id) { setOpen(false); if (id !== value) f.edit(name, id); btn.current && btn.current.focus(); }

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
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((i) => Math.min(ids.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setHi(0); }
    else if (e.key === 'End') { e.preventDefault(); setHi(ids.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(ids[hi]); }
    else if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') e.preventDefault(); setOpen(false); }
  }

  return (
    <div className="tool-pick-row">
      <span id={'lbl-' + name}>{label}</span>
      <button type="button" ref={btn} className="tool-pick" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={'lbl-' + name + ' val-' + name}
        title={cur.title + ' — ' + cur.sub} onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}>
        <ToolIcon id={value} side={side} kind={kind} w={40} h={28} />
        <span id={'val-' + name} className="tool-pick-text">{cur.title.split(' · ')[0]}</span>
      </button>
      {open && pos && createPortal(
        <ul ref={list} className="tool-pick-list" role="listbox" aria-labelledby={'lbl-' + name} style={pos}>
          {ids.map((id, i) => {
            const d = describe(id, side, kind);
            return (
              <li key={id} role="option" aria-selected={id === value} className={(i === hi ? 'hi ' : '') + (id === value ? 'cur' : '')}
                onPointerEnter={() => setHi(i)} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(id)}>
                <ToolIcon id={id} side={side} kind={kind} />
                <span><b>{d.title}</b><small>{d.sub}</small></span>
              </li>
            );
          })}
        </ul>,
        document.body
      )}
    </div>
  );
}
