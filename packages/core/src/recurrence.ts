/**
 * Recurring tasks. Only one occurrence of a series is open at a time.
 * Completing it creates the next, dated by {@link dueAfterCompletion}. An
 * open occurrence whose later dates have also passed (you were away) is moved
 * to the latest of them by {@link catchUp}: the missed ones are not listed,
 * and marking the latest done covers them all.
 *
 * Calendar rules (daily, weekly, monthly on a day / an Nth weekday / the
 * last day, every N days) step from the previous due date. An `after_done`
 * rule steps from the day the occurrence was completed instead, so it never
 * has missed dates to catch up.
 */
import {
  addDays,
  addMonths,
  dateParts,
  daysInMonth,
  isoWeekday,
  makeDate,
  WEEKDAY_NAMES,
} from "./dates";
import type { IsoDate, MonthWeek, Recurrence, RepeatUnit } from "./types";

/** The weeks of the month a `monthly_weekday` rule may name. */
export const MONTH_WEEKS: readonly MonthWeek[] = [1, 2, 3, 4, -1];
/** The steps an `after_done` rule may take, with their largest count. */
export const REPEAT_UNITS: Readonly<Record<RepeatUnit, number>> = {
  day: 366,
  week: 52,
  month: 12,
};

const isWhole = (v: unknown, min: number, max: number): boolean =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** `months`, when given, is a whole number from 1 to 12. */
function monthsProblem(r: Record<string, unknown>): string | null {
  return r.months === undefined || isWhole(r.months, 1, 12)
    ? null
    : "Monthly recurrence repeats every 1 to 12 months.";
}

/** Null when the rule is well-formed, else what is wrong. */
export function validateRecurrence(value: unknown): string | null {
  if (typeof value !== "object" || value === null)
    return "Recurrence must be an object.";
  const r = value as Record<string, unknown>;
  switch (r.kind) {
    case "daily":
      return null;
    case "weekly": {
      const days = r.weekdays;
      if (!Array.isArray(days) || days.length === 0) {
        return "Weekly recurrence needs weekdays (1 = Monday ... 7 = Sunday).";
      }
      if (!days.every((d) => isWhole(d, 1, 7))) {
        return "Weekdays are numbers 1 (Monday) to 7 (Sunday).";
      }
      return null;
    }
    case "monthly":
      if (!isWhole(r.day, 1, 31)) {
        return "Monthly recurrence needs a day from 1 to 31.";
      }
      return monthsProblem(r);
    case "monthly_weekday":
      if (!isWhole(r.weekday, 1, 7)) {
        return "Monthly-on-a-weekday recurrence needs a weekday from 1 (Monday) to 7 (Sunday).";
      }
      if (!MONTH_WEEKS.includes(r.nth as MonthWeek)) {
        return "Monthly-on-a-weekday recurrence needs nth: 1 to 4, or -1 for the last.";
      }
      return monthsProblem(r);
    case "monthly_last_day":
      return monthsProblem(r);
    case "every_n_days":
      return isWhole(r.n, 1, 366)
        ? null
        : "Every-N-days recurrence needs n from 1 to 366.";
    case "after_done": {
      const unit = r.unit as RepeatUnit;
      if (!Object.hasOwn(REPEAT_UNITS, unit)) {
        return "After-done recurrence needs a unit: day, week or month.";
      }
      return isWhole(r.n, 1, REPEAT_UNITS[unit])
        ? null
        : `After-done recurrence needs n from 1 to ${REPEAT_UNITS[unit]} ${unit}s.`;
    }
    default:
      return "Recurrence kind must be daily, weekly, monthly, monthly_weekday, monthly_last_day, every_n_days or after_done.";
  }
}

/** A canonical copy: weekdays sorted and unique; `months` only when over 1. */
export function normalizeRecurrence(r: Recurrence): Recurrence {
  switch (r.kind) {
    case "weekly":
      return {
        kind: "weekly",
        weekdays: [...new Set(r.weekdays)].sort((a, b) => a - b),
      };
    case "monthly":
      return withMonths({ kind: "monthly", day: r.day }, r);
    case "monthly_weekday":
      return withMonths(
        { kind: "monthly_weekday", weekday: r.weekday, nth: r.nth },
        r,
      );
    case "monthly_last_day":
      return withMonths({ kind: "monthly_last_day" }, r);
    case "after_done":
      return { kind: "after_done", n: r.n, unit: r.unit };
    default:
      return { ...r };
  }
}

function withMonths<T extends Recurrence>(
  base: T,
  rule: { months?: number },
): T {
  const months = monthStep(rule);
  return months > 1 ? { ...base, months } : base;
}

/** How many months a monthly rule steps: 1 unless `months` says more. */
function monthStep(rule: { months?: number }): number {
  return rule.months && rule.months > 1 ? rule.months : 1;
}

/** The rules that fall once in each month they step to. */
type MonthRule = Extract<
  Recurrence,
  { kind: "monthly" | "monthly_weekday" | "monthly_last_day" }
>;

