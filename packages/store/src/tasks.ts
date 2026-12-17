/**
 * Task mutations. Each writes its history in the caller's transaction (see
 * ./context): created, every field change (via core's diffTask), people,
 * attachments, comments. Deleting moves a task to the trash (./trash).
 *
 * Rules kept here:
 *  - Subtasks are one level deep and live in their parent's project and stage.
 *  - Moving a task to another project clears its stage unless one is given.
 *  - A due time needs a due date.
 *  - Completing a recurring task creates the next occurrence (once), without
 *    its blocker links.
 *  - Closing a task records `task_unblocked` on the tasks it was the last
 *    open blocker of (./blockers).
 *  - An open recurring task whose later dates also passed moves to the latest
 *    of them ({@link catchUpRecurring}), so only one reminder remains.
 *  - `@mentions` in title or notes link (and if new, create) people; the
 *    draft is text to paste elsewhere, so its mentions link nobody.
 *  - Waiting on a person (core's waiting.ts): setting `waitingOn` makes the
 *    task waiting and links the person; leaving `waiting` clears it, and so
 *    does removing that person from the task.
 *  - Someday (core's someday.ts): parking a task parks its open subtasks; a
 *    due date change (unless it parks the task too) or `someday: false`
 *    brings it back, with its parked subtasks, none due before it. A new
 *    subtask of a parked task is parked. Parked repeats are not caught up.
 */
import type {
  AddPeopleRequest,
  AttachmentInput,
  BulkRequest,
  CreateTaskRequest,
  MoveTaskRequest,
  PostponeRequest,
  UpdateTaskRequest,
} from "@taskbook/contracts";
import {
  NUDGE_COMMENT,
  TASK_STATUSES,
  addDays,
  applyWaiting,
  attachmentLabel,
  catchUp,
  detectAttachment,
  diffDays,
  diffTask,
  dueAfterCompletion,
  isClockTime,
  isClosed,
  isIsoDate,
  isAllowedUrl,
  isJiraDone,
  isLocalDateTime,
  localDateTimeToInstant,
  normalizeAttachment,
  normalizeJiraStatus,
  JIRA_STATUS_MAX,
  normalizeRecurrence,
  nudgeDate,
  postponeDate,
  splitLocalDateTime,
  warsawToday,
  urlScheme,
  validateRecurrence,
  warsawParts,
  type Attachment,
  type AttachmentData,
  type Comment,
  type DiffNames,
  type ID,
  type Person,
  type Recurrence,
  type Task,
  type TaskStatus,
} from "@taskbook/core";
import { recordUnblocked } from "./blockers";
import { badRequest, notFound, type Tx } from "./context";
import type { SqlValue } from "./driver";
import { clearJiraDone, suggestJiraDone, type StatusChange } from "./jiraDone";
import { ensurePerson, linkMentions, linkPerson, unlinkPerson } from "./people";
import { readSettings } from "./settings";
import { trashTask } from "./trash";
import {
  getProject,
  getStage,
  getPerson,
  getTask,
  inboxProject,
  jiraLinks,
  NOT_SOMEDAY,
  personIdsOf,
  requirePerson,
  requireProject,
  requireStage,
  requireTask,
  subtasksOf,
} from "./reads";
import {
  ATTACHMENT_INSERT,
  TASK_INSERT,
  TASK_UPDATE,
  attachmentFromRow,
  attachmentParams,
  taskFromRow,
  taskParams,
  taskUpdateParams,
} from "./rows";

const MAX_TITLE = 1000;
const MAX_NOTES = 100_000;

/* ------------------------------- validation ------------------------------- */

export function cleanTitle(value: unknown): string {
  if (typeof value !== "string") throw badRequest("title must be text.");
  const title = value.replace(/\s+/g, " ").trim();
  if (!title) throw badRequest("A task needs a title.");
  if (title.length > MAX_TITLE)
    throw badRequest(`title is too long (max ${MAX_TITLE} characters).`);
  return title;
}

function cleanNotes(value: unknown): string {
  if (typeof value !== "string") throw badRequest("notes must be text.");
  if (value.length > MAX_NOTES) throw badRequest("notes are too long.");
  return value;
}

function cleanDraft(value: unknown): string {
  if (typeof value !== "string") throw badRequest("draft must be text.");
  if (value.length > MAX_NOTES) throw badRequest("draft is too long.");
  return value;
}

function checkStarred(value: unknown): boolean {
  if (typeof value !== "boolean")
    throw badRequest("starred must be true or false.");
  return value;
}

function checkStatus(value: unknown): TaskStatus {
  if (!TASK_STATUSES.includes(value as TaskStatus)) {
    throw badRequest(`status must be one of: ${TASK_STATUSES.join(", ")}.`);
  }
  return value as TaskStatus;
}

/** Dates outside this range are almost certainly typos (0026, 2206). */
export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;

function checkYear(date: string, field: string): void {
  const year = Number(date.slice(0, 4));
  if (year < MIN_YEAR || year > MAX_YEAR) {
    throw badRequest(
      `${field} must be between ${MIN_YEAR} and ${MAX_YEAR}, not "${date}".`,
    );
  }
}

function checkDate(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (!isIsoDate(value))
    throw badRequest(
      `${field} must be a date as YYYY-MM-DD, not "${String(value)}".`,
    );
  checkYear(value, field);
  return value;
}

function checkTime(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (!isClockTime(value))
    throw badRequest(
      `${field} must be a time as HH:MM, not "${String(value)}".`,
    );
  return value;
}

