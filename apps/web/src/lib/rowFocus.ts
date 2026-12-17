/**
 * Keyboard focus across task rows and board cards (`[data-task-row]`):
 * J/K and the arrow keys move it, across every list and group on the page.
 *
 * Roving tabindex: once a row has had focus, the rows themselves take one
 * Tab stop, that row (the others take -1; their buttons stay reachable), so
 * Tab leaves the lists and Shift+Tab comes back to the same row. Before
 * that, or once that row is gone, every row is a Tab stop as before.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  type RefObject,
} from "react";

let current: string | null = null;
const listeners = new Set<() => void>();

function setCurrent(id: string | null): void {
  if (current === id) return;
  current = id;
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * The current row as it left the page, noted while its node was still
 * there: where it stood, whether focus was in it, and on which page.
 */
let leaving: {
  id: string;
  index: number;
  hadFocus: boolean;
  path: string;
} | null = null;

/**
 * The current row left the page. If focus went with it (not when the user
 * had already moved on), focus goes to the same task redrawn in another
 * group (S moves it from Today to a later day), else to the row now in its
 * place (the next one, or the last), so J/K carry on from there. Runs as the
 * old row's passive cleanup, after React has updated the page; never across
 * a change of page.
 */
function followRow(id: string): void {
  const left = leaving?.id === id ? leaving : null;
  leaving = null;
  setCurrent(null);
  if (!left?.hadFocus || left.path !== location.pathname) return;
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const all = rows();
  const row =
    all.find((r) => r.dataset.taskId === id) ??
    all[Math.min(left.index, all.length - 1)];
  // Focusing it makes it the current row again.
  if (row) focusRow(row);
}

/** Tab stop and focus tracking for one row (`ref` is the row's node). */
export function useRovingRow(
  id: string,
  ref: RefObject<HTMLElement>,
): {
  tabIndex: 0 | -1;
  onFocus: () => void;
} {
  // Each row re-renders only when its own answer changes.
  const tabIndex = useSyncExternalStore(subscribe, () =>
    current === null || current === id ? 0 : -1,
  );
  // Layout cleanups run before React removes the node: note it then.
  useLayoutEffect(
    () => () => {
      const el = ref.current;
      if (current !== id || !el?.isConnected) return;
      leaving = {
        id,
        index: rows().indexOf(el),
        hadFocus: el.contains(document.activeElement),
        path: location.pathname,
      };
    },
    [id, ref],
  );
  useEffect(
    () => () => {
      if (current === id) followRow(id);
    },
    [id],
  );
  const onFocus = useCallback(() => setCurrent(id), [id]);
  return { tabIndex, onFocus };
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-task-row]")];
}

/** The row `el` sits in (the row itself or a control inside it). */
export function rowOf(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>("[data-task-row]") ?? null;
}

/** Focus a row with the ring showing and bring it into view. */
export function focusRow(row: HTMLElement): void {
  row.focus({ preventScroll: true });
  row.scrollIntoView?.({ block: "nearest" });
}

/**
 * Move focus to the next (1) or previous (-1) row on the page, from the row
 * that has focus. With focus elsewhere it goes back to the row that last had
 * it, else to the open task's row, else to the first (or last) row. Returns
 * false when the page has no rows.
 */
export function moveRowFocus(
  step: 1 | -1,
  openTaskId?: string | null,
): boolean {
  const all = rows();
  if (!all.length) return false;
  const from = rowOf(document.activeElement);
  const at = from ? all.indexOf(from) : -1;
  if (at >= 0) {
    const to = all[at + step];
    if (to) focusRow(to);
    return true;
  }
  const byId = (id: string | null | undefined) =>
    id ? all.find((r) => r.dataset.taskId === id) : undefined;
  const target =
    byId(current) ??
    byId(openTaskId) ??
    (step === 1 ? all[0] : all[all.length - 1]);
  focusRow(target!);
  return true;
}
