/**
 * Focus sessions: a timer on one task (25 or 50 minutes, or any length up
 * to {@link FOCUS_MAX_MINUTES}). One runs at a time; the host keeps it and
 * ends it when its time is up. The arithmetic here works on instants
 * (milliseconds), so pausing and resuming add up without any calendar
 * maths.
 */
import type { ID, Instant } from "./types";

/** The lengths offered in the UI; Settings picks the default of them. */
export const FOCUS_LENGTHS = [25, 50] as const;
export type FocusLength = (typeof FOCUS_LENGTHS)[number];
export const FOCUS_MIN_MINUTES = 1;
export const FOCUS_MAX_MINUTES = 240;
/** What "+5 min" adds. */
export const FOCUS_EXTEND_MINUTES = 5;
/** A session stopped before this many seconds is dropped, not logged. */
export const FOCUS_MIN_LOGGED_SECONDS = 60;
/** The menu-bar title's task title is cut to about this many characters. */
export const FOCUS_SHORT_TITLE = 20;

/** One stored session (the backup's `focusSessions` hold ended ones). */
export interface FocusSession {
  id: ID;
  taskId: ID;
  startedAt: Instant;
  /** Null while it runs or is paused: that is the active session. */
  endedAt: Instant | null;
  /** Seconds focused before the running stretch; the total once ended. */
  seconds: number;
  plannedMinutes: number;
  /** Start of the running stretch; null while paused or ended. */
  resumedAt: Instant | null;
  /** When it was paused; null while running or ended. */
  pausedAt: Instant | null;
  /** It ran its whole planned length (not stopped early). */
  completed: boolean;
}

export function isFocusMinutes(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= FOCUS_MIN_MINUTES &&
    value <= FOCUS_MAX_MINUTES
  );
}

type Timing = Pick<
  FocusSession,
  "seconds" | "plannedMinutes" | "resumedAt" | "endedAt"
>;

/** Seconds focused by `nowMs` (whole seconds, never past the plan's end). */
export function focusElapsed(s: Timing, nowMs: number): number {
  const running =
    s.resumedAt && !s.endedAt
      ? Math.max(0, Math.floor((nowMs - Date.parse(s.resumedAt)) / 1000))
      : 0;
  return Math.min(s.plannedMinutes * 60, s.seconds + running);
}

/** Seconds left of the plan by `nowMs`. */
export function focusRemaining(s: Timing, nowMs: number): number {
  return Math.max(0, s.plannedMinutes * 60 - focusElapsed(s, nowMs));
}

/** When a running session's time runs out (ms); null while paused or ended. */
export function focusEndsAt(s: Timing): number | null {
  if (!s.resumedAt || s.endedAt) return null;
  return Date.parse(s.resumedAt) + (s.plannedMinutes * 60 - s.seconds) * 1000;
}

/** "25 min", "1 h", "1 h 5 min"; under a minute "under a minute". */
export function focusDurationText(seconds: number): string {
  const minutes = Math.round(Math.max(0, seconds) / 60);
  if (minutes < 1) return "under a minute";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** A countdown: "18:42", "0:05", "1:02:03". */
export function clockText(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** A title cut to `max` characters with "…", on a word when one is close. */
export function shortTitle(title: string, max = FOCUS_SHORT_TITLE): string {
  const t = title.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  const head = space >= max * 0.6 ? cut.slice(0, space) : cut;
  return `${head.trimEnd()}…`;
}
