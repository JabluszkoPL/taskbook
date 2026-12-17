/**
 * Task filtering, sorting and the agenda (overdue / today / next days /
 * waiting). Pure, over plain tasks; the store loads them, the web app and MCP
 * tools present them. Tasks parked in Someday are never due (someday.ts).
 */
import { addDays } from "./dates";
import { isSomeday } from "./someday";
import type { ID, IsoDate, Task, TaskStatus } from "./types";
import { isClosed } from "./types";

/** Open, not parked in Someday, and due before today. */
export function isOverdue(
  task: Pick<Task, "status" | "dueDate"> & { someday?: boolean },
  today: IsoDate,
): boolean {
  return (
    !isClosed(task.status) &&
    !isSomeday(task) &&
    task.dueDate !== null &&
    task.dueDate < today
  );
}

export interface TaskFilter {
  projectId?: ID;
  /** A stage id, or null for tasks without a stage. */
  stageId?: ID | null;
  /** Any of these statuses. Default: every open status (see includeDone). */
  status?: TaskStatus[];
  personId?: ID;
  /** Waiting on this person (see waiting.ts). */
  waitingOn?: ID;
  /** Due on or before this date. */
  dueBefore?: IsoDate;
  /** Due on or after this date. */
  dueAfter?: IsoDate;
  overdue?: boolean;
  /** true = only tasks with a due date, false = only without. */
  hasDue?: boolean;
  /** Case-insensitive substring of title or notes. */
  text?: string;
  /** Include done and cancelled tasks (ignored when status is given). */
  includeDone?: boolean;
  /** A parent id; null = top-level tasks only. Absent = any. */
  parentId?: ID | null;
  /**
   * true = only tasks with an open blocker, false = only tasks without one.
   * Needs the blocked task ids (see matchesFilter).
   */
  blocked?: boolean;
  /** true = only starred tasks, false = only tasks without a star. */
  starred?: boolean;
  /**
   * true = only tasks with Jira links that all read done (see links.ts
   * `jiraAllDone`), false = only other tasks. Needs those task ids (see
   * matchesFilter).
   */
  jiraDone?: boolean;
  /**
   * true = only tasks parked in Someday, false = only tasks that are not.
   * Absent = both.
   */
  someday?: boolean;
}

export function matchesFilter(
  task: Task,
  peopleIds: readonly ID[],
  filter: TaskFilter,
  today: IsoDate,
  /** Tasks with at least one open blocker, for `filter.blocked`. */
  blockedIds: ReadonlySet<ID> = new Set(),
  /** Tasks whose Jira links all read done, for `filter.jiraDone`. */
  jiraDoneIds: ReadonlySet<ID> = new Set(),
): boolean {
  if (
    filter.jiraDone !== undefined &&
    jiraDoneIds.has(task.id) !== filter.jiraDone
  )
    return false;
  if (
    filter.blocked !== undefined &&
    blockedIds.has(task.id) !== filter.blocked
  )
    return false;
  if (filter.starred !== undefined && Boolean(task.starred) !== filter.starred)
    return false;
  if (filter.someday !== undefined && isSomeday(task) !== filter.someday)
    return false;
  if (filter.projectId !== undefined && task.projectId !== filter.projectId)
    return false;
  if (filter.stageId !== undefined && task.stageId !== filter.stageId)
    return false;
  if (filter.parentId !== undefined && task.parentId !== filter.parentId)
    return false;
  if (filter.status && filter.status.length) {
    if (!filter.status.includes(task.status)) return false;
  } else if (!filter.includeDone && isClosed(task.status)) {
    return false;
  }
  if (filter.personId !== undefined && !peopleIds.includes(filter.personId))
    return false;
  if (filter.waitingOn !== undefined && task.waitingOn !== filter.waitingOn)
    return false;
  if (filter.hasDue === true && !task.dueDate) return false;
  if (filter.hasDue === false && task.dueDate) return false;
  if (filter.dueBefore && (!task.dueDate || task.dueDate > filter.dueBefore))
    return false;
  if (filter.dueAfter && (!task.dueDate || task.dueDate < filter.dueAfter))
    return false;
  if (filter.overdue === true && !isOverdue(task, today)) return false;
  if (filter.overdue === false && isOverdue(task, today)) return false;
  if (filter.text) {
    const q = filter.text.toLowerCase();
    if (
      !task.title.toLowerCase().includes(q) &&
      !task.notes.toLowerCase().includes(q)
    )
      return false;
  }
  return true;
}

