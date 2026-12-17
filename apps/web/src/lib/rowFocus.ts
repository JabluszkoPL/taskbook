/**
 * Keyboard focus across task rows and board cards (`[data-task-row]`):
 * J/K and the arrow keys move it, across every list and group on the page.
 *
 * Roving tabindex: once a row has had focus it is the list's one Tab stop
 * (the others take -1), so Tab leaves the lists and Shift+Tab comes back to
 * the same row. Before that, or once that row is gone, every row is a Tab
 * stop as before.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";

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

/** The row that last had focus, if it is still on the page. */
export function currentRowId(): string | null {
  return current;
}

/** For tests: forget the current row. */
export function resetRowFocus(): void {
  setCurrent(null);
}

/**
 * The current row left the page. A change can redraw a task in another
 * group (S moves it from Today to a later day): focus follows it there if
 * focus was lost with the old row. Otherwise the current row is forgotten.
 * Runs as the old row's effect cleanup, after React has updated the page,
 * so the redrawn row is already there.
 */
function followRow(id: string): void {
  setCurrent(null);
  const lost =
    !document.activeElement || document.activeElement === document.body;
  const row = rows().find((r) => r.dataset.taskId === id);
  // Focusing it makes it the current row again.
  if (lost && row) focusRow(row);
}

/** Tab stop and focus tracking for one row. */
export function useRovingRow(id: string): {
  tabIndex: 0 | -1;
  onFocus: () => void;
} {
  // Each row re-renders only when its own answer changes.
  const tabIndex = useSyncExternalStore(subscribe, () =>
    current === null || current === id ? 0 : -1,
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
