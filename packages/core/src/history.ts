/**
 * History diffing: what changed between two versions of a task, project,
 * stage or person, as history changes with human summaries. The store calls
 * these inside the same transaction as the write and adds id, time, actor.
 */
import { describeRecurrence } from "./recurrence";
import type {
  HistoryChange,
  HistoryEvent,
  ID,
  Person,
  Project,
  Recurrence,
  Stage,
  Task,
} from "./types";
import { isClosed } from "./types";

export interface DiffNames {
  projectName(id: ID): string;
  stageName(id: ID): string;
  taskTitle?(id: ID): string;
  /** A person's `@handle` (without the `@`), for "waiting on" changes. */
  personHandle?(id: ID): string;
}

function dueText(date: string | null, time: string | null): string {
  return date ? (time ? `${date} ${time}` : date) : "";
}

function recurrenceText(r: Recurrence | null): string {
  return r ? describeRecurrence(r) : "none";
}

function sameRecurrence(a: Recurrence | null, b: Recurrence | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const quote = (s: string) => `"${s}"`;

/** The history changes that take `before` to `after`. Sort order is not logged. */
export function diffTask(
  before: Task,
  after: Task,
  names: DiffNames,
): HistoryChange[] {
  const out: HistoryChange[] = [];

  if (before.title !== after.title) {
    out.push({
      kind: "task_renamed",
      summary: `Renamed from ${quote(before.title)} to ${quote(after.title)}`,
      before: before.title,
      after: after.title,
    });
  }

  if (before.status !== after.status) {
    const was = isClosed(before.status);
    const now = isClosed(after.status);
    if (after.status === "done") {
      out.push({
        kind: "task_completed",
        summary: "Completed",
        before: before.status,
        after: after.status,
      });
    } else if (was && !now) {
      out.push({
        kind: "task_reopened",
        summary: `Reopened (was ${before.status})`,
        before: before.status,
        after: after.status,
      });
    } else {
      out.push({
        kind: "status_changed",
        summary: `Status changed from ${before.status} to ${after.status}`,
        before: before.status,
        after: after.status,
      });
    }
  }

  if ((before.waitingOn ?? null) !== (after.waitingOn ?? null)) {
    const who = (id: ID) => `@${names.personHandle?.(id) ?? id}`;
    const a = before.waitingOn ?? null;
    const b = after.waitingOn ?? null;
    out.push({
      kind: "waiting_on_changed",
      summary: !a
        ? `Waiting on ${who(b!)}`
        : !b
          ? `No longer waiting on ${who(a)}`
          : `Waiting on ${who(b)} instead of ${who(a)}`,
      before: a,
      after: b,
    });
  }

  // A record from before Someday has no flag.
  const wasSomeday = before.someday === true;
  const isSomedayNow = after.someday === true;
  if (wasSomeday !== isSomedayNow) {
    out.push(
      isSomedayNow
        ? {
            kind: "moved_to_someday",
            summary: "Moved to Someday",
            before: false,
            after: true,
          }
        : {
            kind: "task_scheduled",
            summary: `Scheduled from Someday for ${dueText(after.dueDate, after.dueTime)}`,
            before: true,
            after: false,
          },
    );
  }

  if (before.dueDate !== after.dueDate || before.dueTime !== after.dueTime) {
    const a = dueText(before.dueDate, before.dueTime);
    const b = dueText(after.dueDate, after.dueTime);
    out.push({
      kind: "due_changed",
      summary: !a
        ? `Due date set to ${b}`
        : !b
          ? `Due date removed (was ${a})`
          : `Due date changed from ${a} to ${b}`,
      before: { dueDate: before.dueDate, dueTime: before.dueTime },
      after: { dueDate: after.dueDate, dueTime: after.dueTime },
    });
  }

  if (before.reminderAt !== after.reminderAt) {
    const a = before.reminderAt?.replace("T", " ") ?? "";
    const b = after.reminderAt?.replace("T", " ") ?? "";
    out.push({
      kind: "reminder_changed",
      summary: !a
        ? `Reminder set for ${b}`
        : !b
          ? `Reminder removed (was ${a})`
          : `Reminder changed from ${a} to ${b}`,
      before: before.reminderAt,
      after: after.reminderAt,
    });
  }

  if (!sameRecurrence(before.recurrence, after.recurrence)) {
    out.push({
      kind: "recurrence_changed",
      summary: `Repeat changed from ${recurrenceText(before.recurrence)} to ${recurrenceText(after.recurrence)}`,
      before: before.recurrence,
      after: after.recurrence,
    });
  }

  if (before.projectId !== after.projectId) {
    out.push({
      kind: "moved_project",
      summary: `Moved from project ${quote(names.projectName(before.projectId))} to ${quote(names.projectName(after.projectId))}`,
      before: before.projectId,
      after: after.projectId,
    });
  }

  if (before.stageId !== after.stageId) {
    const a = before.stageId ? names.stageName(before.stageId) : "";
    const b = after.stageId ? names.stageName(after.stageId) : "";
    out.push({
      kind: "moved_stage",
      summary: !a
        ? `Moved to stage ${quote(b)}`
        : !b
          ? `Removed from stage ${quote(a)}`
          : `Moved from stage ${quote(a)} to ${quote(b)}`,
      before: before.stageId,
      after: after.stageId,
    });
  }

  if (before.parentId !== after.parentId) {
    const title = (id: ID | null) => (id ? (names.taskTitle?.(id) ?? id) : "");
    out.push({
      kind: "parent_changed",
      summary: after.parentId
        ? `Made a subtask of ${quote(title(after.parentId))}`
        : `No longer a subtask of ${quote(title(before.parentId))}`,
      before: before.parentId,
      after: after.parentId,
    });
  }

  if (before.notes !== after.notes) {
    out.push({
      kind: "notes_changed",
      summary: !before.notes
        ? "Notes added"
        : !after.notes
          ? "Notes cleared"
          : "Notes changed",
      before: before.notes,
      after: after.notes,
    });
  }

  if (Boolean(before.starred) !== Boolean(after.starred)) {
    out.push({
      kind: after.starred ? "task_starred" : "task_unstarred",
      summary: after.starred ? "Starred" : "Unstarred",
      before: Boolean(before.starred),
      after: Boolean(after.starred),
    });
  }

  if ((before.draft ?? "") !== (after.draft ?? "")) {
    out.push({
      kind: "draft_changed",
      summary: !before.draft
        ? "Draft added"
        : !after.draft
          ? "Draft cleared"
          : "Draft changed",
      before: before.draft,
      after: after.draft,
    });
  }

  return out;
}

type FieldLabels<T> = Partial<Record<keyof T, string>>;

function diffFields<T extends object>(
  before: T,
  after: T,
  labels: FieldLabels<T>,
  kind: HistoryChange["kind"],
  quoted: readonly (keyof T)[],
): HistoryChange[] {
  const out: HistoryChange[] = [];
  for (const key of Object.keys(labels) as (keyof T)[]) {
    const a = before[key];
    const b = after[key];
    if (a === b) continue;
    const label = labels[key]!;
    const show = (v: unknown) =>
      quoted.includes(key) ? quote(String(v ?? "")) : String(v ?? "");
    out.push({
      kind,
      summary:
        quoted.includes(key) ||
        typeof a !== "string" ||
        (a.length < 40 && String(b).length < 40)
          ? `${label} changed from ${show(a)} to ${show(b)}`
          : `${label} changed`,
      before: { [key]: a },
      after: { [key]: b },
    });
  }
  return out;
}

export function diffProject(before: Project, after: Project): HistoryChange[] {
  const out = diffFields(
    before,
    after,
    { name: "Name", status: "Status", color: "Color", emoji: "Icon" },
    "project_changed",
    ["name"],
  );
  if (before.description !== after.description) {
    out.push({
      kind: "project_changed",
      summary: "Description changed",
      before: { description: before.description },
      after: { description: after.description },
    });
  }
  return out;
}

export function diffStage(before: Stage, after: Stage): HistoryChange[] {
  const out = diffFields(
    before,
    after,
    { name: "Stage name", note: "Stage note" },
    "stage_changed",
    ["name"],
  );
  const dates = [
    ["startDate", "start date"],
    ["endDate", "end date"],
  ] as const;
  for (const [key, label] of dates) {
    // A record from before stage dates has none.
    const a = before[key] ?? null;
    const b = after[key] ?? null;
    if (a === b) continue;
    const what = `Stage ${quote(after.name)} ${label}`;
    out.push({
      kind: "stage_changed",
      summary: !a
        ? `${what} set to ${b}`
        : !b
          ? `${what} cleared (was ${a})`
          : `${what} changed from ${a} to ${b}`,
      before: { [key]: a },
      after: { [key]: b },
    });
  }
  return out;
}

export function diffPerson(before: Person, after: Person): HistoryChange[] {
  return diffFields(
    before,
    after,
    {
      name: "Name",
      handle: "Handle",
      slackHandle: "Slack handle",
      email: "Email",
      note: "Note",
    },
    "person_changed",
    ["name"],
  );
}

/* -------------------------------- retention ------------------------------- */

/**
 * History is kept for a limited time: events older than `days` go, and so
 * do any beyond the newest `maxEvents`, whichever cuts more.
 */
export const HISTORY_RETENTION = { days: 14, maxEvents: 2000 } as const;

/* ---------------------------------- undo ---------------------------------- */

/**
 * How to undo one history event: patch `entity` `id` back to its `before`
 * values. `expect` holds the values the event left (its `after`); the undo
 * only applies while the entity still has them, so it never overwrites a
 * later change.
 */
export interface UndoPlan {
  entity: "task" | "project" | "stage" | "person";
  id: ID;
  patch: Record<string, unknown>;
  expect: Record<string, unknown>;
}

const TASK_FIELD: Partial<Record<HistoryEvent["kind"], string>> = {
  task_renamed: "title",
  notes_changed: "notes",
  draft_changed: "draft",
  task_starred: "starred",
  task_unstarred: "starred",
  status_changed: "status",
  waiting_on_changed: "waitingOn",
  moved_to_someday: "someday",
  task_scheduled: "someday",
  task_completed: "status",
  task_reopened: "status",
  reminder_changed: "reminderAt",
  recurrence_changed: "recurrence",
  moved_project: "projectId",
  moved_stage: "stageId",
  parent_changed: "parentId",
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The undo for an event, or null when it cannot be undone. */
export function undoPlan(e: HistoryEvent): UndoPlan | null {
  if (e.actor === "system" || !e.entityId) return null;
  if (e.entity === "task") {
    if (e.kind === "due_changed") {
      if (!isRecord(e.before) || !isRecord(e.after) || !e.before.dueDate)
        return null;
      return {
        entity: "task",
        id: e.entityId,
        patch: e.before,
        expect: e.after,
      };
    }
    const field = TASK_FIELD[e.kind];
    if (!field) return null;
    const before = field === "draft" ? (e.before ?? "") : (e.before ?? null);
    const after = field === "draft" ? (e.after ?? "") : (e.after ?? null);
    if (field === "projectId" && !before) return null;
    return {
      entity: "task",
      id: e.entityId,
      patch: { [field]: before },
      expect: { [field]: after },
    };
  }
  const kinds: Partial<Record<HistoryEvent["entity"], HistoryEvent["kind"]>> = {
    project: "project_changed",
    stage: "stage_changed",
    person: "person_changed",
  };
  if (kinds[e.entity] !== e.kind) return null;
  if (!isRecord(e.before) || !isRecord(e.after)) return null;
  return {
    entity: e.entity as UndoPlan["entity"],
    id: e.entityId,
    patch: e.before,
    expect: e.after,
  };
}

/**
 * How to undo one whole change: every history event one request wrote (a
 * completion with the next occurrence it made, a bulk move, a delete with
 * its subtasks). Field changes fold into one plan per entity, in the order
 * the entities first changed: the oldest `before` of each field, the newest
 * `after`. Events that cannot be undone are left as they are (a creation,
 * "unblocked", a reorder, a comment).
 */
export interface ChangeUndo {
  plans: UndoPlan[];
  /** Tasks the change moved to the trash, with when: they come back. */
  restore: { id: ID; deletedAt: unknown }[];
  /**
   * Tasks the change marked done. Undone, a repeating one also loses the
   * next occurrence the completion made, unless that was touched since.
   */
  completed: ID[];
}

/** The undo for a change's events (oldest first), or null when none. */
export function changeUndo(events: readonly HistoryEvent[]): ChangeUndo | null {
  const plans = new Map<string, UndoPlan>();
  const restore: ChangeUndo["restore"] = [];
  const completed: ID[] = [];
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (e.actor === "system" || !e.entityId) continue;
    if (e.entity === "task" && e.kind === "task_trashed") {
      const deletedAt = isRecord(e.after) ? e.after.deletedAt : null;
      restore.push({ id: e.entityId, deletedAt });
      continue;
    }
    const plan = undoPlan(e);
    if (!plan) continue;
    if (e.kind === "task_completed") completed.push(plan.id);
    const key = `${plan.entity}:${plan.id}`;
    const seen = plans.get(key);
    if (!seen) {
      plans.set(key, {
        ...plan,
        patch: { ...plan.patch },
        expect: { ...plan.expect },
      });
      continue;
    }
    for (const [k, v] of Object.entries(plan.patch))
      if (!(k in seen.patch)) seen.patch[k] = v;
    Object.assign(seen.expect, plan.expect);
  }
  if (!plans.size && !restore.length) return null;
  return { plans: [...plans.values()], restore, completed };
}
