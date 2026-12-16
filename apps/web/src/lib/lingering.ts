/**
 * Tasks marked done on this page. A list keeps such a row where it was,
 * checked, instead of dropping it on the next refetch. What happens next
 * follows the `doneTasks` setting:
 *
 * - `countdown` (default): the row counts down the set seconds (5 unless
 *   changed) from the moment it was marked done, with a shrinking highlight
 *   and the seconds left, then collapses over the set hide time (LEAVE_MS
 *   unless changed; 0 = gone at once) and is gone. Hovering does not pause it: the
 *   pointer is on the row right after the click.
 * - `untilTomorrow`: the row stays until the app's day changes.
 *
 * Reopening a lingering task stops its clock and keeps the row in place, as
 * an open task, until the list's own data has it back (REOPENED_MS at most).
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { TaskView } from "@taskbook/contracts";
import type { DoneTasksSettings, ID, IsoDate } from "@taskbook/core";
import { useAppData } from "./appData";

/** How long a row takes to collapse unless Settings say otherwise. */
export const LEAVE_MS = 2_000;
export const REOPENED_MS = 5_000;

export type LingerPhase =
  /** Done, counting down to `endsAt`. */
  | "counting"
  /** Collapsing: removed `leaveMs` later. */
  | "leaving"
  /** Done, kept until the day changes. */
  | "kept"
  /** Reopened: shown as an open task until the list's data has it. */
  | "reopened";

export interface Lingering {
  /** The task as completing (or reopening) returned it. */
  task: TaskView;
  phase: LingerPhase;
  /** `counting`: when the row starts to leave, in epoch ms. */
  endsAt: number | null;
  /** `counting`: the whole countdown, in ms. */
  durationMs: number;
  /** How long collapsing takes, in ms; 0 = the row goes at once. */
  leaveMs: number;
  /** The app's day it was marked done on. */
  day: IsoDate;
}

let entries: ReadonlyMap<ID, Lingering> = new Map();
const timers = new Map<ID, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
/** What each list showed last, so a list mounted again puts rows back. */
const shown = new Map<string, readonly TaskView[]>();

function set(next: Map<ID, Lingering>): void {
  entries = next;
  for (const l of listeners) l();
}

function put(id: ID, e: Lingering): void {
  set(new Map(entries).set(id, e));
}

function clearTimer(id: ID): void {
  const t = timers.get(id);
  if (t !== undefined) clearTimeout(t);
  timers.delete(id);
}

function after(id: ID, ms: number, fn: () => void): void {
  clearTimer(id);
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms),
  );
}

function leave(id: ID): void {
  const e = entries.get(id);
  if (!e || e.phase !== "counting") return;
  if (e.leaveMs <= 0) return forget(id);
  put(id, { ...e, phase: "leaving", endsAt: null });
  after(id, e.leaveMs, () => forget(id));
}

export const lingering = {
  /** A task this page just marked done: keep it in its lists for a while. */
  add(
    task: TaskView,
    done: Pick<DoneTasksSettings, "mode" | "seconds"> &
      Partial<Pick<DoneTasksSettings, "hideSeconds">>,
    today: IsoDate,
  ): void {
    const durationMs = done.seconds * 1000;
    const leaveMs =
      done.hideSeconds === undefined ? LEAVE_MS : done.hideSeconds * 1000;
    if (done.mode === "untilTomorrow") {
      clearTimer(task.id);
      put(task.id, {
        task,
        phase: "kept",
        endsAt: null,
        durationMs,
        leaveMs,
        day: today,
      });
      return;
    }
    put(task.id, {
      task,
      phase: "counting",
      endsAt: Date.now() + durationMs,
      durationMs,
      leaveMs,
      day: today,
    });
    after(task.id, durationMs, () => leave(task.id));
  },

  /**
   * Reopening (or another open status) was asked for: stop the clock and
   * keep the row in place. Pass the task once the host returns it.
   */
  reopen(id: ID, task?: TaskView): void {
    const e = entries.get(id);
    if (!e) return;
    put(id, { ...e, task: task ?? e.task, phase: "reopened", endsAt: null });
    after(id, REOPENED_MS, () => forget(id));
  },

  /** The app's day is `today`: rows kept from an earlier day go. */
  newDay(today: IsoDate): void {
    const stale = [...entries.values()].filter((e) => e.day < today);
    if (!stale.length) return;
    const next = new Map(entries);
    for (const e of stale) {
      clearTimer(e.task.id);
      next.delete(e.task.id);
    }
    set(next);
  },

  /** Deleted, or reopening failed: the list's own data decides again. */
  forget,

  get(id: ID): Lingering | undefined {
    return entries.get(id);
  },

  /** Tests: drop everything. */
  reset(): void {
    for (const id of [...timers.keys()]) clearTimer(id);
    shown.clear();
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

/** Drops rows kept from an earlier day once the app's day changes. */
export function useLingeringDay(today: IsoDate): void {
  useEffect(() => lingering.newDay(today), [today]);
}

/** Whole seconds left before a counting row leaves (at least 1). */
export function secondsLeft(endsAt: number, now = Date.now()): number {
  return Math.max(1, Math.ceil((endsAt - now) / 1000));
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

/**
 * A list's tasks with its just-completed ones kept in place. `key` names
 * the list, so the rows come back when it is shown again (another page and
 * back).
 */
export function useWithLingering(
  tasks: readonly TaskView[],
  key?: string,
): TaskView[] {
  const live = useLingeringEntries();
  useLingeringDay(useAppData().today);
  const previous = useRef<readonly TaskView[] | null>(null);
  previous.current ??= (key !== undefined && shown.get(key)) || [];
  const merged = useMemo(
    () => mergeLingering(tasks, previous.current ?? [], live),
    [tasks, live],
  );
  previous.current = merged;
  if (key !== undefined) shown.set(key, merged);
  return merged;
}