function checkReminder(value: unknown): string | null {
  if (value === null) return null;
  if (!isLocalDateTime(value)) {
    throw badRequest(
      `reminderAt must be YYYY-MM-DDTHH:MM (Warsaw time), not "${String(value)}".`,
    );
  }
  checkYear(value.slice(0, 10), "reminderAt");
  return value;
}

/** The person a task may wait on: a known person id, or null. */
function checkWaitingOn(tx: Tx, value: unknown): Person | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string")
    throw badRequest("waitingOn must be a person id (or null to clear it).");
  return requirePerson(tx.db, value);
}

/** A person to wait on only goes with status `waiting` (or no status). */
function checkWaitingStatus(status: unknown, waitingOn: unknown): void {
  if (waitingOn && status !== undefined && status !== "waiting") {
    throw badRequest(
      `A task waiting on someone has status waiting, not ${String(status)}.`,
    );
  }
}

function checkSomeday(value: unknown): boolean {
  if (typeof value !== "boolean")
    throw badRequest("someday must be true or false.");
  return value;
}

function checkRecurrence(value: unknown): Recurrence | null {
  if (value === null) return null;
  const problem = validateRecurrence(value);
  if (problem) throw badRequest(problem);
  return normalizeRecurrence(value as Recurrence);
}

/**
 * A pasted string or attachment fields, as attachment data. A bare Jira key
 * links to `jiraSite` (Settings > Jira) when one is set.
 */
export function resolveAttachment(
  input: AttachmentInput,
  jiraSite = "",
): AttachmentData {
  if (typeof input !== "object" || input === null)
    throw badRequest("An attachment must be an object.");
  const refuse = (value: string) => {
    if (/\s/.test(value)) return;
    const scheme = urlScheme(value);
    if (
      scheme &&
      !isAllowedUrl(value) &&
      !/^(https?|mailto|slack):$/.test(scheme)
    ) {
      throw badRequest(
        `${scheme} links are not allowed: use an http, https, mailto or slack URL.`,
      );
    }
  };
  if (typeof input.url === "string" && input.url.trim()) {
    refuse(input.url);
    if (!isAllowedUrl(input.url))
      throw badRequest(`"${input.url}" is not a valid URL.`);
  }
  if (typeof input.text === "string" && input.text.trim()) {
    refuse(input.text.trim());
    const detected = detectAttachment(input.text.trim(), jiraSite);
    if (!detected) {
      throw badRequest(
        `"${input.text}" is not a URL, a Jira key (ABC-123) or a #channel.`,
      );
    }
    const { text: _text, ...rest } = input;
    const merged = normalizeAttachment(
      { ...detected, ...stripEmpty(rest) },
      jiraSite,
    );
    if (!merged) throw badRequest("That attachment has nothing to point at.");
    return merged;
  }
  const att = normalizeAttachment(input, jiraSite);
  if (!att)
    throw badRequest("An attachment needs a url, a Jira key or a #channel.");
  return att;
}

function stripEmpty<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(
      ([, v]) => v !== undefined && v !== null && v !== "",
    ),
  ) as Partial<T>;
}

/* --------------------------------- helpers -------------------------------- */

export function diffNames(tx: Tx): DiffNames {
  return {
    projectName: (id) => getProject(tx.db, id)?.name ?? id,
    stageName: (id) => getStage(tx.db, id)?.name ?? id,
    taskTitle: (id) => getTask(tx.db, id)?.title ?? id,
    personHandle: (id) => getPerson(tx.db, id)?.handle ?? id,
  };
}

/** One past the last sort order among a task's siblings. */
export function nextSortOrder(
  tx: Tx,
  projectId: ID,
  stageId: ID | null,
  parentId: ID | null,
): number {
  const r = tx.db.get<{ n: SqlValue }>(
    "SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM tasks WHERE project_id = ? AND stage_id IS ? AND parent_id IS ?",
    [projectId, stageId, parentId],
  );
  return Number(r?.n ?? 0);
}

function touchTask(tx: Tx, task: Task, extraProjects: ID[] = []): void {
  tx.touch("tasks", {
    taskIds: [task.id],
    projectIds: [task.projectId, ...extraProjects],
  });
  tx.touch("projects", { projectIds: [task.projectId, ...extraProjects] });
}

/**
 * Add an attachment. A Jira status in `data` (a repeating task's next
 * occurrence copies its links) is kept; otherwise there is none.
 */
export function insertAttachment(
  tx: Tx,
  owner: { taskId: ID } | { projectId: ID },
  data: AttachmentData &
    Partial<Pick<Attachment, "status" | "statusUpdatedAt">>,
): Attachment {
  const taskId = "taskId" in owner ? owner.taskId : null;
  const projectId = "projectId" in owner ? owner.projectId : null;
  const pos = tx.db.get<{ n: SqlValue }>(
    "SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM attachments WHERE task_id IS ? AND project_id IS ?",
    [taskId, projectId],
  );
  const jira = data.kind === "jira";
  const att: Attachment = {
    ...data,
    status: jira ? (data.status ?? "") : "",
    statusUpdatedAt: jira ? (data.statusUpdatedAt ?? null) : null,
    // A copied link (next occurrence) starts without a suggestion.
    doneSuggestedFor: "",
    id: tx.newId(),
    taskId,
    projectId,
    sortOrder: Number(pos?.n ?? 0),
    createdAt: tx.nowIso,
  };
  tx.db.run(ATTACHMENT_INSERT, attachmentParams(att));
  return att;
}

/* --------------------------------- create --------------------------------- */

export interface CreateOptions {
  /** History summary; default `Created "<title>"`. */
  summary?: string;
  /** Override completedAt for a task created closed (import). */
  completedAt?: string | null;
  /** Skip `@mention` linking (the caller links people itself). */
  skipMentions?: boolean;
  /** Link mentions from the title only, not the notes (import). */
  mentionsFromTitleOnly?: boolean;
}

