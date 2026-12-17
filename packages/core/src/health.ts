/**
 * Project health: one glance at whether an active project is on track.
 * Pure: the store hands in what it already has (stage readiness, overdue,
 * blocked and waiting tasks, the last change) and gets a level and the
 * reasons behind it, each listing its tasks.
 *
 * Rules (the first that matches wins):
 *  - Off track: a stage with its own end date has ended with tasks still
 *    open (readiness `ended`), or {@link HEALTH_OVERDUE_OFF_TRACK} or more
 *    tasks are overdue. A stage whose end is derived from its tasks ends on
 *    its last due date, so "ended with tasks open" there only means its open
 *    tasks are overdue: the overdue reason covers it.
 *  - At risk: a task is overdue, a stage is slipping (readiness
 *    `slipping`), a task has been blocked for more than
 *    {@link HEALTH_BLOCKED_DAYS} days, or a task has been waiting for more
 *    than {@link HEALTH_WAITING_DAYS} days.
 *  - On track: none of these.
 * Separately, a project with no change for {@link HEALTH_QUIET_DAYS} days
 * or more is "quiet": a note beside the level, which it does not change.
 */
import { diffDays, warsawToday } from "./dates";
import type { ReadinessTaskRef, StageReadiness } from "./readiness";
import type { ID, Instant, IsoDate, Stage } from "./types";

/** Overdue tasks that make a project off track. */
export const HEALTH_OVERDUE_OFF_TRACK = 3;
/** A task blocked for more days than this puts a project at risk. */
export const HEALTH_BLOCKED_DAYS = 3;
/** A task waiting for more days than this puts a project at risk. */
export const HEALTH_WAITING_DAYS = 7;
/** No change for this many days (or more) makes a project quiet. */
export const HEALTH_QUIET_DAYS = 14;

export type HealthLevel = "on_track" | "at_risk" | "off_track";

export type HealthReasonKind =
  "stage_ended" | "overdue" | "slipping" | "blocked" | "waiting";

export interface HealthReason {
  kind: HealthReasonKind;
  /** How bad this reason alone is. */
  level: Exclude<HealthLevel, "on_track">;
  /** One short line: "Beta ended 4 days ago, 2 open", "3 tasks overdue". */
  text: string;
  /** The stage it is about (stage_ended, slipping), else null. */
  stageId: ID | null;
  /** The tasks behind it, earliest due first. */
  tasks: ReadinessTaskRef[];
}

export interface ProjectHealth {
  level: HealthLevel;
  /** Off-track reasons first, then at-risk ones; empty when on track. */
  reasons: HealthReason[];
  /** Days since the last change when the project is quiet, else null. */
  quietDays: number | null;
}

/** An open task with the moment something started (blocked, waiting). */
export interface HealthTaskSince extends ReadinessTaskRef {
  since: Instant | null;
}

export interface HealthInputs {
  /**
   * The project's stages: their names, and their own end dates (only a
   * stage with one can be off track for having ended).
   */
  stages: readonly Pick<Stage, "id" | "name" | "endDate">[];
  /** Its stages' readiness (core readiness.ts). */
  readiness: readonly StageReadiness[];
  /** Open tasks due before today (subtasks included). */
  overdue: readonly ReadinessTaskRef[];
  /**
   * Open tasks with an open blocker; `since` is when the oldest link to an
   * open blocker was made.
   */
  blocked: readonly HealthTaskSince[];
  /** Waiting tasks; `since` is when they started waiting. */
  waiting: readonly HealthTaskSince[];
  /** The last change to the project or its tasks, or null for none. */
  lastChangeAt: Instant | null;
}

/** Whole Europe/Warsaw days from an instant to `today` (0 the same day). */
export function daysSince(at: Instant | null, today: IsoDate): number | null {
  if (!at) return null;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, diffDays(warsawToday(d), today));
}

const byDue = (a: ReadinessTaskRef, b: ReadinessTaskRef) =>
  a.dueDate < b.dueDate
    ? -1
    : a.dueDate > b.dueDate
      ? 1
      : a.title.localeCompare(b.title);

const ref = (t: ReadinessTaskRef): ReadinessTaskRef => ({
  id: t.id,
  title: t.title,
  dueDate: t.dueDate,
});

