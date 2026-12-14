/**
 * Calendar arithmetic on `YYYY-MM-DD` strings, and conversion between
 * instants and Europe/Warsaw wall-clock time.
 *
 * Calendar dates are plain strings and all arithmetic on them is done in UTC
 * on midnight, so daylight-saving changes can never shift a day. Only the two
 * boundary functions ({@link warsawParts}, {@link warsawToInstant}) know about
 * the time zone, through `Intl` (part of ECMAScript, so core stays free of
 * Node and the DOM).
 */
import type { ClockTime, IsoDate, LocalDateTime } from "./types";

export const TIME_ZONE = "Europe/Warsaw";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const LOCAL_DT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;

/** A real calendar date in YYYY-MM-DD form (no 2026-02-30). */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** `HH:MM`, 00:00 to 23:59. */
export function isClockTime(value: unknown): value is ClockTime {
  return typeof value === "string" && CLOCK.test(value);
}

/** `YYYY-MM-DDTHH:MM` with a real date and time. */
export function isLocalDateTime(value: unknown): value is LocalDateTime {
  if (typeof value !== "string") return false;
  const m = LOCAL_DT.exec(value);
  return !!m && isIsoDate(m[1]) && isClockTime(m[2]);
}

export function splitLocalDateTime(value: LocalDateTime): {
  date: IsoDate;
  time: ClockTime;
} {
  return { date: value.slice(0, 10), time: value.slice(11, 16) };
}

/** Pad a clock time like `9:5` -> `09:05`; null when not a valid time. */
export function normalizeClockTime(value: string): ClockTime | null {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(value.trim());
  if (!m) return null;
  const t = `${m[1].padStart(2, "0")}:${m[2]}`;
  return isClockTime(t) ? t : null;
}

function toUtc(date: IsoDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

function fromUtc(d: Date): IsoDate {
  return d.toISOString().slice(0, 10);
}

export function makeDate(year: number, month: number, day: number): IsoDate {
  return fromUtc(new Date(Date.UTC(year, month - 1, day)));
}

export function dateParts(date: IsoDate): {
  year: number;
  month: number;
  day: number;
} {
  return {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
  };
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function diffDays(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Same day N months later, clamped to the month's last day. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const { year, month, day } = dateParts(date);
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return makeDate(y, m, Math.min(day, daysInMonth(y, m)));
}

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(date: IsoDate): number {
  const w = toUtc(date).getUTCDay();
  return w === 0 ? 7 : w;
}

export function isWeekend(date: IsoDate): boolean {
  return isoWeekday(date) >= 6;
}

/** The next date after `date` (1 to 7 days later) that falls on `weekday`. */
export function nextWeekday(date: IsoDate, weekday: number): IsoDate {
  const delta = (weekday - isoWeekday(date) + 7) % 7;
  return addDays(date, delta === 0 ? 7 : delta);
}

/** The Monday after `date` (always 1 to 7 days later). */
export function nextMonday(date: IsoDate): IsoDate {
  return nextWeekday(date, 1);
}

/** Saturday/Sunday -> the following Monday; other days unchanged. */
export function skipWeekendForward(date: IsoDate): IsoDate {
  const w = isoWeekday(date);
  return w === 6 ? addDays(date, 2) : w === 7 ? addDays(date, 1) : date;
}

/** Saturday/Sunday -> the preceding Friday; other days unchanged. */
export function skipWeekendBackward(date: IsoDate): IsoDate {
  const w = isoWeekday(date);
  return w === 6 ? addDays(date, -1) : w === 7 ? addDays(date, -2) : date;
}

export function compareDates(a: IsoDate, b: IsoDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/* ------------------------------ time zone -------------------------------- */

const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** The Warsaw calendar date and clock time of an instant. */
export function warsawParts(instant: Date): {
  date: IsoDate;
  time: ClockTime;
  seconds: number;
} {
  const parts: Record<string, string> = {};
  for (const p of formatter.formatToParts(instant)) parts[p.type] = p.value;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    seconds: Number(parts.second),
  };
}

/** Today in Warsaw. */
export function warsawToday(now: Date): IsoDate {
  return warsawParts(now).date;
}

/**
 * The instant at which Warsaw clocks show `date` `time`. In the spring-forward
 * gap (02:00-03:00 on the last Sunday of March) no instant shows that time and
 * the result is one hour later on the wall clock; in the autumn overlap it is
 * the first occurrence.
 */
export function warsawToInstant(date: IsoDate, time: ClockTime): Date {
  const wall = Date.parse(`${date}T${time}:00Z`);
  // Warsaw is UTC+2 in summer and UTC+1 in winter; take the one that
  // round-trips, trying +2 first so an ambiguous time resolves to the earlier.
  for (const offset of [120, 60]) {
    const c = new Date(wall - offset * 60_000);
    const back = warsawParts(c);
    if (back.date === date && back.time === time) return c;
  }
  return new Date(wall - 60 * 60_000);
}

/** A Warsaw `YYYY-MM-DDTHH:MM` as an instant. */
export function localDateTimeToInstant(value: LocalDateTime): Date {
  const { date, time } = splitLocalDateTime(value);
  return warsawToInstant(date, time);
}

/** Short English weekday names, Monday first. */
export const WEEKDAY_NAMES = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
] as const;