/**
 * The date a task gets when none is given: today, or for a task created
 * already closed (an import) the Warsaw day it was completed.
 */
function defaultDueDate(tx: Tx, completedAt: string | null): string {
  if (completedAt) {
    const at = new Date(completedAt);
    if (!Number.isNaN(at.getTime())) return warsawToday(at);
  }
  return tx.today;
}

/**
 * Give every task without a due date one, so none is left out of the
 * agenda: open tasks today, closed ones the day they were completed. Run
 * when the store opens and after a restore (older builds and backups allowed
 * undated tasks). Each change is recorded like any due date change.
 */
export function fillMissingDueDates(tx: Tx): number {
  const rows = tx.db.all<Record<string, SqlValue>>(
    "SELECT * FROM tasks WHERE due_date IS NULL OR due_date = '' ORDER BY parent_id IS NOT NULL, sort_order",
  );
  for (const row of rows) {
    const before = taskFromRow(row);
    const dueDate = isClosed(before.status)
      ? defaultDueDate(tx, before.completedAt ?? before.updatedAt)
      : tx.today;
    writeTask(tx, before, { ...before, dueDate, dueTime: null });
  }
  return rows.length;
}

export function createTask(
  tx: Tx,
  req: CreateTaskRequest,
  options: CreateOptions = {},
): Task {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const title = cleanTitle(req.title);
  const notes = req.notes === undefined ? "" : cleanNotes(req.notes);
  const draft = req.draft === undefined ? "" : cleanDraft(req.draft);
  const starred = req.starred === undefined ? false : checkStarred(req.starred);

  let parent: Task | null = null;
  if (req.parentId) {
    parent = getTask(tx.db, req.parentId);
    if (!parent) throw notFound("parent task", req.parentId);
    if (parent.parentId)
      throw badRequest(
        "Subtasks are one level deep: that task is already a subtask.",
      );
  }

  const projectId =
    parent?.projectId ??
    (req.projectId
      ? requireProject(tx.db, req.projectId).id
      : inboxProject(tx.db).id);
  if (parent && req.projectId && req.projectId !== parent.projectId) {
    throw badRequest("A subtask lives in its parent's project.");
  }
  let stageId: ID | null = parent ? parent.stageId : null;
  if (!parent && req.stageId) {
    const stage = requireStage(tx.db, req.stageId);
    if (stage.projectId !== projectId)
      throw badRequest(`Stage "${stage.name}" belongs to another project.`);
    stageId = stage.id;
  }

  if (req.status !== undefined) checkStatus(req.status);
  checkWaitingStatus(req.status, req.waitingOn);
  const waitingOn =
    req.waitingOn === undefined ? null : checkWaitingOn(tx, req.waitingOn);
  const waiting = applyWaiting(
    { status: "todo", waitingOn: null, waitingSince: null },
    {
      ...(req.status !== undefined ? { status: req.status } : {}),
      waitingOn: waitingOn?.id ?? null,
    },
    tx.nowIso,
  );
  const status = waiting.status;
  const completedAt = isClosed(status)
    ? options.completedAt === undefined
      ? tx.nowIso
      : options.completedAt
    : null;
  // Every task has a due date: today unless given, so it shows up.
  const dueDate =
    (req.dueDate === undefined ? null : checkDate(req.dueDate, "dueDate")) ??
    defaultDueDate(tx, completedAt);
  const dueTime =
    req.dueTime === undefined ? null : checkTime(req.dueTime, "dueTime");
  const reminderAt =
    req.reminderAt === undefined ? null : checkReminder(req.reminderAt);
  const recurrence =
    req.recurrence === undefined ? null : checkRecurrence(req.recurrence);
  // A subtask of a parked task is parked with it.
  const someday =
    req.someday === undefined
      ? (parent?.someday ?? false)
      : checkSomeday(req.someday);

  const people = [
    ...(req.personIds ?? []).map((id) => requirePerson(tx.db, id)),
    ...(req.handles ?? []).map((h) => ensurePerson(tx, String(h))),
    ...(waiting.waitingOn && waitingOn ? [waitingOn] : []),
  ];
  const jiraSite = readSettings(tx.db).jira.site;
  const attachments = (req.attachments ?? []).map((a) =>
    resolveAttachment(a, jiraSite),
  );

  const task: Task = {
    id: tx.newId(),
    projectId,
    stageId,
    parentId: parent?.id ?? null,
    title,
    notes,
    draft,
    starred,
    status,
    waitingOn: waiting.waitingOn,
    waitingSince: waiting.waitingSince,
    someday,
    dueDate,
    dueTime,
    reminderAt,
    recurrence,
    sortOrder: nextSortOrder(tx, projectId, stageId, parent?.id ?? null),
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
    completedAt,
  };
  tx.db.run(TASK_INSERT, taskParams(task));
  tx.record({
    kind: "task_created",
    entity: "task",
    entityId: task.id,
    taskId: task.id,
    projectId,
    summary: options.summary ?? `Created "${title}"`,
    after: task,
  });
  for (const p of people) linkPerson(tx, task, p, false);
  tx.db.run(
    "UPDATE tasks SET due_changed_at = ?, reminder_changed_at = ? WHERE id = ?",
    [tx.nowIso, tx.nowIso, task.id],
  );
  if (!options.skipMentions) {
    linkMentions(tx, task, false, options.mentionsFromTitleOnly ?? false);
  }
  for (const a of attachments) insertAttachment(tx, { taskId: task.id }, a);
  touchTask(tx, task);
  return task;
}

/* --------------------------------- update --------------------------------- */

