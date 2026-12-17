/**
 * Row <-> domain mapping. Every column name lives here and in schema.ts
 * only; the rest of the store works with domain records.
 */
import type {
  Actor,
  Attachment,
  AttachmentKind,
  Checklist,
  Comment,
  HistoryEntity,
  HistoryEvent,
  HistoryKind,
  Notification,
  NotificationKind,
  Person,
  Project,
  ProjectStatus,
  Recurrence,
  Stage,
  Task,
  TaskStatus,
  TalkingPoint,
  Template,
  TemplateKind,
} from "@taskbook/core";
import type { SqlValue } from "./driver";

type Row = Record<string, SqlValue>;

const s = (v: SqlValue | undefined): string =>
  v === null || v === undefined ? "" : String(v);
const sn = (v: SqlValue | undefined): string | null =>
  v === null || v === undefined ? null : String(v);
const n = (v: SqlValue | undefined): number => Number(v ?? 0);

function json<T>(v: SqlValue | undefined, fallback: T): T {
  if (v === null || v === undefined || v === "") return fallback;
  try {
    return JSON.parse(String(v)) as T;
  } catch {
    return fallback;
  }
}

export function toJson(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

export function projectFromRow(r: Row): Project {
  return {
    id: s(r.id),
    name: s(r.name),
    color: s(r.color),
    emoji: s(r.emoji),
    description: s(r.description),
    status: s(r.status) as ProjectStatus,
    isInbox: n(r.is_inbox) === 1,
    sortOrder: n(r.sort_order),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function projectParams(p: Project): SqlValue[] {
  return [
    p.id,
    p.name,
    p.color,
    p.emoji,
    p.description,
    p.status,
    p.isInbox ? 1 : 0,
    p.sortOrder,
    p.createdAt,
    p.updatedAt,
  ];
}
export const PROJECT_INSERT =
  "INSERT INTO projects (id, name, color, emoji, description, status, is_inbox, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

export function stageFromRow(r: Row): Stage {
  return {
    id: s(r.id),
    projectId: s(r.project_id),
    name: s(r.name),
    note: s(r.note),
    sortOrder: n(r.sort_order),
    startDate: sn(r.start_date),
    endDate: sn(r.end_date),
  };
}

export const STAGE_INSERT =
  "INSERT INTO stages (id, project_id, name, note, sort_order, start_date, end_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)";

export function stageParams(st: Stage, createdAt: string): SqlValue[] {
  return [
    st.id,
    st.projectId,
    st.name,
    st.note,
    st.sortOrder,
    // A backup from before stage dates has none.
    st.startDate ?? null,
    st.endDate ?? null,
    createdAt,
  ];
}

export function taskFromRow(r: Row): Task {
  return {
    id: s(r.id),
    projectId: s(r.project_id),
    stageId: sn(r.stage_id),
    parentId: sn(r.parent_id),
    title: s(r.title),
    notes: s(r.notes),
    draft: s(r.draft),
    starred: Number(r.starred ?? 0) === 1,
    status: s(r.status) as TaskStatus,
    waitingOn: sn(r.waiting_on),
    waitingSince: sn(r.waiting_since),
    someday: n(r.someday) === 1,
    // Never null once the store has opened (fillMissingDueDates); only the
    // backfill itself sees a row from before every task had a date.
    dueDate: sn(r.due_date) as string,
    dueTime: sn(r.due_time),
    reminderAt: sn(r.reminder_at),
    recurrence: json<Recurrence | null>(r.recurrence, null),
    sortOrder: n(r.sort_order),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
    completedAt: sn(r.completed_at),
  };
}

export const TASK_INSERT =
  "INSERT INTO tasks (id, project_id, stage_id, parent_id, title, notes, draft, starred, status, waiting_on, waiting_since, someday, due_date, due_time, reminder_at, recurrence, sort_order, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

export function taskParams(t: Task): SqlValue[] {
  return [
    t.id,
    t.projectId,
    t.stageId,
    t.parentId,
    t.title,
    t.notes,
    // A backup from before drafts has none.
    t.draft ?? "",
    // A backup from before the star has none.
    t.starred === true ? 1 : 0,
    t.status,
    // A backup from before "waiting on" has neither.
    t.waitingOn ?? null,
    t.waitingSince ?? null,
    // A backup from before Someday has no flag.
    t.someday === true ? 1 : 0,
    t.dueDate,
    t.dueTime,
    t.reminderAt,
    toJson(t.recurrence),
    t.sortOrder,
    t.createdAt,
    t.updatedAt,
    t.completedAt,
  ];
}

export const TASK_UPDATE =
  "UPDATE tasks SET project_id = ?, stage_id = ?, parent_id = ?, title = ?, notes = ?, draft = ?, starred = ?, status = ?, waiting_on = ?, waiting_since = ?, someday = ?, due_date = ?, due_time = ?, reminder_at = ?, recurrence = ?, sort_order = ?, updated_at = ?, completed_at = ? WHERE id = ?";

export function taskUpdateParams(t: Task): SqlValue[] {
  return [
    t.projectId,
    t.stageId,
    t.parentId,
    t.title,
    t.notes,
    t.draft,
    t.starred ? 1 : 0,
    t.status,
    t.waitingOn ?? null,
    t.waitingSince ?? null,
    t.someday === true ? 1 : 0,
    t.dueDate,
    t.dueTime,
    t.reminderAt,
    toJson(t.recurrence),
    t.sortOrder,
    t.updatedAt,
    t.completedAt,
    t.id,
  ];
}

export function personFromRow(r: Row): Person {
  return {
    id: s(r.id),
    name: s(r.name),
    handle: s(r.handle),
    slackHandle: s(r.slack_handle),
    email: s(r.email),
    note: s(r.note),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function attachmentFromRow(r: Row): Attachment {
  return {
    id: s(r.id),
    taskId: sn(r.task_id),
    projectId: sn(r.project_id),
    kind: s(r.kind) as AttachmentKind,
    url: s(r.url),
    title: s(r.title),
    channel: s(r.channel),
    author: s(r.author),
    quote: s(r.quote),
    key: s(r.key),
    status: s(r.status),
    statusUpdatedAt: sn(r.status_updated_at),
    doneSuggestedFor: s(r.done_suggested_for),
    sortOrder: n(r.sort_order),
    createdAt: s(r.created_at),
  };
}

export const ATTACHMENT_INSERT =
  "INSERT INTO attachments (id, task_id, project_id, kind, url, title, channel, author, quote, key, status, status_updated_at, done_suggested_for, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

export function attachmentParams(a: Attachment): SqlValue[] {
  return [
    a.id,
    a.taskId,
    a.projectId,
    a.kind,
    a.url,
    a.title,
    a.channel,
    a.author,
    a.quote,
    a.key,
    // A backup from before Jira statuses has none.
    a.status ?? "",
    a.statusUpdatedAt ?? null,
    // ...and one from before "Jira done" suggestions none either.
    a.doneSuggestedFor ?? "",
    a.sortOrder,
    a.createdAt,
  ];
}

export function commentFromRow(r: Row): Comment {
  return {
    id: s(r.id),
    taskId: s(r.task_id),
    text: s(r.text),
    actor: s(r.actor) as Actor,
    createdAt: s(r.created_at),
  };
}

export function historyFromRow(r: Row): HistoryEvent {
  return {
    id: s(r.id),
    seq: n(r.seq),
    at: s(r.at),
    actor: s(r.actor) as Actor,
    kind: s(r.kind) as HistoryKind,
    entity: s(r.entity) as HistoryEntity,
    entityId: sn(r.entity_id),
    projectId: sn(r.project_id),
    taskId: sn(r.task_id),
    summary: s(r.summary),
    before: json<unknown>(r.before_json, null),
    after: json<unknown>(r.after_json, null),
  };
}

export function templateFromRow(r: Row): Template {
  return {
    id: s(r.id),
    name: s(r.name),
    description: s(r.description),
    kind: s(r.kind) as TemplateKind,
    stages: json(r.stages_json, []),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function checklistFromRow(r: Row): Checklist {
  return {
    id: s(r.id),
    name: s(r.name),
    items: json(r.items_json, []),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function talkingPointFromRow(r: Row): TalkingPoint {
  return {
    id: s(r.id),
    personId: s(r.person_id),
    text: s(r.text),
    taskId: sn(r.task_id),
    done: n(r.done) === 1,
    doneAt: sn(r.done_at),
    sortOrder: n(r.sort_order),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export const TALKING_POINT_INSERT =
  "INSERT INTO talking_points (id, person_id, text, task_id, done, done_at, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)";

export function talkingPointParams(p: TalkingPoint): SqlValue[] {
  return [
    p.id,
    p.personId,
    p.text,
    p.taskId,
    p.done ? 1 : 0,
    p.doneAt,
    p.sortOrder,
    p.createdAt,
    p.updatedAt,
  ];
}

export const CHECKLIST_INSERT =
  "INSERT INTO checklists (id, name, items_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)";

export function checklistParams(c: Checklist): SqlValue[] {
  return [c.id, c.name, JSON.stringify(c.items), c.createdAt, c.updatedAt];
}

export function notificationFromRow(r: Row): Notification {
  return {
    id: s(r.id),
    taskId: sn(r.task_id),
    kind: s(r.kind) as NotificationKind,
    title: s(r.title),
    body: s(r.body),
    fireAt: s(r.fire_at),
    deliveredAt: sn(r.delivered_at),
    readAt: sn(r.read_at),
    createdAt: s(r.created_at),
  };
}
