/**
 * Postponing a task: +N days, +N weeks, next Monday or a chosen date.
 *
 * Relative moves count from the later of the task's due date and today, so
 * "+1 day" on a task that is two weeks overdue lands tomorrow rather than
 * still in the past. Weekend-aware postponing moves a result that lands on
 * Saturday or Sunday to the following Monday (a chosen date is kept as is).
 */
import { addDays, isIsoDate, nextMonday, skipWeekendForward } from "./dates";
import type { IsoDate } from "./types";

export type PostponeBy =
  { days: number } | { weeks: number } | { nextMonday: true } | { to: IsoDate };

export interface PostponeOptions {
  today: IsoDate;
  /** Shift a Saturday/Sunday result to Monday. Default true. */
  weekendAware?: boolean;
}

/** The base for relative moves: the due date, or today if it is earlier. */
export function postponeBase(due: IsoDate | null, today: IsoDate): IsoDate {
  return due && due > today ? due : today;
}

export function postponeDate(
  due: IsoDate | null,
  by: PostponeBy,
  options: PostponeOptions,
): IsoDate {
  const weekendAware = options.weekendAware ?? true;
  if ("to" in by) {
    if (!isIsoDate(by.to)) throw new Error(`Not a date: ${by.to}`);
    return by.to;
  }
  const base = postponeBase(due, options.today);
  let result: IsoDate;
  if ("nextMonday" in by) result = nextMonday(base);
  else if ("weeks" in by) result = addDays(base, Math.trunc(by.weeks) * 7);
  else result = addDays(base, Math.trunc(by.days));
  return weekendAware ? skipWeekendForward(result) : result;
}