/** Write `after` over `before` and record what changed. False when nothing did. */
function writeTask(tx: Tx, before: Task, after: Task): boolean {
  const changes = diffTask(before, after, diffNames(tx));
  const reordered = before.sortOrder !== after.sortOrder;
  if (changes.length === 0 && !reordered) return false;
  if (changes.length > 0) after.updatedAt = tx.nowIso;
  tx.db.run(TASK_UPDATE, taskUpdateParams(after));
  // When the due moment or reminder last moved: the scheduler does not fire
  // for a moment that had already passed when it was set. Coming back from
  // Someday counts as setting both (what passed while parked stays quiet).
  const unparked = before.someday === true && !after.someday;
  if (
    before.dueDate !== after.dueDate ||
    before.dueTime !== after.dueTime ||
    unparked
  ) {
    tx.db.run("UPDATE tasks SET due_changed_at = ? WHERE id = ?", [
      tx.nowIso,
      after.id,
    ]);
  }
  if (before.reminderAt !== after.reminderAt || unparked) {
    tx.db.run("UPDATE tasks SET reminder_changed_at = ? WHERE id = ?", [
      tx.nowIso,
      after.id,
    ]);
  }
  for (const c of changes) {
    tx.record({
      ...c,
      entity: "task",
      entityId: after.id,
      taskId: after.id,
      projectId: after.projectId,
    });
  }
  touchTask(
    tx,
    after,
    before.projectId !== after.projectId ? [before.projectId] : [],
  );
  return true;
}

export function updateTask(tx: Tx, id: ID, patch: UpdateTaskRequest): Task {
  if (typeof patch !== "object" || patch === null)
    throw badRequest("Body must be an object.");
  const before = requireTask(tx.db, id);
  const after: Task = { ...before };

  if (patch.title !== undefined) after.title = cleanTitle(patch.title);
  if (patch.notes !== undefined) after.notes = cleanNotes(patch.notes);
  if (patch.draft !== undefined) after.draft = cleanDraft(patch.draft);
  if (patch.starred !== undefined) after.starred = checkStarred(patch.starred);

  if (patch.parentId !== undefined && patch.parentId !== before.parentId) {
    if (patch.parentId === null) {
      after.parentId = null;
    } else {
      if (patch.parentId === id)
        throw badRequest("A task can't be its own subtask.");
      const parent = requireTask(tx.db, patch.parentId);
      if (parent.parentId)
        throw badRequest(
          "Subtasks are one level deep: that task is already a subtask.",
        );
      if (subtasksOf(tx.db, id).length)
        throw badRequest("A task with subtasks can't become a subtask.");
      after.parentId = parent.id;
      after.projectId = parent.projectId;
      after.stageId = parent.stageId;
    }
  }

  if (patch.projectId !== undefined && patch.projectId !== after.projectId) {
    requireProject(tx.db, patch.projectId);
    if (after.parentId) {
      throw badRequest(
        "A subtask lives in its parent's project: move the parent, or set parentId to null.",
      );
    }
    after.projectId = patch.projectId;
    after.stageId = null;
  }

  if (patch.stageId !== undefined && after.parentId) {
    const parent = requireTask(tx.db, after.parentId);
    if (patch.stageId !== parent.stageId) {
      throw badRequest(
        "A subtask stays in its parent's stage: move the parent, or set parentId to null.",
      );
    }
  }
  if (patch.stageId !== undefined) {
    if (patch.stageId === null) {
      after.stageId = null;
    } else {
      const stage = requireStage(tx.db, patch.stageId);
      if (stage.projectId !== after.projectId) {
        throw badRequest(`Stage "${stage.name}" belongs to another project.`);
      }
      after.stageId = stage.id;
    }
  }

  if (patch.dueDate !== undefined) {
    const due = checkDate(patch.dueDate, "dueDate");
    if (!due)
      throw badRequest(
        "Every task needs a due date: move it to another day instead.",
      );
    after.dueDate = due;
  }
  if (patch.dueTime !== undefined)
    after.dueTime = checkTime(patch.dueTime, "dueTime");
  if (patch.reminderAt !== undefined)
    after.reminderAt = checkReminder(patch.reminderAt);
  if (patch.recurrence !== undefined)
    after.recurrence = checkRecurrence(patch.recurrence);
  // Parking keeps the date; a new date (or `someday: false`) brings it back.
  // An open task made a subtask of a parked task is parked with it.
  if (patch.someday !== undefined) after.someday = checkSomeday(patch.someday);
  else if (after.dueDate !== before.dueDate) after.someday = false;
  else if (
    after.parentId &&
    after.parentId !== before.parentId &&
    !isClosed(after.status) &&
    requireTask(tx.db, after.parentId).someday
  )
    after.someday = true;

  let waitingOn: Person | null = null;
  if (patch.status !== undefined || patch.waitingOn !== undefined) {
    if (patch.status !== undefined) checkStatus(patch.status);
    checkWaitingStatus(patch.status, patch.waitingOn);
    if (patch.waitingOn !== undefined)
      waitingOn = checkWaitingOn(tx, patch.waitingOn);
    Object.assign(
      after,
      applyWaiting(
        before,
        {
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.waitingOn !== undefined
            ? { waitingOn: waitingOn?.id ?? null }
            : {}),
        },
        tx.nowIso,
      ),
    );
    if (isClosed(after.status) && !isClosed(before.status))
      after.completedAt = tx.nowIso;
    if (!isClosed(after.status)) after.completedAt = null;
  }

  const moved =
    after.projectId !== before.projectId ||
    after.stageId !== before.stageId ||
    after.parentId !== before.parentId;
  if (moved)
    after.sortOrder = nextSortOrder(
      tx,
      after.projectId,
      after.stageId,
      after.parentId,
    );

  if (!writeTask(tx, before, after)) return before;

  if (before.someday !== after.someday) followSomeday(tx, after);

  // Subtasks follow their parent's project and stage.
  if (
    after.projectId !== before.projectId ||
    after.stageId !== before.stageId
  ) {
    for (const sub of subtasksOf(tx.db, id)) {
      writeTask(tx, sub, {
        ...sub,
        projectId: after.projectId,
        stageId: after.stageId,
      });
    }
  }

  if (after.title !== before.title || after.notes !== before.notes)
    linkMentions(tx, after);

  // The person waited on is one of the task's people.
  if (waitingOn && after.waitingOn === waitingOn.id)
    linkPerson(tx, after, waitingOn);

  // A blocker closing may leave the tasks it blocked free to go.
  if (isClosed(after.status) && !isClosed(before.status)) {
    recordUnblocked(tx, after);
    // Done with it: reopening does not bring back "Jira done - Complete".
    clearJiraDone(tx, id);
  }

  // The next occurrence starts without blocker links (none are copied). A
  // rule this build cannot read (put in by hand) makes none.
  if (
    after.status === "done" &&
    before.status !== "done" &&
    after.recurrence &&
    !validateRecurrence(after.recurrence)
  ) {
    spawnNextOccurrence(tx, after);
  }
  return requireTask(tx.db, id);
}

