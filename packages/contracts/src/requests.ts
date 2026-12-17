/**
 * Request bodies and query parameters, one per endpoint. See docs/API.md for
 * the endpoint list. Optional fields are left out to keep a value; `null`
 * clears a nullable one.
 */
import type {
  AttachmentData,
  ChecklistItem,
  ClockTime,
  ID,
  ImportPlan,
  IsoDate,
  LocalDateTime,
  Notification,
  PostponeBy,
  ProjectStatus,
  QuickAddResult,
  Recurrence,
  Settings,
  SkippedLine,
  TaskSort,
  TaskStatus,
  TemplateKind,
  TemplateStage,
} from "@taskbook/core";
import type { SimilarTask, TaskView } from "./views";

/* -------------------------------- projects -------------------------------- */

export interface CreateProjectRequest {
  name: string;
  color?: string;
  emoji?: string;
  description?: string;
  status?: ProjectStatus;
  /** Stage names, in order. */
  stages?: string[];
}

export interface UpdateProjectRequest {
  name?: string;
  color?: string;
  emoji?: string;
  description?: string;
  status?: ProjectStatus;
}

/** Puts the listed ids first, in this order; others keep their order after. */
export interface ReorderRequest {
  ids: ID[];
}

export interface CreateStageRequest {
  name: string;
  note?: string;
  /** Insert at this position (0 = first). Default: last. */
  index?: number;
  /** When the stage runs (inclusive); null or absent = not set. */
  startDate?: IsoDate | null;
  /** On or after startDate when both are set. */
  endDate?: IsoDate | null;
}

export interface UpdateStageRequest {
  name?: string;
  note?: string;
  /** null clears it. */
  startDate?: IsoDate | null;
  /** null clears it; on or after startDate when both are set. */
  endDate?: IsoDate | null;
}

/* ------------------------------ attachments ------------------------------- */

/**
 * An attachment to add. Either `text` (a pasted URL, Jira key or `#channel`,
 * auto-detected) or the fields themselves (`kind` optional: detected from
 * `url` / `key` / `channel`).
 */
export interface AttachmentInput extends Partial<AttachmentData> {
  text?: string;
}

/**
 * `PATCH /api/attachments/:id`: a Jira attachment's ticket status, free text
 * as Jira names it ("In Progress"); `""` or null clears it. The next
 * automatic refresh (Settings > Jira), when set up, overwrites it.
 */
export interface UpdateAttachmentRequest {
  status: string | null;
}

/* --------------------------------- tasks ---------------------------------- */

export interface CreateTaskRequest {
  title: string;
  notes?: string;
  /** Text prepared to copy later; see Task.draft. */
  draft?: string;
  /** The priority star; default false. */
  starred?: boolean;
  /** Default: Inbox (or the parent's project for a subtask). */
  projectId?: ID;
  stageId?: ID | null;
  /** Makes it a subtask. Subtasks are one level deep. */
  parentId?: ID | null;
  status?: TaskStatus;
  /**
   * A person id: the task waits on them (status becomes `waiting` unless
   * another status is given, which is refused). See Task.waitingOn.
   */
  waitingOn?: ID | null;
  /**
   * Park it in Someday (see Task.someday); it keeps its due date. A subtask
   * of a parked task is parked unless this says false.
   */
  someday?: boolean;
  /**
   * Absent or null = today (a closed task: the day it was completed).
   * Every task has a due date.
   */
  dueDate?: IsoDate | null;
  /** Needs dueDate. */
  dueTime?: ClockTime | null;
  reminderAt?: LocalDateTime | null;
  recurrence?: Recurrence | null;
  personIds?: ID[];
  /** Handles (with or without `@`); unknown ones create people. */
  handles?: string[];
  attachments?: AttachmentInput[];
}

export interface UpdateTaskRequest {
  title?: string;
  notes?: string;
  /** "" clears it. */
  draft?: string;
  /** The priority star. */
  starred?: boolean;
  /** Leaving `waiting` clears waitingOn. */
  status?: TaskStatus;
  /**
   * A person id the task waits on: makes it `waiting` (since now, unless it
   * already was) and links the person. null clears it, keeping the status.
   */
  waitingOn?: ID | null;
  /** Moving to another project clears the stage unless stageId is given. */
  projectId?: ID;
  stageId?: ID | null;
  parentId?: ID | null;
  /**
   * true parks it in Someday (with its open subtasks); false brings it back
   * (with its parked subtasks, none due before it). Changing dueDate brings
   * it back too, unless this is true.
   */
  someday?: boolean;
  /** A date can be moved, never removed; moving it leaves Someday. */
  dueDate?: IsoDate;
  dueTime?: ClockTime | null;
  reminderAt?: LocalDateTime | null;
  recurrence?: Recurrence | null;
}

