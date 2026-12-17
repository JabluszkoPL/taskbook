/**
 * Stage spans for the cross-project timeline, and a project's current stage.
 *
 * A stage's span is the days it runs, inclusive. Its own dates win: a stage
 * with a start and an end runs exactly then. Where a date is missing, the
 * stage's tasks fill it in: the earliest due date of its tasks (open and
 * done; cancelled ones and ones parked in Someday do not count) for the
 * start, the latest for the end.
 * A stage with neither its own dates nor dated tasks has no span (no bar).
 */
import { addDays, addMonths, dateParts, isIsoDate, makeDate } from "./dates";
import { isSomeday } from "./someday";
import type { ID, IsoDate, Stage, TaskStatus } from "./types";

/** The earliest and latest due date of a stage's tasks. */
export interface DateRange {
  min: IsoDate;
  max: IsoDate;
}

/**
 * When a stage runs, inclusive. `startDerived` / `endDerived` say which ends
 * come from task due dates rather than the stage's own dates (the timeline
 * draws those lighter).
 */
export interface StageSpan {
  start: IsoDate;
  end: IsoDate;
  startDerived: boolean;
  endDerived: boolean;
}

/** What {@link taskDateRanges} needs of a task. */
export interface DatedTask {
  stageId: ID | null;
  dueDate: IsoDate | null;
  status: TaskStatus;
  /** Parked in Someday: its date does not count (see someday.ts). */
  someday?: boolean;
}

/**
 * Per stage, the earliest and latest due date of its tasks (not cancelled,
 * not parked in Someday).
 */
export function taskDateRanges(
  tasks: readonly DatedTask[],
): Map<ID, DateRange> {
  const out = new Map<ID, DateRange>();
  for (const t of tasks) {
    if (!t.stageId || !t.dueDate || t.status === "cancelled" || isSomeday(t))
      continue;
    const r = out.get(t.stageId);
    if (!r) out.set(t.stageId, { min: t.dueDate, max: t.dueDate });
    else {
      if (t.dueDate < r.min) r.min = t.dueDate;
      if (t.dueDate > r.max) r.max = t.dueDate;
    }
  }
  return out;
}

/**
 * A stage's span: its own dates where set, the rest from its tasks' due
 * dates (`range`). With only one own date and no tasks the span is that one
 * day; an own date never moves, so a derived end before an own start (or a
 * derived start after an own end) collapses onto the own date.
 */
export function stageSpan(
  stage: Pick<Stage, "startDate" | "endDate">,
  range: DateRange | null | undefined,
): StageSpan | null {
  const ownStart = stage.startDate || null;
  const ownEnd = stage.endDate || null;
  let start = ownStart ?? range?.min ?? ownEnd;
  let end = ownEnd ?? range?.max ?? ownStart;
  if (!start || !end) return null;
  if (start > end) {
    if (ownStart && !ownEnd) end = start;
    else if (ownEnd && !ownStart) start = end;
  }
  return {
    start,
    end,
    startDerived: !ownStart,
    endDerived: !ownEnd,
  };
}

/** Every end of the span comes from task due dates. */
export function isDerivedSpan(span: StageSpan): boolean {
  return span.startDerived && span.endDerived;
}

/** Spans for a project's stages, keyed by stage id (null = no span). */
export function stageSpans(
  stages: readonly Stage[],
  tasks: readonly DatedTask[],
): Map<ID, StageSpan | null> {
  const ranges = taskDateRanges(tasks);
  return new Map(stages.map((s) => [s.id, stageSpan(s, ranges.get(s.id))]));
}

/**
 * The stage running today: its span contains `today`. When several do, the
 * one that started last; on a tie, the later one in stage order (`stages`
 * is in stage order). Null when none does.
 */
export function currentStageId(
  stages: readonly { id: ID; span: StageSpan | null }[],
  today: IsoDate,
): ID | null {
  let best: { id: ID; start: IsoDate } | null = null;
  for (const s of stages) {
    if (!s.span || s.span.start > today || s.span.end < today) continue;
    if (!best || s.span.start >= best.start)
      best = { id: s.id, start: s.span.start };
  }
  return best?.id ?? null;
}

/** The span shares at least one day with `from`..`to` (either open). */
export function spanOverlaps(
  span: StageSpan | null,
  from: IsoDate | null | undefined,
  to: IsoDate | null | undefined,
): boolean {
  if (!span) return false;
  if (from && span.end < from) return false;
  if (to && span.start > to) return false;
  return true;
}

/**
 * Why a stage's own dates are not acceptable, or null. Each must be a real
 * `YYYY-MM-DD` date or null; when both are set, end >= start.
 */
export function checkStageDates(
  start: IsoDate | null,
  end: IsoDate | null,
): string | null {
  if (start !== null && !isIsoDate(start))
    return "startDate must be a date as YYYY-MM-DD.";
  if (end !== null && !isIsoDate(end))
    return "endDate must be a date as YYYY-MM-DD.";
  if (start && end && end < start)
    return "A stage's end date can't be before its start date.";
  return null;
}

/** How many months the timeline shows by default. */
export const TIMELINE_MONTHS = 3;

/**
 * The timeline's default range: `months` whole months from the first day of
 * the month before `today`'s (so last month, this month and the next).
 */
export function timelineRange(
  today: IsoDate,
  months: number = TIMELINE_MONTHS,
): { from: IsoDate; to: IsoDate } {
  const { year, month } = dateParts(today);
  const from = addMonths(makeDate(year, month, 1), -1);
  return { from, to: addDays(addMonths(from, months), -1) };
}

/** The same range moved by whole months (`from` is a month's first day). */
export function shiftTimelineRange(
  from: IsoDate,
  byMonths: number,
  months: number = TIMELINE_MONTHS,
): { from: IsoDate; to: IsoDate } {
  const start = addMonths(from, byMonths);
  return { from: start, to: addDays(addMonths(start, months), -1) };
}