const tasks = (n: number) => (n === 1 ? "1 task" : `${n} tasks`);
const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

/** A project's health on `today`. */
export function projectHealth(
  inputs: HealthInputs,
  today: IsoDate,
): ProjectHealth {
  const stages = new Map(inputs.stages.map((s) => [s.id, s]));
  const ended: HealthReason[] = [];
  const slipping: HealthReason[] = [];
  for (const r of inputs.readiness) {
    const stage = stages.get(r.stageId);
    const name = stage?.name ?? "A stage";
    for (const w of r.warnings) {
      if (w.kind === "ended" && stage?.endDate)
        ended.push({
          kind: "stage_ended",
          level: "off_track",
          text:
            w.days === 1
              ? `${name} ended yesterday, ${w.tasks.length} open`
              : `${name} ended ${days(w.days)} ago, ${w.tasks.length} open`,
          stageId: r.stageId,
          tasks: w.tasks.map(ref),
        });
      else if (w.kind === "slipping")
        slipping.push({
          kind: "slipping",
          level: "at_risk",
          text: `${name} slipping: ${tasks(w.tasks.length)} due after it ends`,
          stageId: r.stageId,
          tasks: w.tasks.map(ref),
        });
    }
  }

  const reasons: HealthReason[] = [...ended];
  const overdue = inputs.overdue.map(ref).sort(byDue);
  if (overdue.length) {
    reasons.push({
      kind: "overdue",
      level:
        overdue.length >= HEALTH_OVERDUE_OFF_TRACK ? "off_track" : "at_risk",
      text: `${tasks(overdue.length)} overdue`,
      stageId: null,
      tasks: overdue,
    });
  }
  reasons.push(...slipping);
  const longer = (list: readonly HealthTaskSince[], limit: number) =>
    list
      .filter((t) => (daysSince(t.since, today) ?? 0) > limit)
      .map(ref)
      .sort(byDue);
  const blocked = longer(inputs.blocked, HEALTH_BLOCKED_DAYS);
  if (blocked.length)
    reasons.push({
      kind: "blocked",
      level: "at_risk",
      text: `${tasks(blocked.length)} blocked for over ${days(HEALTH_BLOCKED_DAYS)}`,
      stageId: null,
      tasks: blocked,
    });
  const waiting = longer(inputs.waiting, HEALTH_WAITING_DAYS);
  if (waiting.length)
    reasons.push({
      kind: "waiting",
      level: "at_risk",
      text: `${tasks(waiting.length)} waiting for over ${days(HEALTH_WAITING_DAYS)}`,
      stageId: null,
      tasks: waiting,
    });
  // Off-track reasons first; the sort is stable, so the order above holds
  // within each level.
  reasons.sort(
    (a, b) =>
      (a.level === "off_track" ? 0 : 1) - (b.level === "off_track" ? 0 : 1),
  );

  const quiet = daysSince(inputs.lastChangeAt, today);
  return {
    level: reasons[0]?.level ?? "on_track",
    reasons,
    quietDays: quiet !== null && quiet >= HEALTH_QUIET_DAYS ? quiet : null,
  };
}

/** "On track", "At risk", "Off track". */
export function healthLabel(level: HealthLevel): string {
  return level === "on_track"
    ? "On track"
    : level === "at_risk"
      ? "At risk"
      : "Off track";
}

/** The tone a level shows in. */
export function healthTone(
  level: HealthLevel,
): "success" | "warning" | "danger" {
  return level === "on_track"
    ? "success"
    : level === "at_risk"
      ? "warning"
      : "danger";
}

/** "Quiet: no changes in 20 days". */
export function quietText(daysQuiet: number): string {
  return `Quiet: no changes in ${days(daysQuiet)}`;
}

/**
 * The health as one line for a tooltip or a model: "At risk: 1 task
 * overdue; Beta slipping: 2 tasks due after it ends. Quiet: no changes in
 * 20 days".
 */
export function healthSummary(h: ProjectHealth): string {
  const head = h.reasons.length
    ? `${healthLabel(h.level)}: ${h.reasons.map((r) => r.text).join("; ")}`
    : healthLabel(h.level);
  return h.quietDays !== null ? `${head}. ${quietText(h.quietDays)}` : head;
}
