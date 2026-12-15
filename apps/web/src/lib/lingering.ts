/**
 * Tasks completed on this page in the last moments. A list keeps such a row
 * where it was, checked, instead of dropping it on the next refetch: the
 * row stays until LINGER_MS pass with the pointer off it (hovering holds
 * it), then fades out over LEAVE_MS.
 */
import { useMemo, useRef, useSyncExternalStore } from "react";
import type { TaskView } from "@taskbook/contracts";
import type { ID } from "@taskbook/core";

export const LINGER_MS = 30_000;
export const LEAVE_MS = 400;

export interface Lingering {
  /** The task as completing returned it. */
  task: TaskView;
  /** Fading out: removed LEAVE_MS later. */
  leaving: boolean;
}

let entries: ReadonlyMap<ID, Lingering> = new Map();
const timers = new Map<ID, ReturnType<typeof setTimeout>>();
const hovered = new Set<ID>();
const listeners = new Set<() => void>();

function set(next: Map<ID, Lingering>): void {
  entries = next;
  for (const l of listeners) l();
}

function clearTimer(id: ID): void {
  const t = timers.get(id);
  if (t !== undefined) clearTimeout(t);
  timers.delete(id);
}

function schedule(id: ID): void {
  clearTimer(id);
  timers.set(
    id,
    setTimeout(() => {
      const e = entries.get(id);
      if (!e) return;
      set(new Map(entries).set(id, { ...e, leaving: true }));
      timers.set(
        id,
        setTimeout(() => forget(id), LEAVE_MS),
      );
    }, LINGER_MS),
  );
}

export const lingering = {
  /** A task this page just completed: keep it in its lists for a while. */
  add(task: TaskView): void {
    set(new Map(entries).set(task.id, { task, leaving: false }));
    if (!hovered.has(task.id)) schedule(task.id);
  },

  /** The pointer entered or left a task row: hold or restart the clock. */
  hover(id: ID, over: boolean): void {
    if (over) hovered.add(id);
    else hovered.delete(id);
    const e = entries.get(id);
    if (!e) return;
    if (over) {
      clearTimer(id);
      if (e.leaving) set(new Map(entries).set(id, { ...e, leaving: false }));
    } else {
      schedule(id);
    }
  },

  /** Reopened or deleted: the list's own data decides again. */
  forget,

  get(id: ID): Lingering | undefined {
    return entries.get(id);
  },

  /** Tests: drop everything. */
  reset(): void {
    for (const id of timers.keys()) clearTimer(id);
    hovered.clear();
    set(new Map());
  },
};

function forget(id: ID): void {
  clearTimer(id);
  if (!entries.has(id)) return;
  const next = new Map(entries);
  next.delete(id);
  set(next);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLingeringEntries(): ReadonlyMap<ID, Lingering> {
  return useSyncExternalStore(
    subscribe,
    () => entries,
    () => entries,
  );
}

export function useLingeringEntry(id: ID): Lingering | undefined {
  return useLingeringEntries().get(id);
}

/**
 * `tasks` plus the lingering tasks this list showed last time and its data
 * no longer has, each back at the place it had. Pure, for tests.
 */
export function mergeLingering(
  tasks: readonly TaskView[],
  previous: readonly TaskView[],
  live: ReadonlyMap<ID, Lingering>,
): TaskView[] {
  const out = [...tasks];
  const ids = new Set(tasks.map((t) => t.id));
  previous.forEach((t, i) => {
    const e = live.get(t.id);
    if (!e || ids.has(t.id)) return;
    out.splice(Math.min(i, out.length), 0, e.task);
  });
  return out;
}

/** A list's tasks with its just-completed ones kept in place. */
export function useWithLingering(tasks: readonly TaskView[]): TaskView[] {
  const live = useLingeringEntries();
  const previous = useRef<readonly TaskView[]>([]);
  const merged = useMemo(
    () => mergeLingering(tasks, previous.current, live),
    [tasks, live],
  );
  previous.current = merged;
  return merged;
}
