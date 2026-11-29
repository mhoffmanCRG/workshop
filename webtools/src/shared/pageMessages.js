/*
 * The page's warnings and errors, for the indicator in the machine panel (the browser panel, or the
 * AXIS Tools tab's toolbar) and the list it opens (shared/components/MessagesPanel.jsx). A page
 * publishes them with usePageMessages(result) (shared/components/tool/Messages.jsx does it).
 */
import { useEffect, useSyncExternalStore } from 'react';

let state = { errors: [], warnings: [], open: false };
const listeners = new Set();

function set(patch) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

export function getPageMessages() { return state; }

export function subscribePageMessages(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Replace the page's messages (lists of text). The list closes when they are all gone. */
export function setPageMessages(errors, warnings) {
  const e = errors || [], w = warnings || [];
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (same(e, state.errors) && same(w, state.warnings)) return;
  set({ errors: e, warnings: w, open: state.open && e.length + w.length > 0 });
}

/** Open or close the list; no argument toggles it. */
export function openPageMessages(open) {
  const want = open === undefined ? !state.open : !!open;
  if (want && !state.errors.length && !state.warnings.length) return;
  if (want !== state.open) set({ open: want });
}

export function usePageMessagesState() {
  return useSyncExternalStore(subscribePageMessages, getPageMessages);
}

/** Publish a result's errors and warnings while the component is mounted. */
export function usePageMessages(result) {
  const errors = result ? result.errors : null, warnings = result ? result.warnings : null;
  useEffect(() => { setPageMessages(errors, warnings); }, [errors, warnings]);
  useEffect(() => () => setPageMessages([], []), []);
}