/**
 * A task just parked or brought back from Someday: its open subtasks follow.
 * Coming back, a subtask due before the task moves to the task's date.
 */
function followSomeday(tx: Tx, task: Task): void {
  for (const sub of subtasksOf(tx.db, task.id)) {
    if (isClosed(sub.status) || sub.someday === task.someday) continue;
    writeTask(tx, sub, {
      ...sub,
      someday: task.someday,
      ...(!task.someday && sub.dueDate < task.dueDate
        ? { dueDate: task.dueDate }
        : {}),
    });
  }
}

/**
 * The next occurrence of a completed recurring task: a copy (people,
 * attachments, subtasks reset to todo) dated by the rule from the old due
 * date, rolled forward to today at the earliest. Done once per task.
 */
function spawnNextOccurrence(tx: Tx, task: Task): Task | null {
  const already = tx.db.get<{ next_occurrence_id: SqlValue }>(
    "SELECT next_occurrence_id FROM tasks WHERE id = ?",
    [task.id],
  );
  if (already?.next_occurrence_id) return null;
  const rule = task.recurrence!;
  const from = task.dueDate ?? tx.today;
  const next = dueAfterCompletion(rule, task.dueDate, tx.today);
  const shift = diffDays(from, next);

  const reminderAt = task.reminderAt
    ? shiftLocal(task.reminderAt, shift)
    : null;
  const copy = createTask(
    tx,
    {
      title: task.title,
      notes: task.notes,
      draft: task.draft,
      starred: task.starred,
      projectId: task.parentId ? undefined : task.projectId,
      stageId: task.parentId ? undefined : task.stageId,
      parentId: task.parentId,
      dueDate: next,
      dueTime: task.dueTime,
      reminderAt,
      recurrence: rule,
      personIds: personIdsOf(tx.db, task.id),
    },
    {
      summary: `Next occurrence of a repeating task, due ${next}`,
      skipMentions: true,
    },
  );
  for (const a of tx.db.all<Record<string, SqlValue>>(
    "SELECT * FROM attachments WHERE task_id = ? ORDER BY sort_order",
    [task.id],
  )) {
    const {
      id: _id,
      taskId: _t,
      projectId: _p,
      sortOrder: _s,
      createdAt: _c,
      ...data
    } = attachmentFromRow(a);
    insertAttachment(tx, { taskId: copy.id }, data);
  }
  for (const sub of subtasksOf(tx.db, task.id)) {
    createTask(
      tx,
      {
        title: sub.title,
        notes: sub.notes,
        draft: sub.draft,
        starred: sub.starred,
        parentId: copy.id,
        dueDate: sub.dueDate ? addDays(sub.dueDate, shift) : null,
        dueTime: sub.dueDate ? sub.dueTime : null,
        personIds: personIdsOf(tx.db, sub.id),
      },
      {
        summary: `Created with the next occurrence of "${task.title}"`,
        skipMentions: true,
      },
    );
  }
  tx.db.run("UPDATE tasks SET next_occurrence_id = ? WHERE id = ?", [
    copy.id,
    task.id,
  ]);
  return copy;
}

/**
 * Move every open recurring task whose later dates have passed too to the
 * latest of them (see core's `catchUp`): after a few weeks away you see one
 * occurrence, due on its most recent date, not the oldest. Its reminder and
 * subtasks move by the same number of days. The due change is not counted as
 * "set now", so the moved occurrence still notifies at its due time today.
 * A task parked in Someday is left as it is. Returns the tasks moved.
 */
