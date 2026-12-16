/**
 * Recurring tasks. Only one occurrence of a series is open at a time.
 * Completing it creates the next, dated by {@link dueAfterCompletion}. An
 * open occurrence whose later dates have also passed (you were away) is moved
 * to the latest of them by {@link catchUp}: the missed ones are not listed,
 * and marking the latest done covers them all.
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
import type { IsoDate, Recurrence } from "./types";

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
      if (!days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) {
        return "Weekdays are numbers 1 (Monday) to 7 (Sunday).";
      }
      return null;
    }
    case "monthly":
      if (
        !Number.isInteger(r.day) ||
        (r.day as number) < 1 ||
        (r.day as number) > 31
      ) {
        return "Monthly recurrence needs a day from 1 to 31.";
      }
      if (
        r.months !== undefined &&
        (!Number.isInteger(r.months) ||
          (r.months as number) < 1 ||
          (r.months as number) > 12)
      ) {
        return "Monthly recurrence repeats every 1 to 12 months.";
      }
      return null;
    case "every_n_days":
      return Number.isInteger(r.n) &&
        (r.n as number) >= 1 &&
        (r.n as number) <= 366
        ? null
        : "Every-N-days recurrence needs n from 1 to 366.";
    default:
      return "Recurrence kind must be daily, weekly, monthly or every_n_days.";
  }
}

/** A canonical copy: weekdays sorted and unique; `months` only when over 1. */
export function normalizeRecurrence(r: Recurrence): Recurrence {
  if (r.kind === "weekly") {
    return {
      kind: "weekly",
      weekdays: [...new Set(r.weekdays)].sort((a, b) => a - b),
    };
  }
  if (r.kind === "monthly") {
    const months = monthStep(r);
    return months > 1
      ? { kind: "monthly", day: r.day, months }
      : { kind: "monthly", day: r.day };
  }
  return { ...r };
}

/** How many months a monthly rule steps: 1 unless `months` says more. */
function monthStep(rule: { months?: number }): number {
  return rule.months && rule.months > 1 ? rule.months : 1;
}

/** The first date strictly after `from` on which the rule falls. */
export function nextOccurrence(rule: Recurrence, from: IsoDate): IsoDate {
  switch (rule.kind) {
    case "daily":
      return addDays(from, 1);
    case "every_n_days":
      return addDays(from, Math.max(1, rule.n));
    case "weekly": {
      const days = new Set(rule.weekdays);
      for (let i = 1; i <= 7; i++) {
        const d = addDays(from, i);
        if (days.has(isoWeekday(d))) return d;
      }
      return addDays(from, 7);
    }
    case "monthly": {
      const { year, month, day } = dateParts(from);
      const thisMonth = makeDate(
        year,
        month,
        Math.min(rule.day, daysInMonth(year, month)),
      );
      if (day < dateParts(thisMonth).day) return thisMonth;
      const next = addMonths(makeDate(year, month, 1), monthStep(rule));
      const n = dateParts(next);
      return makeDate(
        n.year,
        n.month,
        Math.min(rule.day, daysInMonth(n.year, n.month)),
      );
    }
  }
}

/**
 * When the occurrence after one due `due` (or, undated, completed `today`)
 * falls: the rule's next date, but never before today.
 */
export function dueAfterCompletion(
  rule: Recurrence,
  due: IsoDate | null,
  today: IsoDate,
): IsoDate {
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
 * simply overdue); else the latest date on or before `today`, with the
 * missed dates it replaces.
 */
export function catchUp(
  rule: Recurrence,
  due: IsoDate,
  today: IsoDate,
): CatchUp | null {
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

/**
 * "Every day", "Weekly on Mon, Thu", "Monthly on day 15", "Every 3 months on
 * day 8", "Every 3 days".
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
    case "every_n_days":
      return rule.n === 1 ? "Every day" : `Every ${rule.n} days`;
  }
}