export interface QuickAddRequest {
  line: string;
  /** The list quick add was opened in; `#project` in the line wins. */
  projectId?: ID;
  stageId?: ID | null;
  parentId?: ID | null;
  /** Parse only, create nothing. */
  dryRun?: boolean;
}

export interface QuickAddResponse {
  parsed: QuickAddResult;
  /** Absent for a dry run. */
  task?: TaskView;
}

/**
 * Many quick-add lines at once (a pasted list): one task per non-empty
 * line, list markers stripped and a checked box (`[x]`, `☑`) read as done
 * (core `quickAddLines.ts`). At most `QUICK_ADD_MAX_LINES` (100) lines.
 */
export interface QuickAddBatchRequest {
  lines: string[];
  /** Project for lines without `#project` (default the Inbox). */
  projectId?: ID;
  /** Stage for lines without `#project` or `/stage`. */
  stageId?: ID | null;
  /** Makes them subtasks: `#project` and `/stage` are then not read. */
  parentId?: ID | null;
  /** Parse only, create nothing. */
  dryRun?: boolean;
}

export interface QuickAddBatchItem {
  /** The line without its list marker. */
  line: string;
  /** A checked box: the task is created done. */
  done: boolean;
  parsed: QuickAddResult;
}

export interface QuickAddBatchResponse {
  /** One per non-empty line, in order. */
  items: QuickAddBatchItem[];
  /** Absent for a dry run; in line order. */
  tasks?: TaskView[];
}

/**
 * Open tasks (not done or cancelled) that look like the ones about to be
 * added: a shared Jira key, a shared link or a similar title (core
 * `similar.ts`). One item per task to check (a quick-add line, or every
 * row of a batch); at most `QUICK_ADD_MAX_LINES` (100).
 */
export interface SimilarTasksRequest {
  items: SimilarTasksQuery[];
  /** Most matches per item, 1-10; default 3. */
  limit?: number;
}

export interface SimilarTasksQuery {
  /** The title as it would be saved (quick-add tokens already read out). */
  title: string;
  /** Its links: URLs and Jira keys (`ABC-123`), as attachments take them. */
  links?: string[];
}

export interface SimilarTasksItem {
  /** Strongest first: a shared Jira key, a shared link, then by title. */
  similar: SimilarTask[];
  /** Indexes of earlier items in this request it looks like. */
  sameAs: number[];
}

export interface SimilarTasksResponse {
  /** One per request item, in order. */
  items: SimilarTasksItem[];
}

export type PostponeRequest = PostponeBy & {
  /** Saturday/Sunday results move to Monday. Default true. */
  weekendAware?: boolean;
};

export interface MoveTaskRequest {
  projectId?: ID;
  /** null = no stage. Omitted = keep (or clear when the project changes). */
  stageId?: ID | null;
  /** Position among its new siblings (0 = first). Default: last. */
  index?: number;
}

export interface AddPeopleRequest {
  personIds?: ID[];
  /** Handles or names; unknown handles create people. */
  handles?: string[];
}

/**
 * `POST /api/tasks/:id/blockers`: the task is blocked by `blockedById`.
 * Adding a link that exists changes nothing; a link to itself or one that
 * closes a loop is refused.
 */
export interface AddBlockerRequest {
  blockedById: ID;
}

export interface AddCommentRequest {
  text: string;
}

export type BulkRequest =
  | { ids: ID[]; action: "postpone"; by: PostponeBy; weekendAware?: boolean }
  | { ids: ID[]; action: "move"; projectId: ID; stageId?: ID | null }
  | { ids: ID[]; action: "status"; status: TaskStatus }
  /** Star or unstar them all; the response lists the ones that changed. */
  | { ids: ID[]; action: "star"; starred: boolean }
  /** Park in Someday. */
  | { ids: ID[]; action: "someday" }
  /** Bring back from Someday (or just re-date) to `dueDate`. */
  | { ids: ID[]; action: "schedule"; dueDate: IsoDate }
  | { ids: ID[]; action: "delete" };

export interface BulkResponse {
  /** Ids that were changed (or moved to the trash). */
  ids: ID[];
}

/**
 * `POST /api/undo`: take back the writes behind these tokens (from the
 * `Taskbook-Undo` response header), newest first, as one change.
 */
export interface UndoRequest {
  tokens: string[];
}