/** The day of `year`-`month` on which a monthly rule falls. */
function dayInMonth(rule: MonthRule, year: number, month: number): IsoDate {
  const last = daysInMonth(year, month);
  switch (rule.kind) {
    case "monthly":
      return makeDate(year, month, Math.min(rule.day, last));
    case "monthly_last_day":
      return makeDate(year, month, last);
    case "monthly_weekday": {
      if (rule.nth === -1) {
        const lastDate = makeDate(year, month, last);
        const back = (isoWeekday(lastDate) - rule.weekday + 7) % 7;
        return makeDate(year, month, last - back);
      }
      const first = makeDate(year, month, 1);
      const ahead = (rule.weekday - isoWeekday(first) + 7) % 7;
      return makeDate(year, month, 1 + ahead + (rule.nth - 1) * 7);
    }
  }
}

/** `from` plus `n` days, weeks or months (a month's day clamped). */
function addUnits(from: IsoDate, n: number, unit: RepeatUnit): IsoDate {
  if (unit === "month") return addMonths(from, n);
  return addDays(from, unit === "week" ? n * 7 : n);
}

/**
 * The first date strictly after `from` on which the rule falls. A monthly
 * rule takes this month's date when it is still ahead, else steps its
 * months from `from`'s month. An `after_done` rule counts from `from`.
 */
export function nextOccurrence(rule: Recurrence, from: IsoDate): IsoDate {
  switch (rule.kind) {
    case "daily":
      return addDays(from, 1);
    case "every_n_days":
      return addDays(from, Math.max(1, rule.n));
    case "after_done":
      return addUnits(from, Math.max(1, rule.n), rule.unit);
    case "weekly": {
      const days = new Set(rule.weekdays);
      for (let i = 1; i <= 7; i++) {
        const d = addDays(from, i);
        if (days.has(isoWeekday(d))) return d;
      }
      return addDays(from, 7);
    }
    case "monthly":
    case "monthly_weekday":
    case "monthly_last_day": {
      const { year, month } = dateParts(from);
      const thisMonth = dayInMonth(rule, year, month);
      if (from < thisMonth) return thisMonth;
      const n = dateParts(addMonths(makeDate(year, month, 1), monthStep(rule)));
      return dayInMonth(rule, n.year, n.month);
    }
    default:
      // A kind this build does not know (a newer backup): a day on, so a
      // caller stepping through dates always moves forward.
      return addDays(from, 1);
  }
}

/**
 * When the occurrence after one due `due` (or, undated, completed `today`)
 * falls: the rule's next date, but never before today. An `after_done` rule
 * counts from `today`, the day it was completed, whatever the due date; a
 * malformed rule gives tomorrow.
 */
export function dueAfterCompletion(
  rule: Recurrence,
  due: IsoDate | null,
  today: IsoDate,
): IsoDate {
  if (validateRecurrence(rule)) return addDays(today, 1);
  if (rule.kind === "after_done") return nextOccurrence(rule, today);
  let next = nextOccurrence(rule, due ?? today);
  while (next < today) next = nextOccurrence(rule, next);
  return next;
}

/** An open occurrence moved past dates that went by without it being done. */
export interface CatchUp {
  /** The latest date the rule falls on, on or before today. */
  date: IsoDate;
  /** The dates folded into it, oldest first: the old due date and any between. */
  missed: IsoDate[];
}

/**
 * Null while the next date after `due` is still to come (an occurrence is
 * simply overdue), and always for an `after_done` rule (its next date waits
 * for the completion) or a malformed one; else the latest date on or before `today`, with the
 * missed dates it replaces.
 */
export function catchUp(
  rule: Recurrence,
  due: IsoDate,
  today: IsoDate,
): CatchUp | null {
  if (rule.kind === "after_done" || validateRecurrence(rule)) return null;
  const missed: IsoDate[] = [];
  let date = due;
  for (;;) {
    const next = nextOccurrence(rule, date);
    if (next > today) break;
    missed.push(date);
    date = next;
  }
  return missed.length ? { date, missed } : null;
}

/** "1st" ... "4th", "last". */
export function monthWeekName(nth: MonthWeek): string {
  return nth === -1 ? "last" : `${nth}${["st", "nd", "rd", "th"][nth - 1]}`;
}

/**
 * "Every day", "Weekly on Mon, Thu", "Monthly on day 15", "Every 3 months on
 * day 8", "Every 3 days", "Every 2nd Tue", "Every last Fri", "Every 3 months
 * on the last Fri", "Last day of month", "Every 2 weeks after done".
 */
export function describeRecurrence(rule: Recurrence): string {
  switch (rule.kind) {
    case "daily":
      return "Every day";
    case "weekly": {
      const days = [...new Set(rule.weekdays)].sort((a, b) => a - b);
      return `Weekly on ${days.map((d) => WEEKDAY_NAMES[d - 1]).join(", ")}`;
    }
    case "monthly": {
      const months = monthStep(rule);
      return months > 1
        ? `Every ${months} months on day ${rule.day}`
        : `Monthly on day ${rule.day}`;
    }
    case "monthly_weekday": {
      const months = monthStep(rule);
      const day = `${monthWeekName(rule.nth)} ${WEEKDAY_NAMES[rule.weekday - 1]}`;
      return months > 1
        ? `Every ${months} months on the ${day}`
        : `Every ${day}`;
    }
    case "monthly_last_day": {
      const months = monthStep(rule);
      return months > 1
        ? `Every ${months} months on the last day`
        : "Last day of month";
    }
    case "every_n_days":
      return rule.n === 1 ? "Every day" : `Every ${rule.n} days`;
    case "after_done":
      return rule.n === 1
        ? `Every ${rule.unit} after done`
        : `Every ${rule.n} ${rule.unit}s after done`;
    default:
      return "Repeats";
  }
}
