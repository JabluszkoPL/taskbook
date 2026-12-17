/**
 * Stage gate readiness: how far along a stage is and whether it is about to
 * miss its end.
 *
 * Readiness counts a stage's top-level tasks only (subtasks are steps of
 * their parent, which already counts once): done / (open + done), cancelled
 * ones left out. Warnings, each listing the open tasks behind it:
 *  - `ending`: the stage's end (its own end date, or the derived one, see
 *    timeline.ts) is today or within {@link READINESS_WARN_DAYS} days and
 *    tasks are still open;
 *  - `ended`: the end has passed and tasks are still open;
 *  - `slipping`: the stage has its own end date and open tasks are due
 *    after it.
 */
import { diffDays } from "./dates";
import {
  stageSpan,
  taskDateRanges,
  type DatedTask,
  type StageSpan,
} from "./timeline";
import type { ID, IsoDate, Stage, TaskStatus } from "./types";

/** How close (in days) a stage's end must be for the `ending` warning. */
export const READINESS_WARN_DAYS = 3;

/** What readiness needs of a task. */
export interface ReadinessTask extends DatedTask {
  id: ID;
  title: string;
  parentId: ID | null;
  status: TaskStatus;
  dueDate: IsoDate;
}

/** An open task a warning is about. */
export interface ReadinessTaskRef {
  id: ID;
  title: string;
  dueDate: IsoDate;
}

export type StageWarning =
  /** The end is `days` (0..READINESS_WARN_DAYS) days away; `tasks` are open. */
  | { kind: "ending"; days: number; tasks: ReadinessTaskRef[] }
  /** The end was `days` (>= 1) days ago; `tasks` are open. */
  | { kind: "ended"; days: number; tasks: ReadinessTaskRef[] }
  /** Open `tasks` are due after the stage's own end date. */
  | { kind: "slipping"; tasks: ReadinessTaskRef[] };

export type StageWarningKind = StageWarning["kind"];

export interface StageReadiness {
  stageId: ID;
  /** Top-level tasks done. */
  done: number;
  /** Top-level tasks todo, doing or waiting. */
  open: number;
  /** done + open (cancelled ones do not count). */
  total: number;
  /** floor(done / total * 100), so 100 only when all are done; null when total is 0. */
  percent: number | null;
  /** The end of the stage's span (own or derived), or null without one. */
  end: IsoDate | null;
  warnings: StageWarning[];
}

const isOpen = (s: TaskStatus) =>
  s === "todo" || s === "doing" || s === "waiting";

const ref = (t: ReadinessTask): ReadinessTaskRef => ({
  id: t.id,
  title: t.title,
  dueDate: t.dueDate,
});

/** Earliest due first, then title, so warnings list the most urgent first. */
const byDue = (a: ReadinessTaskRef, b: ReadinessTaskRef) =>
  a.dueDate < b.dueDate
    ? -1
    : a.dueDate > b.dueDate
      ? 1
      : a.title.localeCompare(b.title);

/** What a caller that already has some of the answer can pass in. */
export interface ReadinessOptions {
  /**
   * The stage's span, when the caller has it; otherwise it is worked out
   * from `tasks` (all of the stage's tasks, subtasks included, as the
   * timeline does).
   */
  span?: StageSpan | null;
  /**
   * Done top-level tasks of the stage that are not in `tasks` (a caller
   * that counts them in SQL passes only open tasks plus this count).
   */
  doneCount?: number;
}

/**
 * One stage's readiness on `today`. `tasks` may hold any tasks (other
 * stages and subtasks are skipped for the counts).
 */
export function stageReadiness(
  stage: Pick<Stage, "id" | "startDate" | "endDate">,
  tasks: readonly ReadinessTask[],
  today: IsoDate,
  options: ReadinessOptions = {},
): StageReadiness {
  const own = tasks.filter((t) => t.stageId === stage.id);
  const resolved =
    options.span !== undefined
      ? options.span
      : stageSpan(stage, taskDateRanges(own).get(stage.id));
  let done = options.doneCount ?? 0;
  const open: ReadinessTaskRef[] = [];
  for (const t of own) {
    if (t.parentId !== null) continue;
    if (t.status === "done") done++;
    else if (isOpen(t.status)) open.push(ref(t));
  }
  open.sort(byDue);
  const total = done + open.length;
  const end = resolved?.end ?? null;
  const warnings: StageWarning[] = [];
  if (end && open.length) {
    const days = diffDays(today, end);
    if (days < 0) warnings.push({ kind: "ended", days: -days, tasks: open });
    else if (days <= READINESS_WARN_DAYS)
      warnings.push({ kind: "ending", days, tasks: open });
  }
  const ownEnd = stage.endDate || null;
  if (ownEnd) {
    const late = open.filter((t) => t.dueDate > ownEnd);
    if (late.length) warnings.push({ kind: "slipping", tasks: late });
  }
  return {
    stageId: stage.id,
    done,
    open: open.length,
    total,
    percent: total ? Math.floor((done / total) * 100) : null,
    end,
    warnings,
  };
}

/**
 * Readiness of each of a project's stages, in the order given. `tasks` are
 * the project's tasks (subtasks included, so derived spans match the
 * timeline). `spans`, when given, are the stages' spans by stage id;
 * `doneCounts`, done top-level tasks by stage id that are not in `tasks`.
 */
export function projectReadiness(
  stages: readonly Pick<Stage, "id" | "startDate" | "endDate">[],
  tasks: readonly ReadinessTask[],
  today: IsoDate,
  options: {
    spans?: ReadonlyMap<ID, StageSpan | null>;
    doneCounts?: ReadonlyMap<ID, number>;
  } = {},
): StageReadiness[] {
  const { spans, doneCounts } = options;
  const ranges = spans ? null : taskDateRanges(tasks);
  return stages.map((s) =>
    stageReadiness(s, tasks, today, {
      span: spans ? (spans.get(s.id) ?? null) : stageSpan(s, ranges!.get(s.id)),
      doneCount: doneCounts?.get(s.id) ?? 0,
    }),
  );
}

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

/**
 * A warning as one short line: "Ends in 2 days, 3 open", "Ends today, 1
 * open", "Ended 4 days ago, 2 open", "Slipping: 2 due after the stage ends".
 */
export function stageWarningText(w: StageWarning): string {
  const open = `${w.tasks.length} open`;
  switch (w.kind) {
    case "ending":
      return w.days === 0
        ? `Ends today, ${open}`
        : w.days === 1
          ? `Ends tomorrow, ${open}`
          : `Ends in ${days(w.days)}, ${open}`;
    case "ended":
      return w.days === 1
        ? `Ended yesterday, ${open}`
        : `Ended ${days(w.days)} ago, ${open}`;
    case "slipping":
      return `Slipping: ${w.tasks.length} due after the stage ends`;
  }
}

/** The tone a warning shows in: past the end is danger, the rest warning. */
export function stageWarningTone(w: StageWarning): "warning" | "danger" {
  return w.kind === "ended" ? "danger" : "warning";
}
