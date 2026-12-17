/**
 * The store: one object the host and the MCP tools talk to.
 *
 * Reads are plain queries. Every write goes through {@link Store.mutate}: one
 * transaction holding the change and its history events, then - only after
 * commit - one {@link ChangeEvent} to the listeners (the host's SSE hub).
 * The clock and id factory are injectable so tests can pin "today".
 */
import type {
  AchievementList,
  AddPeopleRequest,
  AddTalkingPointRequest,
  ApplyChecklistResponse,
  ApplyTemplateRequest,
  ApplyTemplateResponse,
  AttachmentInput,
  Bootstrap,
  BulkRequest,
  ChangeEvent,
  CreateChecklistRequest,
  CreatePersonRequest,
  CreateProjectFromTemplateRequest,
  CreateProjectRequest,
  CreateStageRequest,
  CreateTaskRequest,
  CreateTemplateRequest,
  HistoryPage,
  ImportReport,
  MoveTaskRequest,
  NotificationList,
  PersonDetail,
  PersonView,
  PostponeRequest,
  ProjectView,
  QuickAddBatchRequest,
  QuickAddBatchResponse,
  QuickAddRequest,
  QuickAddResponse,
  SaveChecklistRequest,
  SaveTemplateRequest,
  TalkingPointList,
  SearchResults,
  SettingsPatch,
  SimilarTask,
  SimilarTasksItem,
  SimilarTasksRequest,
  SimilarTasksResponse,
  TaskDetail,
  TaskView,
  TimelineView,
  TemplateSummary,
  TrashList,
  UpdatePersonRequest,
  UpdateProjectRequest,
  UpdateStageRequest,
  UpdateTaskRequest,
  UpdateChecklistRequest,
  UpdateTemplateRequest,
  UpdateTalkingPointRequest,
  AgendaView,
  BackupFile,
  FocusState,
  UnblockedTask,
} from "@taskbook/contracts";
import {
  detectAttachment,
  duplicateProbe,
  findSimilar,
  similarWithin,
  SIMILAR_LIMIT,
  type AttachmentData,
  type DuplicateProbe,
  HISTORY_RETENTION,
  TRASH_DAYS,
  undoPlan,
  parseGoogleDocMarkdown,
  parseQuickAdd,
  quickAddLineDone,
  splitQuickAddLines,
  QUICK_ADD_MAX_LINES,
  warsawParts,
  warsawToday,
  type Actor,
  type Attachment,
  type Comment,
  type FocusSession,
  type ID,
  type IsoDate,
  type Notification,
  type Person,
  type Project,
  type QuickAddContext,
  type QuickAddResult,
  type Settings,
  type Stage,
  type StageSpan,
  type Task,
  type TaskFilter,
  type TaskSort,
  type Checklist,
  type TalkingPoint,
  type Template,
} from "@taskbook/core";
import {
  achievementList,
  backfillCompletionLog,
  recordCompletions,
} from "./achievements";
import { exportBackup, restoreBackup } from "./backup";
import { addBlocker, removeBlocker } from "./blockers";
import {
  badRequest,
  conflict,
  createTx,
  notFound,
  type ChangeSet,
  type Tx,
} from "./context";
import { historyFromRow } from "./rows";
import type { SqliteDriver } from "./driver";
import {
  activeFocusTaskId,
  dismissFocus,
  endFocusOfClosedTasks,
  extendFocus,
  settleDueFocus,
  focusState,
  pauseFocus,
  resumeFocus,
  startFocus,
  stopFocus,
} from "./focus";
import { applyImportPlan } from "./importApply";
import {
  insertNotification,
  listNotifications,
  markAllRead,
  markDelivered,
  markRead,
  unreadCount,
  type NewNotification,
} from "./notifications";
import { createPerson, deletePerson, updatePerson } from "./people";
import {
  addProjectLink,
  createProject,
  createStage,
  deleteProject,
  deleteStage,
  ensureInbox,
  reorderProjects,
  reorderStages,
  updateProject,
  updateStage,
} from "./projects";
import * as reads from "./reads";
import { getMeta, migrate, setMeta } from "./schema";
import {
  applySettingsPatch,
  inferJiraSite,
  readSettings,
  writeSettings,
} from "./settings";
import {
  addComment,
  addPeople,
  addTaskAttachment,
  applyJiraStatuses,
  bulk,
  catchUpRecurring,
  completeTask,
  createTask,
  fillMissingDueDates,
  moveTask,
  nudgeTask,
  postponeTask,
  removeAttachment,
  removePerson,
  reopenTask,
  setAttachmentStatus,
  setAttachmentStatuses,
  updateTask,
} from "./tasks";
import { dismissJiraDone } from "./jiraDone";
import {
  deleteForever,
  emptyTrash,
  purgeTrash,
  restoreTask,
  trashList,
  trashTask,
} from "./trash";
import { historySeq, undoChanges, undoToken } from "./undo";
import {
  applyTemplate,
  createProjectFromTemplate,
  createTemplate,
  deleteTemplate,
  saveTemplateFromProject,
  seedExampleTemplate,
  updateTemplate,
} from "./templates";
import {
  allChecklists,
  applyChecklist,
  createChecklist,
  deleteChecklist,
  requireChecklist,
  saveChecklistFromTask,
  seedExampleChecklist,
  updateChecklist,
} from "./checklists";
import {
  addTalkingPoint,
  deleteTalkingPoint,
  reorderTalkingPoints,
  requireTalkingPoint,
  talkingPointList,
  updateTalkingPoint,
} from "./talkingPoints";

export interface StoreOptions {
  now?: () => Date;
  newId?: () => string;
}