/** DELETE /api/trash and DELETE /api/trash/:id: tasks deleted for good. */
export interface EmptyTrashResponse {
  deleted: number;
}

/** Query string of GET /api/tasks. Lists are comma-separated. */
export interface TaskListQuery {
  project?: ID;
  /** A stage id, or `none` for tasks without a stage. */
  stage?: ID | "none";
  /** Comma-separated statuses. */
  status?: string;
  person?: ID;
  /** A person id: tasks waiting on them. */
  waitingOn?: ID;
  dueBefore?: IsoDate;
  dueAfter?: IsoDate;
  overdue?: "true" | "false";
  hasDue?: "true" | "false";
  text?: string;
  includeDone?: "true" | "false";
  /** A parent id, or `none` for top-level tasks only. */
  parent?: ID | "none";
  /** `true` = only tasks with an open blocker, `false` = only without. */
  blocked?: "true" | "false";
  /** `true` = only starred tasks, `false` = only tasks without a star. */
  starred?: "true" | "false";
  /** Only tasks whose Jira links all read done (`true`), or the others. */
  jiraDone?: "true" | "false";
  /** `true` = only tasks parked in Someday, `false` = only others. */
  someday?: "true" | "false";
  sort?: TaskSort;
  limit?: string;
}

/* -------------------------------- timeline -------------------------------- */

/** `GET /api/timeline`: with from / to, only stages whose span overlaps. */
export interface TimelineQuery {
  from?: IsoDate;
  to?: IsoDate;
}

/* --------------------------------- people --------------------------------- */

export interface CreatePersonRequest {
  name: string;
  /** Default: made from the name. */
  handle?: string;
  slackHandle?: string;
  email?: string;
  note?: string;
}

export type UpdatePersonRequest = Partial<CreatePersonRequest>;

/* -------------------------------- templates ------------------------------- */

export interface CreateTemplateRequest {
  name: string;
  description?: string;
  kind: TemplateKind;
  stages: TemplateStage[];
}

export type UpdateTemplateRequest = Partial<CreateTemplateRequest>;

export interface ApplyTemplateRequest {
  projectId: ID;
  /** Put every task into this stage; otherwise stages are matched by name or created. */
  stageId?: ID | null;
  anchorDate: IsoDate;
}

export interface CreateProjectFromTemplateRequest {
  anchorDate: IsoDate;
  /** Default: the template's name. */
  name?: string;
  color?: string;
  emoji?: string;
  description?: string;
}

export interface ApplyTemplateResponse {
  projectId: ID;
  /** Stages created or reused, in template order. */
  stageIds: ID[];
  /** Tasks created, subtasks included. */
  taskIds: ID[];
}

export interface SaveTemplateRequest {
  name: string;
  description?: string;
  /** Offsets are counted from this date. */
  anchorDate: IsoDate;
  /** Only this stage (a `stage` template); default the whole project. */
  stageId?: ID | null;
  /** Include done tasks. Default true. Cancelled tasks are never included. */
  includeDone?: boolean;
}

/* ------------------------------- checklists ------------------------------- */

export interface CreateChecklistRequest {
  name: string;
  /** Default: none. Titles may not be empty; empty notes are dropped. */
  items?: ChecklistItem[];
}

export type UpdateChecklistRequest = Partial<CreateChecklistRequest>;

/** POST /api/checklists/:id/apply */
export interface ApplyChecklistRequest {
  /** A top-level task: the items become its subtasks. */
  taskId: ID;
}

export interface ApplyChecklistResponse {
  taskId: ID;
  /** Subtasks created, in checklist order. */
  taskIds: ID[];
  /**
   * Item titles left out: already a subtask of the task (ignoring case and
   * spacing), or repeated in the list.
   */
  skipped: string[];
}

/** POST /api/tasks/:id/save-as-checklist */
export interface SaveChecklistRequest {
  name: string;
  /** Include done subtasks. Default true. Cancelled ones never are. */
  includeDone?: boolean;
}

/* ---------------------------- 1:1 talking points --------------------------- */

/** POST /api/people/:id/talking-points */
export interface AddTalkingPointRequest {
  /** Required unless taskId is given (then the task's title is the default). */
  text?: string;
  /** Link the point to a task. */
  taskId?: ID;
}

/** PATCH /api/talking-points/:id */
export interface UpdateTalkingPointRequest {
  text?: string;
  /** Check (discussed) or uncheck; unchecking puts it last of the open ones. */
  done?: boolean;
  /** Link to a task, or null to unlink. */
  taskId?: ID | null;
}