export function catchUpRecurring(tx: Tx): Task[] {
  const rows = tx.db.all<Record<string, SqlValue>>(
    `SELECT id FROM tasks WHERE recurrence IS NOT NULL AND due_date < ? AND status IN ('todo','doing','waiting') AND deleted_at IS NULL AND ${NOT_SOMEDAY} ORDER BY parent_id IS NOT NULL, sort_order`,
    [tx.today],
  );
  const moved: Task[] = [];
  for (const { id } of rows) {
    const before = requireTask(tx.db, String(id));
    if (!before.recurrence || !before.dueDate) continue;
    const step = catchUp(before.recurrence, before.dueDate, tx.today);
    if (!step) continue;
    const shift = diffDays(before.dueDate, step.date);
    const after: Task = {
      ...before,
      dueDate: step.date,
      reminderAt: before.reminderAt
        ? shiftLocal(before.reminderAt, shift)
        : null,
      updatedAt: tx.nowIso,
    };
    tx.db.run(TASK_UPDATE, taskUpdateParams(after));
    for (const sub of subtasksOf(tx.db, after.id)) {
      if (isClosed(sub.status) || !sub.dueDate) continue;
      tx.db.run(
        TASK_UPDATE,
        taskUpdateParams({
          ...sub,
          dueDate: addDays(sub.dueDate, shift),
          reminderAt: sub.reminderAt ? shiftLocal(sub.reminderAt, shift) : null,
          updatedAt: tx.nowIso,
        }),
      );
      touchTask(tx, sub);
    }
    const n = step.missed.length;
    tx.record({
      kind: "occurrences_missed",
      entity: "task",
      entityId: after.id,
      taskId: after.id,
      projectId: after.projectId,
      summary: `Missed ${n === 1 ? "1 occurrence" : `${n} occurrences`} (${step.missed.join(", ")}); now due ${step.date}`,
      before: { dueDate: before.dueDate },
      after: { dueDate: step.date, missed: step.missed },
    });
    touchTask(tx, after);
    moved.push(after);
  }
  return moved;
}

function shiftLocal(value: string, days: number): string {
  const { date, time } = splitLocalDateTime(value);
  return `${addDays(date, days)}T${time}`;
}

/* ---------------------------- status shortcuts ---------------------------- */

export function completeTask(tx: Tx, id: ID): Task {
  return updateTask(tx, id, { status: "done" });
}

export function reopenTask(tx: Tx, id: ID): Task {
  const task = requireTask(tx.db, id);
  if (!isClosed(task.status)) return task;
  return updateTask(tx, id, { status: "todo" });
}

export function postponeTask(tx: Tx, id: ID, req: PostponeRequest): Task {
  const task = requireTask(tx.db, id);
  let by: Parameters<typeof postponeDate>[1];
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  if ("to" in req && req.to !== undefined) {
    if (!isIsoDate(req.to))
      throw badRequest(
        `to must be a date as YYYY-MM-DD, not "${String(req.to)}".`,
      );
    by = { to: req.to };
  } else if ("nextMonday" in req && req.nextMonday) {
    by = { nextMonday: true };
  } else if ("weeks" in req && req.weeks !== undefined) {
    if (!Number.isInteger(req.weeks) || req.weeks < 1 || req.weeks > 520) {
      throw badRequest("weeks must be a whole number from 1.");
    }
    by = { weeks: req.weeks };
  } else if ("days" in req && req.days !== undefined) {
    if (!Number.isInteger(req.days) || req.days < 1 || req.days > 3650) {
      throw badRequest("days must be a whole number from 1.");
    }
    by = { days: req.days };
  } else {
    throw badRequest("Postpone needs one of: days, weeks, nextMonday, to.");
  }
  const dueDate = postponeDate(task.dueDate, by, {
    today: tx.today,
    weekendAware: req.weekendAware ?? true,
  });
  return updateTask(tx, id, { dueDate });
}

/* ---------------------------------- move ---------------------------------- */

export function moveTask(tx: Tx, id: ID, req: MoveTaskRequest): Task {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const patch: UpdateTaskRequest = {};
  if (req.projectId !== undefined) patch.projectId = req.projectId;
  if (req.stageId !== undefined) patch.stageId = req.stageId;
  let task = updateTask(tx, id, patch);
  if (req.index === undefined) return task;
  if (!Number.isInteger(req.index) || req.index < 0)
    throw badRequest("index must be a whole number from 0.");

  const siblings = tx.db
    .all<{ id: string; sort_order: number }>(
      "SELECT id, sort_order FROM tasks WHERE project_id = ? AND stage_id IS ? AND parent_id IS ? AND id <> ? AND deleted_at IS NULL ORDER BY sort_order, created_at",
      [task.projectId, task.stageId, task.parentId, id],
    )
    .map((r) => r.id);
  siblings.splice(Math.min(req.index, siblings.length), 0, id);
  let changed = false;
  siblings.forEach((sid, i) => {
    const row = tx.db.get<{ sort_order: number }>(
      "SELECT sort_order FROM tasks WHERE id = ?",
      [sid],
    );
    if (Number(row?.sort_order) !== i) {
      tx.db.run("UPDATE tasks SET sort_order = ? WHERE id = ?", [i, sid]);
      changed = true;
    }
  });
  if (changed) {
    const stage = task.stageId ? getStage(tx.db, task.stageId)?.name : null;
    tx.record({
      kind: "reordered",
      entity: "task",
      entityId: id,
      taskId: id,
      projectId: task.projectId,
      summary: `Moved to position ${siblings.indexOf(id) + 1}${stage ? ` in stage "${stage}"` : ""}`,
      after: siblings.indexOf(id),
    });
    touchTask(tx, task);
    task = requireTask(tx.db, id);
  }
  return task;
}

/* ------------------------------ people, links ----------------------------- */

export function addPeople(tx: Tx, id: ID, req: AddPeopleRequest): Task {
  const task = requireTask(tx.db, id);
  const people = [
    ...(req.personIds ?? []).map((pid) => requirePerson(tx.db, pid)),
    ...(req.handles ?? []).map((h) => ensurePerson(tx, String(h))),
  ];
  if (people.length === 0)
    throw badRequest("Give personIds or handles to add.");
  for (const p of people) linkPerson(tx, task, p);
  return task;
}

