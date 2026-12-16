/**
 * History diffing: what changed between two versions of a task, project,
 * stage or person, as history changes with human summaries. The store calls
 * these inside the same transaction as the write and adds id, time, actor.
 */
import { describeRecurrence } from "./recurrence";
import type {
  HistoryChange,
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
  return diffFields(
    before,
    after,
    { name: "Stage name", note: "Stage note" },
    "stage_changed",
    ["name"],
  );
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