export type ChangeListener = (event: ChangeEvent) => void;

class DryRunRollback extends Error {}

/**
 * The task a parsed quick-add line creates. The list's project and stage
 * apply when the line names none; `extra` fields are added (a due date,
 * time or repeat in them overrides the line's).
 */
function quickAddTask(
  parsed: QuickAddResult,
  req: { projectId?: ID; stageId?: ID | null; parentId?: ID | null },
  extra: Omit<
    CreateTaskRequest,
    "title" | "projectId" | "stageId" | "parentId"
  >,
): CreateTaskRequest {
  const projectId = parsed.projectId ?? req.projectId;
  const stageId =
    parsed.stageId ??
    (parsed.projectId && parsed.projectId !== req.projectId
      ? null
      : req.stageId);
  return {
    ...extra,
    title: parsed.title,
    projectId,
    stageId: stageId ?? null,
    parentId: req.parentId ?? null,
    dueDate: extra.dueDate !== undefined ? extra.dueDate : parsed.dueDate,
    dueTime: extra.dueTime !== undefined ? extra.dueTime : parsed.dueTime,
    recurrence:
      extra.recurrence !== undefined ? extra.recurrence : parsed.recurrence,
    starred: extra.starred !== undefined ? extra.starred : parsed.starred,
    // "someday" in the line parks it; an explicit someday wins.
    someday: extra.someday ?? (parsed.someday ? true : undefined),
    handles: [...parsed.people.map((p) => p.handle), ...(extra.handles ?? [])],
    attachments: [...parsed.attachments, ...(extra.attachments ?? [])],
  };
}

export class Store {
  readonly db: SqliteDriver;
  readonly schemaVersion: number;
  private readonly clock: () => Date;
  private readonly makeId: () => string;
  private readonly listeners = new Set<ChangeListener>();
  /**
   * When this store was opened (ms): a focus session that ran out before
   * then ran out while the app was not running.
   */
  readonly openedAt: number;

  /**
   * Migrate, then seed the Inbox and (once each) the example template and
   * checklist, take a never-set Jira site from the Jira links (settings.ts),
   * and date any task left without a due date by an older build.
   */
  constructor(db: SqliteDriver, options: StoreOptions = {}) {
    this.db = db;
    this.clock = options.now ?? (() => new Date());
    this.makeId = options.newId ?? (() => globalThis.crypto.randomUUID());
    this.openedAt = this.clock().getTime();
    this.schemaVersion = migrate(db);
    backfillCompletionLog(db);
    inferJiraSite(db);
    this.seed();
    this.fillMissingDueDates();
    this.pruneHistory();
  }

