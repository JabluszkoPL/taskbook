/**
 * Snapshots for the MCP prompts (./prompts): compact, read-only views of the
 * store that a prompt pastes into its message, so the model starts with the
 * facts (and the task ids it needs for the tools) without a round of calls.
 *
 * Each builder returns plain JSON. Tasks use the tool results' shape
 * (./format) minus the bulk a plan does not need: links become their labels.
 * Long lists are cut at {@link SNAPSHOT_LIST_MAX} with a count of the rest in
 * `omitted`, so a backlog cannot blow up a prompt.
 */
import type { ProjectView, TaskView } from "@taskbook/contracts";
import {
  WEEKDAY_NAMES,
  addDays,
  attachmentLabel,
  canNudge,
  isoWeekday,
  nudgeDate,
  waitingDays,
  warsawToday,
  type IsoDate,
} from "@taskbook/core";
import type { Store } from "@taskbook/store";
import {
  healthSummaryJson,
  lookup,
  readinessSummary,
  spanSummary,
  taskSummary,
  type Lookup,
} from "./format";

/** The most tasks one list of a snapshot holds. */
export const SNAPSHOT_LIST_MAX = 60;
/** Notes are cut to this many characters in the inbox snapshot. */
const NOTES_MAX = 300;

/** `Mon`..`Sun` for a date. */
export function weekdayOf(date: IsoDate): string {
  return WEEKDAY_NAMES[isoWeekday(date) - 1];
}

/** A task for a prompt: the tool summary, links as labels. */
export function briefTask(t: TaskView, l: Lookup) {
  const { links, ...rest } = taskSummary(t, l);
  return links ? { ...rest, links: links.map((a) => a.label) } : rest;
}

/** A waiting task with how many whole days it has waited. */
function waitingTask(t: TaskView, l: Lookup, today: IsoDate) {
  const days = waitingDays(t.waitingSince, today);
  return {
    ...briefTask(t, l),
    ...(days !== null ? { waitingDays: days } : {}),
  };
}

/** Cuts long lists and remembers how many were left out. */
class Capper {
  readonly omitted: Record<string, number> = {};
  take<T>(name: string, items: readonly T[]): T[] {
    if (items.length > SNAPSHOT_LIST_MAX) {
      this.omitted[name] = items.length - SNAPSHOT_LIST_MAX;
    }
    return items.slice(0, SNAPSHOT_LIST_MAX);
  }
  /** `{ omitted }` when anything was cut, else nothing. */
  note() {
    return Object.keys(this.omitted).length ? { omitted: this.omitted } : {};
  }
}

const isOpen = (t: TaskView) => t.status !== "done" && t.status !== "cancelled";

/**
 * Open tasks of every project, starred first, then by due date (subtasks
 * included): each day's list and the overdue list keep that order.
 */
function openTasks(store: Store): TaskView[] {
  // Parked in Someday: not due, so not planned or briefed.
  return store.listTasks({ someday: false }, "starred");
}

/* -------------------------------- the week -------------------------------- */

/**
 * plan_my_week: overdue, the tasks due from today up to a later `start`
 * (`beforeStart`, only when start is after today), each of the 7 days from
 * `start` with its tasks, every waiting task with its age, and the stages of
 * active projects that end in those 7 days (with their open task counts).
 */
export function weekSnapshot(store: Store, start: IsoDate) {
  const today = store.today();
  const end = addDays(start, 6);
  const l = lookup(store);
  const cap = new Capper();
  const open = openTasks(store);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i);
    const tasks = open.filter((t) => t.dueDate === date);
    days.push({
      date,
      weekday: weekdayOf(date),
      tasks: cap.take(date, tasks).map((t) => briefTask(t, l)),
    });
  }
  const stagesEnding = [];
  for (const p of store.timeline().projects) {
    if (p.status !== "active") continue;
    for (const s of p.stages) {
      if (!s.span || s.span.end < start || s.span.end > end) continue;
      stagesEnding.push({
        project: p.name,
        projectId: p.id,
        stage: s.name,
        stageId: s.id,
        ...spanSummary(s.span)!,
        openTasks: open.filter((t) => t.stageId === s.id).length,
      });
    }
  }
  stagesEnding.sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  return {
    today,
    todayWeekday: weekdayOf(today),
    week: { start, end },
    overdue: cap
      .take(
        "overdue",
        open.filter((t) => t.dueDate !== null && t.dueDate < today),
      )
      .map((t) => briefTask(t, l)),
    ...(start > today
      ? {
          beforeStart: cap
            .take(
              "beforeStart",
              open.filter(
                (t) =>
                  t.dueDate !== null && t.dueDate >= today && t.dueDate < start,
              ),
            )
            .map((t) => briefTask(t, l)),
        }
      : {}),
    days,
    waiting: cap
      .take(
        "waiting",
        open.filter((t) => t.status === "waiting"),
      )
      .map((t) => waitingTask(t, l, today)),
    stagesEnding,
    ...cap.note(),
  };
}

/* ------------------------------ a project ------------------------------- */

/**
 * status_update: one project's stages (with their readiness, and the
 * current one), its health when active, what was done
 * in the last 7 days and what is due in the next 7 days (both today
 * included), what is overdue, what is blocked and what waits on someone.
 */