/** POST /api/people/:id/talking-points/reorder */
export interface ReorderTalkingPointsRequest {
  /** Every open point of the person, in the new order. */
  ids: ID[];
}

/* --------------------------------- history -------------------------------- */

/** Query string of GET /api/history. */
export interface HistoryQuery {
  project?: ID;
  task?: ID;
  /** ISO instant or YYYY-MM-DD (Warsaw). */
  since?: string;
  until?: string;
  /** Only events with seq lower than this (paging). */
  before?: string;
  limit?: string;
}

/* ------------------------------ notifications ----------------------------- */

export interface NotificationList {
  /** Newest first. */
  notifications: Notification[];
  unread: number;
}

/* -------------------------------- settings -------------------------------- */

export type SettingsPatch = {
  [K in keyof Settings]?: Settings[K] extends object
    ? Partial<Settings[K]>
    : Settings[K];
};

export interface McpInfo {
  enabled: boolean;
  allowWrites: boolean;
  /** `http://127.0.0.1:5291/mcp` */
  url: string;
  token: string;
  /** Ready-to-copy setup for each client. */
  setup: {
    claudeCode: string;
    codex: string;
    json: string;
  };
  /** The MCP prompts on offer (`prompts/list`), for Settings to name. */
  prompts: McpPromptInfo[];
}

/** One MCP prompt: Claude Code runs it as `/mcp__taskbook__<name>`. */
export interface McpPromptInfo {
  name: string;
  title: string;
  description: string;
  /** Argument names; `required` ones must be given. */
  arguments: { name: string; required: boolean }[];
}

/* ---------------------------------- Jira ---------------------------------- */

/** One run of the Jira status refresh. */
export interface JiraSyncResult {
  /** When it ran (ISO instant). */
  at: string;
  ok: boolean;
  /** A sentence for Settings: what happened, or what went wrong. */
  message: string;
  /** Tickets asked about. */
  checked: number;
  /** Links whose status changed. */
  changed: number;
  /** Keys Jira did not return (deleted, moved, or not visible to the account). */
  missing: string[];
}

/** `GET /api/jira`: the Jira settings plus what only the host knows. */
export interface JiraInfo {
  enabled: boolean;
  site: string;
  email: string;
  refreshMinutes: number;
  /** An API token is saved (it is never sent back). */
  hasToken: boolean;
  /** Enabled, with an email and a token: refreshes run. */
  active: boolean;
  syncing: boolean;
  /** Since the host started; null before the first run. */
  lastSync: JiraSyncResult | null;
  /** When the next automatic refresh is due, or null when inactive. */
  nextSyncAt: string | null;
}

/** `POST /api/jira/token`. */
export interface SetJiraTokenRequest {
  token: string;
}

/**
 * `POST /api/jira/test`: try the saved site and email with `token` when given
 * (a token typed but not saved yet; it is not stored), else the saved token.
 */
export interface TestJiraRequest {
  token?: string;
}

/** What `POST /api/jira/test` found. Nothing is stored or changed. */
export interface JiraTestResult {
  ok: boolean;
  /** A sentence for Settings: who Jira says you are, or what went wrong. */
  message: string;
  /** The account Jira signed in, when it did. */
  displayName: string | null;
  emailAddress: string | null;
}

/* --------------------------------- import --------------------------------- */

export interface ImportMarkdownRequest {
  markdown: string;
  /** Default true: report what would happen without writing. */
  dryRun?: boolean;
}

export interface ImportProjectReport {
  name: string;
  /** False when it merged into an existing project of that name. */
  created: boolean;
  archived: boolean;
  newStages: number;
  newTasks: number;
  /** Already there with the same title and due date: not imported again. */
  existingTasks: number;
}

export interface ImportReport {
  dryRun: boolean;
  /** What the document contains. */
  parsed: ImportPlan["counts"];
  created: {
    projects: number;
    stages: number;
    tasks: number;
    attachments: number;
    people: number;
  };
  existingTasks: number;
  projects: ImportProjectReport[];
  skipped: SkippedLine[];
}

/* --------------------------------- backup --------------------------------- */

export interface SnapshotInfo {
  file: string;
  date: IsoDate;
  bytes: number;
}

export interface RestoreResponse {
  counts: Record<string, number>;
}

/* --------------------------------- errors --------------------------------- */

export type ApiErrorCode =
  "bad_request" | "not_found" | "conflict" | "forbidden" | "internal";

/** Every non-2xx JSON response. */
export interface ApiError {
  error: {
    code: ApiErrorCode;
    message: string;
  };
}

export interface Health {
  ok: true;
  version: string;
  schemaVersion: number;
}