  /**
   * Drop history beyond {@link HISTORY_RETENTION}: older than its days, or
   * past its newest-events cap. Returns how many events went. Maintenance,
   * not a change of anything history describes, so it records no event.
   */
  pruneHistory(): number {
    return this.mutate("system", (tx) => {
      const cutoff = new Date(
        tx.now.getTime() - HISTORY_RETENTION.days * 86_400_000,
      ).toISOString();
      const top = tx.db.get<{ s: number | null }>(
        "SELECT MAX(seq) AS s FROM history",
      );
      const keepAbove = Number(top?.s ?? 0) - HISTORY_RETENTION.maxEvents;
      const before = tx.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM history",
      );
      tx.db.run("DELETE FROM history WHERE at < ? OR seq <= ?", [
        cutoff,
        keepAbove,
      ]);
      const after = tx.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM history",
      );
      const removed = Number(before?.n ?? 0) - Number(after?.n ?? 0);
      if (removed > 0) tx.touch("history");
      return removed;
    });
  }

  /**
   * Undo one history event: put the fields it changed back to their old
   * values, as a new change (with its own history). Refused when the event
   * cannot be undone or the entity has changed since.
   */
  undoHistory(eventId: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => {
      const row = tx.db.get("SELECT * FROM history WHERE id = ?", [eventId]);
      if (!row) throw notFound("history event", eventId);
      const plan = undoPlan(historyFromRow(row));
      if (!plan) throw badRequest("This change cannot be undone.");
      const current: Record<string, unknown> | null =
        plan.entity === "task"
          ? (reads.getTask(tx.db, plan.id) as never)
          : plan.entity === "project"
            ? (reads.getProject(tx.db, plan.id) as never)
            : plan.entity === "stage"
              ? (reads.getStage(tx.db, plan.id) as never)
              : (reads.getPerson(tx.db, plan.id) as never);
      if (!current) throw conflict(`That ${plan.entity} no longer exists.`);
      const norm = (k: string, v: unknown) =>
        JSON.stringify(k === "draft" ? (v ?? "") : (v ?? null));
      for (const [k, v] of Object.entries(plan.expect)) {
        if (norm(k, current[k]) !== norm(k, v))
          throw conflict("It has changed since; undo the newer change first.");
      }
      const patch = plan.patch as never;
      if (plan.entity === "task") updateTask(tx, plan.id, patch);
      else if (plan.entity === "project") updateProject(tx, plan.id, patch);
      else if (plan.entity === "stage") updateStage(tx, plan.id, patch);
      else updatePerson(tx, plan.id, patch);
    });
  }

  /**
   * Run writes the page may want to take back (`write` must not await):
   * returns its result and a token for {@link undo}, or null when nothing
   * it changed can be undone (see undo.ts).
   */
  undoable<T>(write: () => T): { result: T; token: string | null } {
    const from = historySeq(this.db);
    const result = write();
    return { result, token: undoToken(this.db, from) };
  }

  /**
   * Undo the changes behind tokens from {@link undoable}, newest first, as
   * one new change. Refused (nothing undone) when one has changed since.
   */
  undo(tokens: readonly string[], actor: Actor = "user"): void {
    this.mutate(actor, (tx) => undoChanges(tx, tokens));
  }

  /** Every task has a due date: give undated ones today (see tasks.ts). */
  fillMissingDueDates(): number {
    return this.mutate("system", (tx) => fillMissingDueDates(tx));
  }

  private seed(): void {
    this.db.transaction(() => {
      const { tx } = this.tx("user");
      ensureInbox(tx);
      if (getMeta(this.db, "seeded_example_template") === null) {
        seedExampleTemplate(tx);
        setMeta(this.db, "seeded_example_template", tx.nowIso);
      }
      if (getMeta(this.db, "seeded_example_checklist") === null) {
        seedExampleChecklist(tx);
        setMeta(this.db, "seeded_example_checklist", tx.nowIso);
      }
    });
  }

  now(): Date {
    return this.clock();
  }

  today(): IsoDate {
    return warsawToday(this.clock());
  }

  newId(): string {
    return this.makeId();
  }

  /* ------------------------------ plumbing ------------------------------ */

  onChange(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private tx(actor: Actor): { tx: Tx; changes: ChangeSet } {
    const now = this.clock();
    return createTx(this.db, actor, now, warsawToday(now), this.makeId);
  }

  /** Run a write in one transaction; tell listeners after it commits. */
  mutate<T>(actor: Actor, fn: (tx: Tx) => T): T {
    const { tx, changes } = this.tx(actor);
    const result = this.db.transaction(() => {
      const focusTask = activeFocusTaskId(this.db);
      const r = fn(tx);
      // A focus session stops with its task (done, cancelled, gone).
      endFocusOfClosedTasks(tx, changes.taskIds);
      // Deleting its task (or project) took the session with it.
      if (focusTask && activeFocusTaskId(this.db) === null)
        tx.touch("focus", { taskIds: [focusTask] });
      // Badges come with the completions that earn them, same transaction.
      if (changes.completedTaskIds.size)
        changes.unlocked = recordCompletions(tx, changes.completedTaskIds);
      return r;
    });
    this.emit(changes, tx.nowIso);
    return result;
  }

  /** Run a write and roll it back: what it would return, nothing written. */
  dryRun<T>(actor: Actor, fn: (tx: Tx) => T): T {
    const { tx } = this.tx(actor);
    let result: T | undefined;
    try {
      this.db.transaction(() => {
        result = fn(tx);
        throw new DryRunRollback();
      });
    } catch (err) {
      if (!(err instanceof DryRunRollback)) throw err;
    }
    return result as T;
  }

  private emit(changes: ChangeSet, at: string): void {
    if (changes.entities.size === 0) return;
    const event: ChangeEvent = {
      type: "change",
      actor: changes.actor,
      entities: [...changes.entities].sort(),
      taskIds: [...changes.taskIds],
      projectIds: [...changes.projectIds],
      at,
    };
    const completed = this.completedViews(changes.completedTaskIds);
    if (completed.length) event.completed = completed;
    if (changes.unlocked.length) event.achievements = changes.unlocked;
    const unblocked = this.unblockedTasks(changes.unblocked);
    if (unblocked.length) event.unblocked = unblocked;
    for (const l of this.listeners) {
      try {
        l(event);
      } catch {
        // A listener's failure must not undo or block a committed change.
      }
    }
  }

  /** The tasks a change marked done that are still done after it. */
  private completedViews(ids: ReadonlySet<ID>): TaskView[] {
    if (ids.size === 0) return [];
    try {
      const tasks = [...ids]
        .map((id) => reads.getTask(this.db, id))
        .filter((t): t is Task => t?.status === "done");
      return reads.taskViews(this.db, tasks);
    } catch {
      // The broadcast must not fail a committed change.
      return [];
    }
  }

  /** The tasks a change unblocked that are still open and unblocked after it. */
  private unblockedTasks(map: ReadonlyMap<ID, ID | null>): UnblockedTask[] {
    if (map.size === 0) return [];
    try {
      const blocked = reads.blockedTaskIds(this.db);
      return [...map]
        .map(([id, by]) => ({ task: reads.getTask(this.db, id), by }))
        .filter(
          ({ task }) =>
            task !== null &&
            task.status !== "done" &&
            task.status !== "cancelled" &&
            !blocked.has(task.id),
        )
        .map(({ task, by }) => ({ id: task!.id, title: task!.title, by }));
    } catch {
      // The broadcast must not fail a committed change.
      return [];
    }
  }

  /* -------------------------------- reads ------------------------------- */

  bootstrap(version: string): Bootstrap {
    // One clock reading: at midnight the day and its count must agree.
    const today = this.today();
    return {
      version,
      today,
      doneToday: reads.doneOn(this.db, today),
      projects: this.listProjects({ includeArchived: true }),
      people: this.listPeople(),
      templates: this.listTemplates(),
      settings: this.settings(),
      unreadNotifications: unreadCount(this.db),
    };
  }

  /** Every badge with its state and the totals behind them. */
  achievements(): AchievementList {
    return achievementList(this.db, this.today());
  }

  inbox(): Project {
    return reads.inboxProject(this.db);
  }

  listProjects(options: { includeArchived?: boolean } = {}): ProjectView[] {
    const projects = reads
      .allProjects(this.db)
      .filter((p) => options.includeArchived || p.status !== "archived");
    return reads.projectViews(this.db, projects, this.today());
  }

  /**
   * Every project's name by id (archived ones too), without counts,
   * readiness or health: for callers that only name projects.
   */
  projectNames(): Map<ID, string> {
    return new Map(reads.allProjects(this.db).map((p) => [p.id, p.name]));
  }

  /**
   * Every project (archived ones too) with its stages, without counts,
   * readiness or health: for resolving names and naming stages.
   */
  projectsWithStages(): (Project & { stages: Stage[] })[] {
    return reads.projectsWithStages(this.db);
  }

  getProject(id: ID): ProjectView {
    return reads.projectViews(
      this.db,
      [reads.requireProject(this.db, id)],
      this.today(),
    )[0];
  }

  /**
   * Active and paused projects with their stages' spans; with from / to,
   * only stages whose span overlaps that range.
   */
  timeline(query: { from?: IsoDate; to?: IsoDate } = {}): TimelineView {
    return reads.timeline(this.db, this.today(), query);
  }

  /**
   * A project's stages with their spans, in stage order (any status). Their
   * readiness is on the project view.
   */
  stageSpans(projectId: ID): (Stage & { span: StageSpan | null })[] {
    reads.requireProject(this.db, projectId);
    return reads.spannedStages(
      reads.stagesOf(this.db, projectId),
      reads.stageTaskRanges(this.db, [projectId]),
    );
  }

  listTasks(
    filter: TaskFilter = {},
    sort: TaskSort = "due",
    limit?: number,
  ): TaskView[] {
    return reads.listTasks(this.db, this.today(), filter, sort, limit);
  }

  getTask(id: ID): TaskDetail {
    return reads.taskDetail(this.db, id, this.today());
  }

  taskView(id: ID): TaskView {
    return reads.taskViews(this.db, [reads.requireTask(this.db, id)])[0];
  }

  agenda(days = 7): AgendaView {
    return reads.agenda(this.db, this.today(), days);
  }

  listPeople(): PersonView[] {
    return reads.peopleViews(this.db, reads.allPeople(this.db));
  }

  getPerson(id: ID): PersonDetail {
    return reads.personDetail(this.db, id, this.today());
  }

  /**
   * A person's 1:1 talking points: open ones in order, and those checked in
   * the last 30 days (every checked one with `allDiscussed`).
   */
  talkingPoints(personId: ID, allDiscussed = false): TalkingPointList {
    return talkingPointList(this.db, personId, this.today(), allDiscussed);
  }

  getTalkingPoint(id: ID): TalkingPoint {
    return requireTalkingPoint(this.db, id);
  }

  listTemplates(): TemplateSummary[] {
    return reads.allTemplates(this.db).map(reads.templateSummary);
  }

  getTemplate(id: ID): Template {
    return reads.requireTemplate(this.db, id);
  }

  allTemplates(): Template[] {
    return reads.allTemplates(this.db);
  }

  /** Every checklist, by name. */
  listChecklists(): Checklist[] {
    return allChecklists(this.db);
  }

  getChecklist(id: ID): Checklist {
    return requireChecklist(this.db, id);
  }

  history(filter: reads.HistoryFilter = {}): HistoryPage {
    return reads.queryHistory(this.db, filter);
  }

  search(query: string, limit?: number): SearchResults {
    return reads.search(this.db, query, this.today(), limit);
  }

  settings(): Settings {
    return readSettings(this.db);
  }

  notifications(
    options: { unreadOnly?: boolean; limit?: number } = {},
  ): NotificationList {
    return {
      notifications: listNotifications(this.db, options),
      unread: unreadCount(this.db),
    };
  }

  exportBackup(appVersion: string): BackupFile {
    return exportBackup(this.db, appVersion, this.clock().toISOString());
  }

  /**
   * Raw open tasks, for the notification scheduler: tasks parked in Someday
   * are left out (they never notify).
   */
  openTasks(): Task[] {
    return reads
      .allTasks(this.db)
      .filter(
        (t) => t.status !== "done" && t.status !== "cancelled" && !t.someday,
      );
  }

  /** How many open tasks are parked in Someday (the monthly review). */
  somedayCount(): number {
    return reads.somedayCount(this.db);
  }

  /**
   * When each open task's due moment and reminder were last set (ISO
   * instants; created-at for rows that predate tracking).
   */
  scheduleTimes(): Map<
    ID,
    { dueChangedAt: string; reminderChangedAt: string }
  > {
    const out = new Map<
      ID,
      { dueChangedAt: string; reminderChangedAt: string }
    >();
    for (const r of this.db.all<Record<string, string | null>>(
      "SELECT id, created_at, due_changed_at, reminder_changed_at FROM tasks WHERE status IN ('todo','doing','waiting') AND deleted_at IS NULL",
    )) {
      out.set(String(r.id), {
        dueChangedAt: r.due_changed_at ?? String(r.created_at),
        reminderChangedAt: r.reminder_changed_at ?? String(r.created_at),
      });
    }
    return out;
  }

  /* ------------------------------ projects ------------------------------ */

  createProject(req: CreateProjectRequest, actor: Actor = "user"): ProjectView {
    const p = this.mutate(actor, (tx) => createProject(tx, req));
    return this.getProject(p.id);
  }

  updateProject(
    id: ID,
    patch: UpdateProjectRequest,
    actor: Actor = "user",
  ): ProjectView {
    this.mutate(actor, (tx) => updateProject(tx, id, patch));
    return this.getProject(id);
  }

  deleteProject(id: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => deleteProject(tx, id));
  }

  reorderProjects(ids: ID[], actor: Actor = "user"): ProjectView[] {
    this.mutate(actor, (tx) => reorderProjects(tx, ids));
    return this.listProjects({ includeArchived: true });
  }

  createStage(
    projectId: ID,
    req: CreateStageRequest,
    actor: Actor = "user",
  ): Stage {
    return this.mutate(actor, (tx) => createStage(tx, projectId, req));
  }

  updateStage(id: ID, patch: UpdateStageRequest, actor: Actor = "user"): Stage {
    return this.mutate(actor, (tx) => updateStage(tx, id, patch));
  }

  deleteStage(id: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => deleteStage(tx, id));
  }

  reorderStages(projectId: ID, ids: ID[], actor: Actor = "user"): Stage[] {
    this.mutate(actor, (tx) => reorderStages(tx, projectId, ids));
    return reads.stagesOf(this.db, projectId);
  }

  addProjectLink(
    projectId: ID,
    input: AttachmentInput,
    actor: Actor = "user",
  ): Attachment {
    return this.mutate(actor, (tx) => addProjectLink(tx, projectId, input));
  }

  /* -------------------------------- tasks ------------------------------- */

  createTask(req: CreateTaskRequest, actor: Actor = "user"): TaskView {
    const t = this.mutate(actor, (tx) => createTask(tx, req));
    return this.taskView(t.id);
  }

  /**
   * Parse a quick-add line and (unless dryRun) create the task. The list's
   * project and stage apply when the line names none. `extra` fields (notes,
   * status, reminder, repeat, more people and links; a due date, time or
   * repeat overrides the line's) are applied in the same transaction, so either
   * the whole task is created or nothing is.
   */
  quickAdd(
    req: QuickAddRequest,
    actor: Actor = "user",
    extra: Omit<
      CreateTaskRequest,
      "title" | "projectId" | "stageId" | "parentId"
    > = {},
  ): QuickAddResponse {
    if (
      typeof req !== "object" ||
      req === null ||
      typeof req.line !== "string"
    ) {
      throw badRequest("Quick add needs a line.");
    }
    const parsed = parseQuickAdd(req.line, this.quickAddContext(req.projectId));
    if (req.dryRun) return { parsed };
    if (!parsed.title)
      throw badRequest("Nothing left for a title after reading the line.");
    const task = this.createTask(quickAddTask(parsed, req, extra), actor);
    return { parsed, task };
  }

  /**
   * Many quick-add lines in one transaction (a pasted list): one task per
   * non-empty line, its list marker stripped and a checked box read as done
   * unless the line repeats (core `quickAddLines.ts`); each gets its own history. All or nothing: a
   * line with nothing left for a title creates no task at all. In a subtask
   * batch (`parentId`) `#project` and `/stage` are not read.
   */
  quickAddBatch(
    req: QuickAddBatchRequest,
    actor: Actor = "user",
  ): QuickAddBatchResponse {
    if (
      typeof req !== "object" ||
      req === null ||
      !Array.isArray(req.lines) ||
      req.lines.some((l) => typeof l !== "string")
    ) {
      throw badRequest("Quick add needs lines (a list of strings).");
    }
    const lines = req.lines.flatMap((l) => splitQuickAddLines(l));
    if (lines.length === 0) throw badRequest("No lines to add.");
    if (lines.length > QUICK_ADD_MAX_LINES)
      throw badRequest(
        `At most ${QUICK_ADD_MAX_LINES} tasks at once; this has ${lines.length} lines.`,
      );
    const subtask = Boolean(req.parentId);
    const ctx = this.quickAddContext(req.projectId);
    const items = lines.map((l) => {
      const parsed = parseQuickAdd(
        l.text,
        subtask ? { ...ctx, projects: [], stages: [] } : ctx,
      );
      // A ticked line that repeats starts the series open.
      return { line: l.text, done: quickAddLineDone(l, parsed), parsed };
    });
    if (req.dryRun) return { items };
    const untitled = items.findIndex((i) => !i.parsed.title);
    if (untitled >= 0)
      throw badRequest(
        `Line ${untitled + 1} ("${items[untitled]!.line}") has nothing left for a title.`,
      );
    const ids = this.mutate(actor, (tx) =>
      items.map(
        (i) =>
          createTask(
            tx,
            quickAddTask(i.parsed, req, i.done ? { status: "done" } : {}),
          ).id,
      ),
    );
    return { items, tasks: ids.map((id) => this.taskView(id)) };
  }

  /**
   * Open tasks that look like the ones about to be added (a shared Jira
   * key, a shared link or a similar title; core `similar.ts`), and for each
   * item the earlier items it repeats. Reads only. `links` are URLs or Jira
   * keys, as attachments take them.
   */
  similarTasks(req: SimilarTasksRequest): SimilarTasksResponse {
    if (
      typeof req !== "object" ||
      req === null ||
      !Array.isArray(req.items) ||
      req.items.some(
        (i) =>
          typeof i !== "object" ||
          i === null ||
          typeof i.title !== "string" ||
          (i.links !== undefined &&
            (!Array.isArray(i.links) ||
              i.links.some((l) => typeof l !== "string"))),
      )
    ) {
      throw badRequest(
        "Similar tasks needs items: a list of { title, links? } (links a list of strings).",
      );
    }
    if (req.items.length > QUICK_ADD_MAX_LINES)
      throw badRequest(`At most ${QUICK_ADD_MAX_LINES} items at once.`);
    const limit = req.limit ?? SIMILAR_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10)
      throw badRequest("limit must be a whole number from 1 to 10.");
    return {
      items: this.similarToNew(
        req.items.map((i) => ({
          title: i.title,
          attachments: (i.links ?? []).flatMap((l) => {
            const a = detectAttachment(l);
            return a ? [a] : [];
          }),
        })),
        limit,
      ),
    };
  }

  /**
   * {@link similarTasks} for tasks given as a title and attachments (quick
   * add's parse, MCP's create tools): one item per task, in order.
   */
  similarToNew(
    tasks: readonly {
      title: string;
      attachments?: readonly Pick<AttachmentData, "kind" | "url" | "key">[];
    }[],
    limit = SIMILAR_LIMIT,
    /** Tasks never to name (the ones just created from these). */
    excludeIds: readonly ID[] = [],
  ): SimilarTasksItem[] {
    if (tasks.length === 0) return [];
    const probes = tasks.map((t) =>
      duplicateProbe(t.title, t.attachments ?? []),
    );
    const skip = new Set(excludeIds);
    const options = { jiraProjects: reads.jiraProjects(this.db) };
    // Probes of the open tasks, reused from the last call: the cache holds
    // exactly the open set (a new generation each call).
    const previous = this.probes;
    const next = new Map<string, DuplicateProbe>();
    const candidates = reads.openTasksForDuplicates(this.db).flatMap((t) => {
      const key = JSON.stringify([
        t.title,
        t.links.map((l) => [l.kind, l.url, l.key]),
      ]);
      const probe = previous.get(key) ?? duplicateProbe(t.title, t.links);
      next.set(key, probe);
      return skip.has(t.id) ? [] : [{ item: t, probe }];
    });
    this.probes = next;
    const within = similarWithin(probes, options);
    return probes.map((p, i) => ({
      similar: findSimilar(p, candidates, limit, options).map(
        ({ item, reason }): SimilarTask => ({
          id: item.id,
          title: item.title,
          status: item.status,
          projectId: item.projectId,
          parentId: item.parentId,
          dueDate: item.dueDate,
          dueTime: item.dueTime,
          repeats: item.repeats,
          someday: item.someday,
          reason,
        }),
      ),
      sameAs: within[i] ?? [],
    }));
  }

  /** Probes of open tasks by title and links, kept between calls (quick add asks as you type). */
  private probes = new Map<string, DuplicateProbe>();

  /** What the quick-add parser needs, read from the database. */
  private quickAddContext(defaultProjectId?: ID): QuickAddContext {
    return {
      today: this.today(),
      projects: reads.allProjects(this.db),
      stages: this.db
        .all<Record<string, string>>(
          "SELECT id, project_id, name FROM stages ORDER BY sort_order",
        )
        .map((r) => ({ id: r.id, projectId: r.project_id, name: r.name })),
      people: reads.allPeople(this.db),
      defaultProjectId: defaultProjectId ?? null,
      nowTime: warsawParts(this.clock()).time,
    };
  }

  updateTask(
    id: ID,
    patch: UpdateTaskRequest,
    actor: Actor = "user",
  ): TaskView {
    this.mutate(actor, (tx) => updateTask(tx, id, patch));
    return this.taskView(id);
  }

  completeTask(id: ID, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => completeTask(tx, id));
    return this.taskView(id);
  }

  /**
   * Move open recurring tasks past missed dates to their latest one (actor
   * `system`). The scheduler runs this every tick; it writes nothing when
   * there is nothing to catch up. Returns the ids moved.
   */
  catchUpRecurring(): ID[] {
    return this.mutate("system", (tx) => catchUpRecurring(tx)).map((t) => t.id);
  }

  reopenTask(id: ID, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => reopenTask(tx, id));
    return this.taskView(id);
  }

  /** Comment "Nudged" and move the follow-up date on two working days. */
  nudgeTask(id: ID, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => nudgeTask(tx, id));
    return this.taskView(id);
  }

  postponeTask(id: ID, req: PostponeRequest, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => postponeTask(tx, id, req));
    return this.taskView(id);
  }

  moveTask(id: ID, req: MoveTaskRequest, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => moveTask(tx, id, req));
    return this.taskView(id);
  }

  /** Delete a task: move it to the trash with its subtasks (./trash). */
  deleteTask(id: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => trashTask(tx, id));
  }

  /* -------------------------------- trash ------------------------------- */

  /** The trash, newest first. */
  trash(): TrashList {
    return {
      items: trashList(this.db, this.clock()),
      retentionDays: TRASH_DAYS,
    };
  }

  /** Bring a task back from the trash (with its subtasks). */
  restoreTask(id: ID, actor: Actor = "user"): TaskView {
    const t = this.mutate(actor, (tx) => restoreTask(tx, id));
    return this.taskView(t.id);
  }

  /** Delete a task in the trash for good. Returns how many tasks went. */
  deleteTaskForever(id: ID, actor: Actor = "user"): number {
    return this.mutate(actor, (tx) => deleteForever(tx, id));
  }

  /** Delete everything in the trash for good. Returns how many tasks went. */
  emptyTrash(actor: Actor = "user"): number {
    return this.mutate(actor, (tx) => emptyTrash(tx));
  }

  /**
   * Delete for good what was trashed more than TRASH_DAYS days ago (actor
   * `system`; the host runs it at start and daily). Returns how many went.
   */
  purgeTrash(): number {
    return this.mutate("system", (tx) => purgeTrash(tx));
  }

  addPeople(id: ID, req: AddPeopleRequest, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => addPeople(tx, id, req));
    return this.taskView(id);
  }

  removePerson(taskId: ID, personId: ID, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => removePerson(tx, taskId, personId));
    return this.taskView(taskId);
  }

  addTaskAttachment(
    taskId: ID,
    input: AttachmentInput,
    actor: Actor = "user",
  ): Attachment {
    return this.mutate(actor, (tx) => addTaskAttachment(tx, taskId, input));
  }

  removeAttachment(id: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => removeAttachment(tx, id));
  }

  /** Set or clear (`""` / null) a Jira attachment's ticket status. */
  setAttachmentStatus(
    id: ID,
    status: string | null,
    actor: Actor = "user",
  ): Attachment {
    return this.mutate(actor, (tx) => setAttachmentStatus(tx, id, status));
  }

  /** The same, for several attachments in one change (one ticket on many tasks). */
  setAttachmentStatuses(
    ids: ID[],
    status: string | null,
    actor: Actor = "user",
  ): Attachment[] {
    return this.mutate(actor, (tx) => setAttachmentStatuses(tx, ids, status));
  }

  /**
   * Hide a task's "Jira done - Complete" suggestion until one of its Jira
   * statuses changes again (./jiraDone). Returns the task.
   */
  dismissJiraDone(id: ID, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => dismissJiraDone(tx, id));
    return this.taskView(id);
  }

  /**
   * Statuses read from Jira (key -> status), stored on the links to them on
   * open tasks and live projects, in one change. Returns links changed.
   */
  applyJiraStatuses(
    statuses: Readonly<Record<string, string>>,
    actor: Actor = "system",
  ): number {
    return this.mutate(actor, (tx) => applyJiraStatuses(tx, statuses));
  }

  /** Jira attachments on open tasks and live projects (see reads.jiraLinks). */
  jiraLinks(
    options: { key?: string; includeClosed?: boolean } = {},
  ): Attachment[] {
    return reads.jiraLinks(this.db, options);
  }

  /**
   * Mark a task blocked by another (see ./blockers). Adding a link that
   * exists changes nothing. Returns the blocked task.
   */
  addBlocker(id: ID, blockedById: unknown, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => addBlocker(tx, id, blockedById));
    return this.taskView(id);
  }

  /** Take a "blocked by" link away. Returns the task that was blocked. */
  removeBlocker(id: ID, blockedById: ID, actor: Actor = "user"): TaskView {
    this.mutate(actor, (tx) => removeBlocker(tx, id, blockedById));
    return this.taskView(id);
  }

  addComment(taskId: ID, text: unknown, actor: Actor = "user"): Comment {
    return this.mutate(actor, (tx) => addComment(tx, taskId, text));
  }

  bulk(req: BulkRequest, actor: Actor = "user"): ID[] {
    return this.mutate(actor, (tx) => bulk(tx, req));
  }

  /* -------------------------------- people ------------------------------ */

  createPerson(req: CreatePersonRequest, actor: Actor = "user"): Person {
    return this.mutate(actor, (tx) => createPerson(tx, req));
  }

  updatePerson(
    id: ID,
    patch: UpdatePersonRequest,
    actor: Actor = "user",
  ): Person {
    return this.mutate(actor, (tx) => updatePerson(tx, id, patch));
  }

  deletePerson(id: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => deletePerson(tx, id));
  }

  /* -------------------------- 1:1 talking points ------------------------- */

  addTalkingPoint(
    personId: ID,
    req: AddTalkingPointRequest,
    actor: Actor = "user",
  ): TalkingPoint {
    return this.mutate(actor, (tx) => addTalkingPoint(tx, personId, req));
  }

  updateTalkingPoint(
    id: ID,
    patch: UpdateTalkingPointRequest,
    actor: Actor = "user",
  ): TalkingPoint {
    return this.mutate(actor, (tx) => updateTalkingPoint(tx, id, patch));
  }

  deleteTalkingPoint(id: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => deleteTalkingPoint(tx, id));
  }

  /** Put a person's open points in this order (every open id, once). */
  reorderTalkingPoints(
    personId: ID,
    ids: ID[],
    actor: Actor = "user",
  ): TalkingPoint[] {
    return this.mutate(actor, (tx) => reorderTalkingPoints(tx, personId, ids));
  }

  /* ------------------------------ templates ----------------------------- */

  createTemplate(req: CreateTemplateRequest, actor: Actor = "user"): Template {
    return this.mutate(actor, (tx) => createTemplate(tx, req));
  }

  updateTemplate(
    id: ID,
    patch: UpdateTemplateRequest,
    actor: Actor = "user",
  ): Template {
    return this.mutate(actor, (tx) => updateTemplate(tx, id, patch));
  }

  deleteTemplate(id: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => deleteTemplate(tx, id));
  }

  applyTemplate(
    templateId: ID,
    req: ApplyTemplateRequest,
    actor: Actor = "user",
  ): ApplyTemplateResponse {
    return this.mutate(actor, (tx) => applyTemplate(tx, templateId, req));
  }

  createProjectFromTemplate(
    templateId: ID,
    req: CreateProjectFromTemplateRequest,
    actor: Actor = "user",
  ): ApplyTemplateResponse {
    return this.mutate(actor, (tx) =>
      createProjectFromTemplate(tx, templateId, req),
    );
  }

  saveTemplateFromProject(
    projectId: ID,
    req: SaveTemplateRequest,
    actor: Actor = "user",
  ): Template {
    return this.mutate(actor, (tx) =>
      saveTemplateFromProject(tx, projectId, req),
    );
  }

  /* ------------------------------ checklists ---------------------------- */

  createChecklist(
    req: CreateChecklistRequest,
    actor: Actor = "user",
  ): Checklist {
    return this.mutate(actor, (tx) => createChecklist(tx, req));
  }

  updateChecklist(
    id: ID,
    patch: UpdateChecklistRequest,
    actor: Actor = "user",
  ): Checklist {
    return this.mutate(actor, (tx) => updateChecklist(tx, id, patch));
  }

  deleteChecklist(id: ID, actor: Actor = "user"): void {
    this.mutate(actor, (tx) => deleteChecklist(tx, id));
  }

  /** Add a checklist's items as subtasks of a top-level task. */
  applyChecklist(
    checklistId: ID,
    taskId: ID,
    actor: Actor = "user",
  ): ApplyChecklistResponse {
    return this.mutate(actor, (tx) => applyChecklist(tx, checklistId, taskId));
  }

  saveChecklistFromTask(
    taskId: ID,
    req: SaveChecklistRequest,
    actor: Actor = "user",
  ): Checklist {
    return this.mutate(actor, (tx) => saveChecklistFromTask(tx, taskId, req));
  }

  /* --------------------------- import, backup --------------------------- */

  /** Import the Google Doc's Markdown. Dry run (the default) writes nothing. */
  importMarkdown(
    markdown: unknown,
    options: { dryRun?: boolean; actor?: Actor } = {},
  ): ImportReport {
    if (typeof markdown !== "string" || !markdown.trim())
      throw badRequest("markdown must be non-empty text.");
    if (markdown.length > 5_000_000)
      throw badRequest("That document is too large (max 5 MB).");
    const dryRun = options.dryRun ?? true;
    const actor = options.actor ?? "import";
    const plan = parseGoogleDocMarkdown(markdown, { now: this.clock() });
    return dryRun
      ? this.dryRun(actor, (tx) => applyImportPlan(tx, plan, true))
      : this.mutate(actor, (tx) => applyImportPlan(tx, plan, false));
  }

  restoreBackup(file: unknown, actor: Actor = "user"): Record<string, number> {
    const counts = this.mutate(actor, (tx) => {
      const restored = restoreBackup(tx, file);
      fillMissingDueDates(tx);
      return restored;
    });
    this.seed();
    return counts;
  }

  /* ------------------------------- settings ----------------------------- */

  updateSettings(patch: SettingsPatch, actor: Actor = "user"): Settings {
    return this.mutate(actor, (tx) => {
      const next = applySettingsPatch(readSettings(tx.db), patch);
      writeSettings(tx.db, next);
      tx.touch("settings");
      return next;
    });
  }

  /* -------------------------------- focus ------------------------------- */

  /** The active focus session and a finished one still asking (./focus). */
  focusState(): FocusState {
    return focusState(this.db, this.clock());
  }

  /** Start a focus session (minutes default Settings -> Focus length). */
  startFocus(
    taskId: unknown,
    minutes?: unknown,
    actor: Actor = "user",
  ): FocusState {
    this.mutate(actor, (tx) =>
      startFocus(
        tx,
        taskId,
        minutes,
        readSettings(tx.db).focus.defaultMinutes,
        this.openedAt,
      ),
    );
    return this.focusState();
  }

  pauseFocus(actor: Actor = "user"): FocusState {
    this.mutate(actor, (tx) => pauseFocus(tx, this.openedAt));
    return this.focusState();
  }

  resumeFocus(actor: Actor = "user"): FocusState {
    this.mutate(actor, (tx) => resumeFocus(tx, this.openedAt));
    return this.focusState();
  }

  /**
   * Stop the active session early. Returns it as logged (completed when its
   * time had already run out), or null (none, or under a minute).
   */
  stopFocus(actor: Actor = "user"): FocusSession | null {
    return this.mutate(actor, (tx) => stopFocus(tx, this.openedAt));
  }

  /** "+5 min": on the active session, or a new one on the finished one's task. */
  extendFocus(minutes?: unknown, actor: Actor = "user"): FocusState {
    this.mutate(actor, (tx) =>
      extendFocus(
        tx,
        minutes,
        readSettings(tx.db).focus.defaultMinutes,
        this.openedAt,
      ),
    );
    return this.focusState();
  }

  dismissFocus(actor: Actor = "user"): FocusState {
    this.mutate(actor, (tx) => dismissFocus(tx));
    return this.focusState();
  }

  /**
   * End the running session when its time is up (the scheduler calls this).
   * `late` (no question in the window, no notification) when it ran out
   * before this store was opened: the app was not running then.
   */
  finishDueFocus(): ReturnType<typeof settleDueFocus> {
    return this.mutate("system", (tx) => settleDueFocus(tx, this.openedAt));
  }

  /* ---------------------------- notifications --------------------------- */

  /** Store a notification unless it exists already. Returns it, or null. */
  addNotification(n: NewNotification): Notification | null {
    return this.mutate("user", (tx) => {
      const row = insertNotification(tx.db, n, tx.newId(), tx.nowIso);
      if (row) tx.touch("notifications");
      return row;
    });
  }

  undeliveredNotifications(): Notification[] {
    return listNotifications(this.db, { undelivered: true, limit: 1000 });
  }

  markNotificationDelivered(id: ID): void {
    this.mutate("user", (tx) => {
      markDelivered(tx.db, id, tx.nowIso);
      tx.touch("notifications");
    });
  }

  markNotificationRead(id: ID): boolean {
    return this.mutate("user", (tx) => {
      const ok = markRead(tx.db, id, tx.nowIso);
      if (ok) tx.touch("notifications");
      return ok;
    });
  }

  markAllNotificationsRead(): number {
    return this.mutate("user", (tx) => {
      const n = markAllRead(tx.db, tx.nowIso);
      if (n) tx.touch("notifications");
      return n;
    });
  }

  close(): void {
    this.db.close();
  }
}