export function projectSnapshot(store: Store, project: ProjectView) {
  const today = store.today();
  const since = addDays(today, -6);
  const until = addDays(today, 6);
  const l = lookup(store);
  const cap = new Capper();
  const all = store.listTasks(
    { projectId: project.id, includeDone: true },
    "starred",
  );
  // Parked in Someday: not due, so not overdue, next or waiting here.
  const open = all.filter((t) => isOpen(t) && !t.someday);
  const doneOn = (t: TaskView) =>
    t.completedAt ? warsawToday(new Date(t.completedAt)) : null;
  const done = all
    .filter((t) => t.status === "done" && (doneOn(t) ?? "") >= since)
    .sort((a, b) => ((a.completedAt ?? "") < (b.completedAt ?? "") ? 1 : -1));
  const spans = new Map(
    store.stageSpans(project.id).map((s) => [s.id, s.span]),
  );
  const current = project.stages.find((s) => s.id === project.currentStageId);
  const readiness = new Map(project.readiness.map((r) => [r.stageId, r]));
  /** A stage's readiness, when it has tasks to count. */
  const ready = (id: string) => {
    const r = readiness.get(id);
    return r && r.total > 0 ? { readiness: readinessSummary(r) } : {};
  };
  return {
    today,
    project: {
      id: project.id,
      name: project.name,
      status: project.status,
      ...(project.emoji ? { emoji: project.emoji } : {}),
      ...(project.description ? { description: project.description } : {}),
      currentStage: current
        ? { name: current.name, ...spanSummary(spans.get(current.id) ?? null) }
        : null,
      ...(project.health ? { health: healthSummaryJson(project.health) } : {}),
      stages: project.stages.map((s) => ({
        name: s.name,
        ...spanSummary(spans.get(s.id) ?? null),
        ...ready(s.id),
      })),
      ...(project.links.length
        ? { links: project.links.map(attachmentLabel) }
        : {}),
      openTasks: open.length,
    },
    doneLast7Days: cap.take("doneLast7Days", done).map((t) => ({
      ...briefTask(t, l),
      completed: doneOn(t),
    })),
    overdue: cap
      .take(
        "overdue",
        open.filter((t) => t.dueDate !== null && t.dueDate < today),
      )
      .map((t) => briefTask(t, l)),
    dueNext7Days: cap
      .take(
        "dueNext7Days",
        open.filter(
          (t) => t.dueDate !== null && t.dueDate >= today && t.dueDate <= until,
        ),
      )
      .map((t) => briefTask(t, l)),
    blocked: cap
      .take(
        "blocked",
        open.filter((t) => t.openBlockers.length > 0),
      )
      .map((t) => briefTask(t, l)),
    waiting: cap
      .take(
        "waiting",
        open.filter((t) => t.status === "waiting"),
      )
      .map((t) => waitingTask(t, l, today)),
    ...cap.note(),
  };
}

/* ------------------------------- the inbox -------------------------------- */

/**
 * triage_inbox: the Inbox's open top-level tasks (with notes, cut) and every
 * live project (active or paused) with its stages, for picking a home.
 */
export function inboxSnapshot(store: Store) {
  const today = store.today();
  const inbox = store.inbox();
  const l = lookup(store);
  const cap = new Capper();
  // Parked in Someday: already given a place, not to triage.
  const tasks = store.listTasks(
    { projectId: inbox.id, parentId: null, someday: false },
    "due",
  );
  const projects = store
    .listProjects()
    .filter((p) => !p.isInbox)
    .map((p) => {
      const current = p.stages.find((s) => s.id === p.currentStageId);
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        ...(p.description ? { description: clip(p.description, 160) } : {}),
        ...(current ? { currentStage: current.name } : {}),
        stages: p.stages.map((s) => ({
          id: s.id,
          name: s.name,
          ...(s.startDate ? { start: s.startDate } : {}),
          ...(s.endDate ? { end: s.endDate } : {}),
        })),
        open: p.counts.open,
      };
    });
  return {
    today,
    todayWeekday: weekdayOf(today),
    inbox: cap.take("inbox", tasks).map((t) => {
      const { project: _inbox, ...rest } = briefTask(t, l);
      return {
        ...rest,
        ...(t.notes.trim() ? { notes: clip(t.notes.trim(), NOTES_MAX) } : {}),
      };
    }),
    projects,
    ...cap.note(),
  };
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

/* ------------------------------- the day ---------------------------------- */

/**
 * daily_brief: overdue, due today, waiting tasks due for a nudge (with the
 * draft to send and the follow-up date a nudge moves them to; these stay out
 * of overdue and due today) and the tasks
 * whose Jira tickets all turned done (the app suggests completing them).
 */
export function daySnapshot(store: Store) {
  const today = store.today();
  const l = lookup(store);
  const cap = new Capper();
  const open = openTasks(store);
  // A waiting task due for a nudge is listed there only, not again as
  // overdue or due today.
  const nudge = open.filter((t) => canNudge(t, today));
  const rest = open.filter((t) => !canNudge(t, today));
  return {
    today,
    todayWeekday: weekdayOf(today),
    overdue: cap
      .take(
        "overdue",
        rest.filter((t) => t.dueDate !== null && t.dueDate < today),
      )
      .map((t) => briefTask(t, l)),
    dueToday: cap
      .take(
        "dueToday",
        rest.filter((t) => t.dueDate === today),
      )
      .map((t) => briefTask(t, l)),
    nudge: cap.take("nudge", nudge).map((t) => ({
      ...waitingTask(t, l, today),
      ...(t.draft ? { draft: t.draft } : {}),
      nextFollowUp: nudgeDate(t.dueDate, today),
    })),
    jiraDone: cap
      .take(
        "jiraDone",
        open.filter((t) => t.jiraDoneSuggested),
      )
      .map((t) => briefTask(t, l)),
    ...cap.note(),
  };
}