/** Remove a person from a task; a task waiting on them waits on nobody named. */
export function removePerson(tx: Tx, taskId: ID, personId: ID): void {
  if (requireTask(tx.db, taskId).waitingOn === personId)
    updateTask(tx, taskId, { waitingOn: null });
  unlinkPerson(tx, taskId, personId);
}

/**
 * Nudge a waiting task: leave a "Nudged" comment and move its follow-up (due)
 * date on by two working days (core's nudgeDate). Copying the draft to send
 * is up to the caller.
 */
export function nudgeTask(tx: Tx, id: ID): Task {
  const task = requireTask(tx.db, id);
  if (task.status !== "waiting")
    throw badRequest("Only a waiting task can be nudged.");
  addComment(tx, id, NUDGE_COMMENT);
  return updateTask(tx, id, { dueDate: nudgeDate(task.dueDate, tx.today) });
}

export function addTaskAttachment(
  tx: Tx,
  taskId: ID,
  input: AttachmentInput,
): Attachment {
  const task = requireTask(tx.db, taskId);
  const att = insertAttachment(
    tx,
    { taskId },
    resolveAttachment(input, readSettings(tx.db).jira.site),
  );
  tx.record({
    kind: "attachment_added",
    entity: "task",
    entityId: taskId,
    taskId,
    projectId: task.projectId,
    summary: `Attached ${attachmentLabel(att)}`,
    after: att,
  });
  touchTask(tx, task);
  return att;
}

/** Remove an attachment from a task or a project. */
export function removeAttachment(tx: Tx, attachmentId: ID): void {
  const row = tx.db.get<Record<string, SqlValue>>(
    "SELECT * FROM attachments WHERE id = ?",
    [attachmentId],
  );
  if (!row) throw notFound("attachment", attachmentId);
  const att = attachmentFromRow(row);
  tx.db.run("DELETE FROM attachments WHERE id = ?", [attachmentId]);
  if (att.taskId) {
    const task = requireTask(tx.db, att.taskId);
    tx.record({
      kind: "attachment_removed",
      entity: "task",
      entityId: task.id,
      taskId: task.id,
      projectId: task.projectId,
      summary: `Removed ${attachmentLabel(att)}`,
      before: att,
    });
    touchTask(tx, task);
  } else if (att.projectId) {
    tx.record({
      kind: "attachment_removed",
      entity: "project",
      entityId: att.projectId,
      projectId: att.projectId,
      summary: `Removed link ${attachmentLabel(att)}`,
      before: att,
    });
    tx.touch("projects", { projectIds: [att.projectId] });
  }
}

/**
 * Write a Jira attachment's status (see setAttachmentStatus), without
 * suggesting anything yet: a batch suggests once all its statuses are in.
 * A real change forgets the "Jira done" suggestion the link remembered,
 * except a move from one done-like status to another while it shows.
 */
function writeAttachmentStatus(
  tx: Tx,
  attachmentId: ID,
  value: unknown,
): StatusChange {
  if (value !== null && typeof value !== "string")
    throw badRequest("status must be text (or null to clear it).");
  const raw = value ?? "";
  if (raw.length > JIRA_STATUS_MAX * 4)
    throw badRequest(`A Jira status is at most ${JIRA_STATUS_MAX} characters.`);
  const row = tx.db.get<Record<string, SqlValue>>(
    "SELECT * FROM attachments WHERE id = ?",
    [attachmentId],
  );
  if (!row) throw notFound("attachment", attachmentId);
  const before = attachmentFromRow(row);
  if (before.kind !== "jira")
    throw badRequest("Only Jira attachments have a status.");
  const status = normalizeJiraStatus(raw);
  const changed = before.status !== status;
  // A live suggestion survives a move between done-like statuses
  // (Resolved -> Closed); any other change forgets it.
  const live =
    before.doneSuggestedFor !== "" && before.doneSuggestedFor === before.status;
  const after: Attachment = {
    ...before,
    status,
    statusUpdatedAt: status ? tx.nowIso : null,
    doneSuggestedFor: !changed
      ? before.doneSuggestedFor
      : live && isJiraDone(before.status) && isJiraDone(status)
        ? status
        : "",
  };
  tx.db.run(
    "UPDATE attachments SET status = ?, status_updated_at = ?, done_suggested_for = ? WHERE id = ?",
    [after.status, after.statusUpdatedAt, after.doneSuggestedFor, attachmentId],
  );
  const label = attachmentLabel(after);
  const summary = status
    ? before.status
      ? `${label} is now ${status} (was ${before.status})`
      : `${label} is ${status}`
    : `Cleared the status of ${label}`;
  if (after.taskId) {
    const task = requireTask(tx.db, after.taskId);
    if (changed)
      tx.record({
        kind: "attachment_changed",
        entity: "task",
        entityId: task.id,
        taskId: task.id,
        projectId: task.projectId,
        summary,
        before: { key: before.key, status: before.status },
        after: { key: after.key, status: after.status },
      });
    touchTask(tx, task);
  } else if (after.projectId) {
    if (changed)
      tx.record({
        kind: "attachment_changed",
        entity: "project",
        entityId: after.projectId,
        projectId: after.projectId,
        summary,
        before: { key: before.key, status: before.status },
        after: { key: after.key, status: after.status },
      });
    tx.touch("projects", { projectIds: [after.projectId] });
  }
  return { before, after };
}

/** An attachment as stored now. */
function readAttachment(tx: Tx, id: ID): Attachment {
  const row = tx.db.get<Record<string, SqlValue>>(
    "SELECT * FROM attachments WHERE id = ?",
    [id],
  );
  if (!row) throw notFound("attachment", id);
  return attachmentFromRow(row);
}

