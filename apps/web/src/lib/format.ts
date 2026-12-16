/**
 * How dates, times and statuses read on screen. Calendar dates are Warsaw
 * `YYYY-MM-DD` strings (never `Date` arithmetic); instants are shown in
 * Warsaw time too, so the app reads the same wherever the Mac is.
 */
import {
  TIME_ZONE,
  dateParts,
  diffDays,
  isoWeekday,
  WEEKDAY_NAMES,
  type ClockTime,
  type IsoDate,
  type TaskStatus,
} from "@taskbook/core";

export const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const LONG_WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "15 Dec", or "15 Dec 2027" outside `today`'s year. */
export function shortDate(date: IsoDate, today?: IsoDate): string {
  const { year, month, day } = dateParts(date);
  const base = `${day} ${MONTHS[month - 1]}`;
  return today && dateParts(today).year === year ? base : `${base} ${year}`;
}

/** "Monday, 15 December 2026". */
export function longDate(date: IsoDate): string {
  const { year, month, day } = dateParts(date);
  return `${LONG_WEEKDAYS[isoWeekday(date) - 1]}, ${day} ${MONTH_NAMES[month - 1]} ${year}`;
}

export function weekdayShort(date: IsoDate): string {
  return WEEKDAY_NAMES[isoWeekday(date) - 1];
}

/**
 * A due date as a task row shows it: "Today", "Tomorrow", "Yesterday",
 * "Fri" within the coming week, "3 days ago" for recent overdue, else
 * "15 Dec".
 */
export function dueLabel(date: IsoDate, today: IsoDate): string {
  const d = diffDays(today, date);
  if (d === 0) return "Today";
  if (d === 1) return "Tomorrow";
  if (d === -1) return "Yesterday";
  if (d > 1 && d < 7) return weekdayShort(date);
  if (d < -1 && d > -7) return `${-d} days ago`;
  return shortDate(date, today);
}

export type DueTone = "overdue" | "today" | "soon" | "later";

export function dueTone(date: IsoDate, today: IsoDate): DueTone {
  const d = diffDays(today, date);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  if (d < 7) return "soon";
  return "later";
}

export function dueText(
  date: IsoDate | null,
  time: ClockTime | null,
  today: IsoDate,
): string {
  if (!date) return "";
  return time ? `${dueLabel(date, today)} ${time}` : dueLabel(date, today);
}

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  doing: "Doing",
  waiting: "Waiting",
  done: "Done",
  cancelled: "Cancelled",
};

const instantFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const instantFormatYear = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "14 Dec, 17:05" (with the year when it is not this year). */
export function formatInstant(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.getUTCFullYear() === now.getUTCFullYear()
    ? instantFormat.format(d)
    : instantFormatYear.format(d);
}

/** "just now", "5 min ago", "3 h ago", else the date and time. */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const ms = now.getTime() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return iso;
  if (ms < 60_000) return "just now";
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`;
  if (ms < 12 * 3_600_000) return `${Math.floor(ms / 3_600_000)} h ago`;
  return formatInstant(iso, now);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
