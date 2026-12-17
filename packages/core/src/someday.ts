/**
 * Someday / Maybe: parking a task without losing it.
 *
 * A parked task (`Task.someday`) keeps its due date but is left out of
 * everything about what is due: Today, Upcoming, the Overdue group, project
 * calendars, notifications and digests, project counts and next deadline,
 * stage spans and the timeline, and the 1:1 "worth raising" lists. It shows
 * in the Someday view and at the bottom of its project's list.
 *
 * Rules (the store keeps them):
 *  - "Schedule" brings it back with a date (today by default); any change of
 *    its due date does too.
 *  - Parking a task parks its open subtasks; scheduling it brings its parked
 *    subtasks back, none due before it. A new subtask of a parked task is
 *    parked too.
 *  - A parked repeating task is not caught up; its next occurrence (after it
 *    is completed) is not parked.
 *  - Quick add: `someday` / `kiedyś` / `kiedys` as the last word parks the
 *    new task ({@link findSomedayWord}).
 *  - On the first Monday of each month, at the digest time, a
 *    `someday_review` notification says how many tasks wait in Someday.
 */
import { dateParts, makeDate, isoWeekday, addDays } from "./dates";
import type { IsoDate, Notification } from "./types";

/** What rows and the quick-add preview call a parked task. */
export const SOMEDAY_LABEL = "Someday";

/** The web app's Someday view. */
export const SOMEDAY_PATH = "/someday";

/** A task parked in Someday. Tolerates records from before the flag. */
export function isSomeday(task: { someday?: boolean | null }): boolean {
  return task.someday === true;
}

/* -------------------------------- quick add ------------------------------- */

const SOMEDAY_WORD =
  /(?<![\p{L}\p{N}_#/@-])(someday|kiedy[sś])(?![\p{L}\p{N}])/giu;

/**
 * The quick-add `someday` word (English, or Polish `kiedyś` / `kiedys`, any
 * case) when it is the last word of `text`: only whitespace, or characters
 * in `ignore` (masks the parser leaves behind), may follow it. Elsewhere it
 * is part of the title ("Someday report"). Null when there is none.
 */
export function findSomedayWord(
  text: string,
  ignore = "",
): { start: number; end: number } | null {
  let last: RegExpExecArray | null = null;
  for (const m of text.matchAll(SOMEDAY_WORD)) last = m;
  if (!last) return null;
  const end = last.index + last[0].length;
  for (const c of text.slice(end)) {
    if (!/\s/u.test(c) && !ignore.includes(c)) return null;
  }
  return { start: last.index, end };
}

/* ------------------------------ monthly nudge ----------------------------- */

/** The first Monday of the month `date` falls in. */
export function firstMondayOfMonth(date: IsoDate): IsoDate {
  const { year, month } = dateParts(date);
  const first = makeDate(year, month, 1);
  return addDays(first, (8 - isoWeekday(first)) % 7);
}

/** Whether `date` is the day of the monthly Someday review. */
export function isSomedayReviewDay(date: IsoDate): boolean {
  return firstMondayOfMonth(date) === date;
}

/** The review notification's title, for `n` parked tasks. */
export function somedayReviewTitle(n: number): string {
  return `${n === 1 ? "1 task" : `${n} tasks`} in Someday - worth a look?`;
}

/**
 * Where clicking a notification without a task goes in the web app, or
 * null when it just brings the window up.
 */
export function notificationPath(
  n: Pick<Notification, "kind" | "taskId">,
): string | null {
  if (n.taskId) return null;
  return n.kind === "someday_review" ? SOMEDAY_PATH : null;
}
