import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePageMessagesState, openPageMessages } from '../pageMessages.js';
import { WarnIcon } from '../buttonIcons.jsx';
import './MessagesPanel.css';

/** "2 errors, 1 warning" */
export function messagesSummary(ne, nw) {
  const parts = [];
  if (ne) parts.push(ne + (ne === 1 ? ' error' : ' errors'));
  if (nw) parts.push(nw + (nw === 1 ? ' warning' : ' warnings'));
  return parts.join(', ') || 'No warnings';
}

/**
 * The warnings indicator for the browser panel: an icon with the count, red for errors, amber for
 * warnings, greyed out when there are none. Clicking it opens the list. (In the AXIS Tools tab the
 * toolbar has the same indicator, web_tab.py.)
 */
export function MessagesIndicator() {
  const s = usePageMessagesState();
  const ne = s.errors.length, nw = s.warnings.length;
  const cls = ne ? ' bad' : nw ? ' warn' : '';
  const summary = messagesSummary(ne, nw);
  return (
    <button type="button" className={'mh-btn mh-msgs' + cls} disabled={!ne && !nw} aria-expanded={s.open}
      aria-label={summary} title={ne || nw ? summary + '\nClick to show them' : summary}
      onClick={(e) => { e.stopPropagation(); openPageMessages(); }}>
      <WarnIcon />{ne + nw > 0 && <span className="mh-count">{ne + nw}</span>}
    </button>
  );
}

/**
 * The list of the page's errors and warnings, under the machine panel. Opened from the indicator
 * (browser panel or AXIS toolbar); closes on a click outside, Escape, or the indicator again.
 * shared/mount.jsx puts it on every page.
 */
export default function MessagesPanel() {
  const s = usePageMessagesState();
  const box = useRef(null);
  const [left, setLeft] = useState(null);
  // under the indicator in the browser panel; in the AXIS Tools tab (indicator in the GTK toolbar) at the left
  useLayoutEffect(() => {
    if (!s.open) return;
    const ind = document.querySelector('.mh-msgs'), w = box.current ? box.current.offsetWidth : 0;
    setLeft(ind ? Math.max(12, Math.min(ind.getBoundingClientRect().left, window.innerWidth - w - 12)) : null);
  }, [s.open]);
  useEffect(() => {
    if (!s.open) return undefined;
    const away = (e) => {
      if (e.target.closest && e.target.closest('.mh-msgs')) return;      // the indicator toggles it itself
      if (box.current && !box.current.contains(e.target)) openPageMessages(false);
    };
    const esc = (e) => { if (e.key === 'Escape') openPageMessages(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    box.current && box.current.focus();
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [s.open]);
  if (!s.open) return null;
  return (
    <div className="messages-panel" ref={box} role="dialog" aria-label="Errors and warnings" tabIndex={-1}
      style={left !== null ? { left: left + 'px' } : undefined}>
      <div className="messages-panel-head">
        <strong>{messagesSummary(s.errors.length, s.warnings.length)}</strong>
        <button type="button" className="messages-panel-close" aria-label="Close" title="Close" onClick={() => openPageMessages(false)}>×</button>
      </div>
      <div className="messages-panel-list" aria-live="polite">
        {s.errors.map((t, i) => <p key={'e' + i} className="mp-msg error">{t}</p>)}
        {s.warnings.map((t, i) => <p key={'w' + i} className="mp-msg warn">{t}</p>)}
      </div>
    </div>
  );
}