export type TaskSort =
  "due" | "starred" | "manual" | "created" | "updated" | "title";
export const TASK_SORTS: readonly TaskSort[] = [
  "due",
  "starred",
  "manual",
  "created",
  "updated",
  "title",
];

/** Due date then time (undated last), then manual order. */
export function compareByDue(a: Task, b: Task): number {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  const at = a.dueTime ?? "99:99";
  const bt = b.dueTime ?? "99:99";
  if (at !== bt) return at < bt ? -1 : 1;
  return a.sortOrder - b.sortOrder || (a.createdAt < b.createdAt ? -1 : 1);
}

/** Starred tasks first, the rest of the order unchanged (for a stable sort). */
export function compareStarred(
  a: Pick<Task, "starred">,
  b: Pick<Task, "starred">,
): number {
  return Number(Boolean(b.starred)) - Number(Boolean(a.starred));
}

/** Starred first, then {@link compareByDue}. */
export function compareStarredThenDue(a: Task, b: Task): number {
  return compareStarred(a, b) || compareByDue(a, b);
}

export function sortTasks(
  tasks: readonly Task[],
  sort: TaskSort = "due",
): Task[] {
  const list = [...tasks];
  switch (sort) {
    case "due":
      return list.sort(compareByDue);
    case "starred":
      return list.sort(compareStarredThenDue);
    case "manual":
      return list.sort(
        (a, b) =>
          a.sortOrder - b.sortOrder || (a.createdAt < b.createdAt ? -1 : 1),
      );
    case "created":
      return list.sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
      );
    case "updated":
      return list.sort((a, b) =>
        a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0,
      );
    case "title":
      return list.sort((a, b) => a.title.localeCompare(b.title));
  }
}

export interface AgendaDay<T> {
  date: IsoDate;
  tasks: T[];
}

export interface Agenda<T> {
  today: IsoDate;
  /** Open, due before today: "Overdue - status unknown". Starred first. */
  overdue: T[];
  /** Starred first. */
  dueToday: T[];
  /**
   * The next `days` days after today, one entry per day that has tasks,
   * starred first within each day.
   */
  upcoming: AgendaDay<T>[];
  /** Status `waiting`, whatever the date; by due date. */
  waiting: T[];
}

/** The agenda leaves out closed tasks and tasks parked in Someday. */
export function buildAgenda<T extends Task>(
  tasks: readonly T[],
  today: IsoDate,
  days = 7,
): Agenda<T> {
  const last = addDays(today, days);
  const open = (
    tasks.filter((t) => !isClosed(t.status) && !isSomeday(t)) as T[]
  ).sort(compareByDue);
  const byDay = new Map<IsoDate, T[]>();
  for (const t of open) {
    if (t.dueDate && t.dueDate > today && t.dueDate <= last) {
      const list = byDay.get(t.dueDate) ?? [];
      list.push(t);
      byDay.set(t.dueDate, list);
    }
  }
  // Array sort is stable: within the star, the due order stays.
  const starredFirst = (list: T[]) => list.sort(compareStarred);
  return {
    today,
    overdue: starredFirst(
      open.filter((t) => t.dueDate !== null && t.dueDate < today),
    ),
    dueToday: starredFirst(open.filter((t) => t.dueDate === today)),
    upcoming: [...byDay.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([date, list]) => ({ date, tasks: starredFirst(list) })),
    waiting: open.filter((t) => t.status === "waiting"),
  };
}
