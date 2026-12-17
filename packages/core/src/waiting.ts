/**
 * Waiting on someone: who a `waiting` task waits on, since when, and the
 * follow-up ("nudge") rules. Pure; the store applies them on every write.
 *
 * Rules:
 *  - Setting `waitingOn` to a person makes the task `waiting` (unless the
 *    same change sets another status, which the store refuses).
 *  - Entering `waiting` stamps `waitingSince` with now; staying waiting
 *    keeps it, so changing the person keeps the date.
 *  - Leaving `waiting` (any other status, done included) clears both.
 *  - `waiting` without a person is allowed: `waitingOn` stays null.
 *  - The due date is the follow-up date: a nudge moves it on by
 *    {@link NUDGE_WORKING_DAYS} working days.
 */
import { isSomeday } from "./someday";
import { addDays, diffDays, isWeekend, warsawToday } from "./dates";
import { postponeBase } from "./postpone";
import type { ID, Instant, IsoDate, Task, TaskStatus } from "./types";

export type WaitingFields = Pick<Task, "status" | "waitingOn" | "waitingSince">;

export interface WaitingPatch {
  status?: TaskStatus;
  /** A person id, or null to clear. Absent = keep. */
  waitingOn?: ID | null;
}

/** The status, person and since-time a task has after `patch`. */
export function applyWaiting(
  task: WaitingFields,
  patch: WaitingPatch,
  now: Instant,
): WaitingFields {
  const status =
    patch.waitingOn && patch.status === undefined
      ? "waiting"
      : (patch.status ?? task.status);
  if (status !== "waiting")
    return { status, waitingOn: null, waitingSince: null };
  const waitingOn =
    patch.waitingOn !== undefined ? patch.waitingOn : task.waitingOn;
  const stillWaiting = task.status === "waiting" && task.waitingSince;
  return {
    status,
    waitingOn: waitingOn ?? null,
    waitingSince: stillWaiting ? task.waitingSince : now,
  };
}

/** Whole days a task has been waiting (0 on the day it started), or null. */
export function waitingDays(
  since: Instant | null,
  today: IsoDate,
): number | null {
  if (!since) return null;
  const at = new Date(since);
  if (Number.isNaN(at.getTime())) return null;
  return Math.max(0, diffDays(warsawToday(at), today));
}

/** `n` working days (Monday to Friday) after `date`. */
export function addWorkingDays(date: IsoDate, n: number): IsoDate {
  let d = date;
  let left = Math.max(0, Math.trunc(n));
  while (left > 0) {
    d = addDays(d, 1);
    if (!isWeekend(d)) left--;
  }
  return d;
}

/** How far a nudge moves the follow-up date. */
export const NUDGE_WORKING_DAYS = 2;
/** The comment a nudge leaves on the task. */
export const NUDGE_COMMENT = "Nudged";

/**
 * The follow-up date after a nudge: {@link NUDGE_WORKING_DAYS} working days
 * from the later of the due date and today (as postponing counts), so an
 * overdue task lands in the future and weekends are skipped.
 */
export function nudgeDate(due: IsoDate | null, today: IsoDate): IsoDate {
  return addWorkingDays(postponeBase(due, today), NUDGE_WORKING_DAYS);
}

/** A waiting task whose follow-up date is today or past: time to nudge. */
export function canNudge(
  task: Pick<Task, "status" | "dueDate"> & { someday?: boolean },
  today: IsoDate,
): boolean {
  // A task parked in Someday is not due, so there is nothing to follow up.
  return (
    task.status === "waiting" &&
    !isSomeday(task) &&
    !!task.dueDate &&
    task.dueDate <= today
  );
}

export interface WaitingGroup<T> {
  /** The person waited on, or null for tasks waiting on nobody named. */
  personId: ID | null;
  tasks: T[];
}

/**
 * Waiting tasks grouped by the person they wait on, groups in the order of
 * `nameOf` (case-insensitive), the group without a person last. Tasks keep
 * their order within a group. `personOf` picks a task's group (default its
 * `waitingOn`), e.g. to keep a just-completed task where it was.
 */
export function groupWaiting<T extends Pick<Task, "waitingOn">>(
  tasks: readonly T[],
  nameOf: (id: ID) => string,
  personOf: (task: T) => ID | null = (t) => t.waitingOn ?? null,
): WaitingGroup<T>[] {
  const groups = new Map<ID | null, T[]>();
  for (const t of tasks) {
    const key = personOf(t);
    const list = groups.get(key) ?? [];
    list.push(t);
    groups.set(key, list);
  }
  const named = [...groups.entries()]
    .filter(([id]) => id !== null)
    .sort(([a], [b]) =>
      nameOf(a!).localeCompare(nameOf(b!), undefined, { sensitivity: "base" }),
    )
    .map(([personId, list]) => ({ personId, tasks: list }));
  const none = groups.get(null);
  return none ? [...named, { personId: null, tasks: none }] : named;
}