/**
 * Set (or clear, with `""` or null) a Jira attachment's ticket status. The
 * time is stamped even when the status is unchanged - it says when the status
 * was last checked - but only a real change is written to history. A change
 * to a done-like status from anyone but the user may suggest completing the
 * task (./jiraDone.ts).
 */
export function setAttachmentStatus(
  tx: Tx,
  attachmentId: ID,
  value: unknown,
): Attachment {
  return setAttachmentStatuses(tx, [attachmentId], value)[0]!;
}

/** The same status on several attachments (one ticket on many tasks). */
export function setAttachmentStatuses(
  tx: Tx,
  attachmentIds: readonly ID[],
  value: unknown,
): Attachment[] {
  const changes = attachmentIds.map((id) =>
    writeAttachmentStatus(tx, id, value),
  );
  suggestJiraDone(tx, changes);
  return attachmentIds.map((id) => readAttachment(tx, id));
}

/**
 * Statuses read from Jira (key -> status name), stored on every Jira link to
 * those keys on open tasks and live projects. Returns how many links changed;
 * the rest only have their time refreshed.
 */
export function applyJiraStatuses(
  tx: Tx,
  statuses: Readonly<Record<string, string>>,
): number {
  const changes: StatusChange[] = [];
  for (const a of jiraLinks(tx.db)) {
    const status = statuses[a.key];
    if (status === undefined) continue;
    changes.push(writeAttachmentStatus(tx, a.id, status));
  }
  suggestJiraDone(tx, changes);
  return changes.filter((c) => c.before.status !== c.after.status).length;
}

export function addComment(tx: Tx, taskId: ID, text: unknown): Comment {
  const task = requireTask(tx.db, taskId);
  if (typeof text !== "string" || !text.trim())
    throw badRequest("A comment needs text.");
  if (text.length > 20_000) throw badRequest("That comment is too long.");
  const comment: Comment = {
    id: tx.newId(),
    taskId,
    text: text.trim(),
    actor: tx.actor,
    createdAt: tx.nowIso,
  };
  tx.db.run(
    "INSERT INTO comments (id, task_id, text, actor, created_at) VALUES (?, ?, ?, ?, ?)",
    [comment.id, taskId, comment.text, comment.actor, comment.createdAt],
  );
  const short =
    comment.text.length > 140 ? `${comment.text.slice(0, 139)}…` : comment.text;
  tx.record({
    kind: "comment_added",
    entity: "task",
    entityId: taskId,
    taskId,
    projectId: task.projectId,
    summary: `Comment: ${short}`,
    after: comment.text,
  });
  touchTask(tx, task);
  return comment;
}

/* ---------------------------------- bulk ---------------------------------- */

export function bulk(tx: Tx, req: BulkRequest): ID[] {
  if (typeof req !== "object" || req === null || !Array.isArray(req.ids)) {
    throw badRequest("Bulk needs ids (a list) and an action.");
  }
  const ids = [...new Set(req.ids.map(String))];
  for (const id of ids) requireTask(tx.db, id);
  switch (req.action) {
    case "postpone":
      for (const id of ids)
        postponeTask(tx, id, { ...req.by, weekendAware: req.weekendAware });
      return ids;
    case "move":
      for (const id of ids) {
        const t = requireTask(tx.db, id);
        // A subtask whose parent is moved along follows it.
        if (t.parentId && ids.includes(t.parentId)) continue;
        if (t.parentId) {
          throw badRequest(
            `"${t.title}" is a subtask: it moves with its parent. Select the parent instead.`,
          );
        }
        updateTask(tx, id, {
          projectId: req.projectId,
          ...(req.stageId !== undefined ? { stageId: req.stageId } : {}),
        });
      }
      return ids;
    case "status":
      for (const id of ids) updateTask(tx, id, { status: req.status });
      return ids;
    case "star": {
      const starred = checkStarred(req.starred);
      // Only the tasks whose star changes.
      const changed = ids.filter(
        (id) => requireTask(tx.db, id).starred !== starred,
      );
      for (const id of changed) updateTask(tx, id, { starred });
      return changed;
    }
    case "someday": {
      // Closed tasks are not due anyway: only open ones are parked.
      const parked: ID[] = [];
      for (const id of ids) {
        const t = getTask(tx.db, id);
        if (!t || isClosed(t.status) || t.someday) continue;
        updateTask(tx, id, { someday: true });
        parked.push(id);
      }
      return parked;
    }
    case "schedule": {
      const dueDate = checkDate(req.dueDate, "dueDate");
      if (!dueDate) throw badRequest("Schedule needs a dueDate.");
      for (const id of ids) updateTask(tx, id, { dueDate, someday: false });
      return ids;
    }
    case "delete": {
      // To the trash, as a single delete. A subtask whose parent is
      // selected goes with it, so each id returned restores on its own.
      const deleted: ID[] = [];
      for (const id of ids) {
        const t = getTask(tx.db, id);
        if (!t || (t.parentId && ids.includes(t.parentId))) continue;
        trashTask(tx, id);
        deleted.push(id);
      }
      return deleted;
    }
    default:
      throw badRequest(
        "action must be postpone, move, status, star, someday, schedule or delete.",
      );
  }
}

/** The instant a task's due notification fires: due date at due time or 09:00. */
export function dueInstant(
  task: Pick<Task, "dueDate" | "dueTime">,
  defaultTime = "09:00",
): Date | null {
  if (!task.dueDate) return null;
  return localDateTimeToInstant(
    `${task.dueDate}T${task.dueTime ?? defaultTime}`,
  );
}

/** Warsaw `YYYY-MM-DDTHH:MM` of an instant (for reminder pickers). */
export function toLocalDateTime(instant: Date): string {
  const { date, time } = warsawParts(instant);
  return `${date}T${time}`;
}
