/**
 * The Taskbook domain: every shape shared by the store, the host, the MCP
 * tools and the web app. Read the doc comments before changing a model; the
 * store's schema (packages/store/src/schema.ts) and rows mirror these.
 *
 * Conventions:
 *  - Calendar dates are `YYYY-MM-DD` in Europe/Warsaw, times are `HH:MM`.
 *  - Instants (createdAt, fireAt, history times) are ISO 8601 UTC strings.
 *  - Ids are opaque strings made by the store.
 */

export type ID = string;
/** `YYYY-MM-DD`, a Europe/Warsaw calendar day. */
export type IsoDate = string;
/** `HH:MM`, 24-hour. */
export type ClockTime = string;
/** `YYYY-MM-DDTHH:MM`, a Europe/Warsaw wall-clock moment (reminders). */
export type LocalDateTime = string;
/** ISO 8601 instant in UTC, e.g. `2026-12-14T08:00:00.000Z`. */
export type Instant = string;

/** Who made a change. Every history event carries one. */
/** Who made a change; `system` is Taskbook itself (catching up repeats). */
export type Actor = "user" | "mcp" | "import" | "system";
export const ACTORS: readonly Actor[] = ["user", "mcp", "import", "system"];

/* -------------------------------- projects -------------------------------- */

export type ProjectStatus = "active" | "paused" | "archived";
export const PROJECT_STATUSES: readonly ProjectStatus[] = [
  "active",
  "paused",
  "archived",
];

export interface Project {
  id: ID;
  name: string;
  /** Any CSS color, typically `#rrggbb`. Empty = theme default. */
  color: string;
  /** One emoji or short icon name. Empty = none. */
  emoji: string;
  description: string;
  status: ProjectStatus;
  /** The built-in Inbox: exactly one, cannot be deleted or archived. */
  isInbox: boolean;
  sortOrder: number;
  createdAt: Instant;
  updatedAt: Instant;
}

/** An ordered phase of a project (Pre-production, Beta, Release...). */
export interface Stage {
  id: ID;
  projectId: ID;
  name: string;
  /** Free text; the Google Doc importer puts a heading's date here. */
  note: string;
  sortOrder: number;
  /**
   * When the stage is planned to run, inclusive. Either may be absent; when
   * both are set, end >= start. Without them the timeline derives a span
   * from the stage's task due dates (see timeline.ts).
   */
  startDate: IsoDate | null;
  endDate: IsoDate | null;
}

/* --------------------------------- tasks ---------------------------------- */

export type TaskStatus = "todo" | "doing" | "waiting" | "done" | "cancelled";
export const TASK_STATUSES: readonly TaskStatus[] = [
  "todo",
  "doing",
  "waiting",
  "done",
  "cancelled",
];
/** Statuses that count as finished: hidden behind "Show done", never due. */
export const CLOSED_STATUSES: readonly TaskStatus[] = ["done", "cancelled"];
export const isClosed = (s: TaskStatus): boolean =>
  s === "done" || s === "cancelled";

/**
 * How a task repeats. Completing a recurring task creates the next
 * occurrence; an open one whose later dates passed too moves to the latest
 * (see recurrence.ts).
 *  - `daily`: every day.
 *  - `weekly`: on the listed ISO weekdays (1 = Monday ... 7 = Sunday).
 *  - `monthly`: on day N of each month (clamped to the month's last day);
 *    with `months` (2-12), every that many months counted from the previous
 *    due date, so `months: 3` is quarterly. Absent means every month.
 *  - `every_n_days`: N days after the previous due date.
 *  - `monthly_weekday`: on the `nth` (1-4, or -1 = last) ISO `weekday` of
 *    the month ("every 2nd Tue", "every last Fri"); `months` as for monthly.
 *  - `monthly_last_day`: on the month's last day; `months` as for monthly.
 *  - `after_done`: `n` days / weeks / months after the day the previous
 *    occurrence was completed (Europe/Warsaw), not after its due date; it
 *    never catches up missed dates.
 */
export type Recurrence =
  | { kind: "daily" }
  | { kind: "weekly"; weekdays: number[] }
  | { kind: "monthly"; day: number; months?: number }
  | { kind: "every_n_days"; n: number }
  | {
      kind: "monthly_weekday";
      weekday: number;
      nth: MonthWeek;
      months?: number;
    }
  | { kind: "monthly_last_day"; months?: number }
  | { kind: "after_done"; n: number; unit: RepeatUnit };

/** Which week of the month: the 1st to 4th, or -1 for the last. */
export type MonthWeek = 1 | 2 | 3 | 4 | -1;

/** The step of an `after_done` rule. */
export type RepeatUnit = "day" | "week" | "month";

export interface Task {
  id: ID;
  projectId: ID;
  stageId: ID | null;
  /** Subtasks are one level deep: a subtask's parent has no parent. */
  parentId: ID | null;
  title: string;
  /** Plain text / light markdown. */
  notes: string;
  /**
   * Text prepared ahead to paste somewhere else (a message, a comment):
   * shown on the task's row with a copy button. "" = none.
   */
  draft: string;
  /**
   * A priority star: starred tasks come first within each day of Today and
   * Upcoming and within each stage of a project's List.
   */
  starred: boolean;
  status: TaskStatus;
  /**
   * The person this task waits on (status `waiting`), or null. Setting it
   * makes the task waiting; leaving `waiting` clears it (see waiting.ts).
   * The due date is the follow-up date.
   */
  waitingOn: ID | null;
  /** When the task last entered `waiting`; null while it is not waiting. */
  waitingSince: Instant | null;
  /**
   * Parked in Someday / Maybe: kept with its due date, but left out of
   * everything about what is due (agenda, overdue, notifications, digests,
   * project counts and next deadline, stage spans). Any due date change,
   * or "Schedule", brings it back (see someday.ts).
   */
  someday: boolean;
  /** Every task has one: today unless given (see SPEC "Task"). */
  dueDate: IsoDate;
  /** Absent = 09:00 for reminders. */
  dueTime: ClockTime | null;
  /** An explicit reminder moment, independent of the due date. */
  reminderAt: LocalDateTime | null;
  recurrence: Recurrence | null;
  sortOrder: number;
  createdAt: Instant;
  updatedAt: Instant;
  completedAt: Instant | null;
}

/**
 * "Task `taskId` is blocked by task `blockedById`": `taskId` waits for
 * `blockedById`. Any two tasks (other projects, subtasks) may be linked,
 * never a task to itself and never in a loop (see blockers.ts). A task is
 * blocked while at least one of its blockers is open (not done or
 * cancelled). A repeating task's next occurrence does not inherit its
 * links; a link to a repeating blocker stays on the occurrence it was made
 * with, so completing that occurrence resolves it.
 */
export interface BlockerLink {
  taskId: ID;
  blockedById: ID;
  createdAt: Instant;
}

/** Another task named from a task: a blocker, a task it blocks. */
export interface TaskRef {
  id: ID;
  title: string;
  status: TaskStatus;
}

/* --------------------------------- people --------------------------------- */

export interface Person {
  id: ID;
  /** Display name, e.g. "Jess". */
  name: string;
  /** Unique, lowercase, without the `@`: `jess`. */
  handle: string;
  /** Slack handle without `@`, informational only. */
  slackHandle: string;
  email: string;
  note: string;
  createdAt: Instant;
  updatedAt: Instant;
}

/**
 * Something to raise at the next 1:1 with a person ("Talk about"). Open
 * points are ordered by `sortOrder`; a checked one is "discussed" from
 * `doneAt`. `taskId` links the point to a task (cleared when it is deleted).
 */
export interface TalkingPoint {
  id: ID;
  personId: ID;
  text: string;
  taskId: ID | null;
  done: boolean;
  doneAt: Instant | null;
  sortOrder: number;
  createdAt: Instant;
  updatedAt: Instant;
}

/* ------------------------------ attachments ------------------------------- */

export type AttachmentKind =
  "slack_channel" | "slack_message" | "jira" | "link";
export const ATTACHMENT_KINDS: readonly AttachmentKind[] = [
  "slack_channel",
  "slack_message",
  "jira",
  "link",
];

/**
 * What an attachment is, without where it hangs. Fields that don't apply to a
 * kind are empty strings.
 *  - `slack_channel`: `channel` (`#alpha-beta-test`), optional `url`.
 *  - `slack_message`: `url` (permalink), optional `channel`, `author`, `quote`.
 *  - `jira`: `key` (`ABC-123`), `url` derived from it.
 *  - `link`: `url` + `title`.
 */
export interface AttachmentData {
  kind: AttachmentKind;
  url: string;
  title: string;
  channel: string;
  author: string;
  quote: string;
  key: string;
}

/**
 * On a task (taskId set) or a project (projectId set, taskId null).
 *
 * A `jira` attachment can carry its ticket's `status` ("In Progress",
 * "Done"...): read from Jira by the host when Settings > Jira is set up
 * (see JiraSettings), or set from outside - an LLM over MCP, the user by
 * hand. `statusUpdatedAt` is when it was
 * last set (re-setting the same status counts). Other kinds: `""` / null.
 */
export interface Attachment extends AttachmentData {
  id: ID;
  taskId: ID | null;
  projectId: ID | null;
  status: string;
  statusUpdatedAt: Instant | null;
  /**
   * A `jira` link on a task: the done-like status ("Done", "Closed"...) for
   * which Taskbook suggested completing the task, "" when it has not (or the
   * suggestion was dismissed, the status changed since, or the task was
   * closed). See links.ts `jiraDoneSuggested`.
   */
  doneSuggestedFor: string;
  sortOrder: number;
  createdAt: Instant;
}

/* -------------------------------- comments -------------------------------- */

export interface Comment {
  id: ID;
  taskId: ID;
  text: string;
  actor: Actor;
  createdAt: Instant;
}

/* --------------------------------- history -------------------------------- */

export type HistoryKind =
  | "task_created"
  | "task_renamed"
  | "notes_changed"
  | "draft_changed"
  | "status_changed"
  | "waiting_on_changed"
  | "moved_to_someday"
  | "task_scheduled"
  | "task_completed"
  | "task_reopened"
  | "task_starred"
  | "task_unstarred"
  | "due_changed"
  | "reminder_changed"
  | "recurrence_changed"
  | "occurrences_missed"
  | "moved_stage"
  | "moved_project"
  | "parent_changed"
  | "reordered"
  | "person_added"
  | "person_removed"
  | "attachment_added"
  | "attachment_removed"
  | "attachment_changed"
  | "blocker_added"
  | "blocker_removed"
  | "task_unblocked"
  | "comment_added"
  | "task_deleted"
  | "task_trashed"
  | "task_restored"
  | "template_applied"
  | "template_saved"
  | "template_changed"
  | "template_deleted"
  | "checklist_saved"
  | "checklist_changed"
  | "checklist_deleted"
  | "checklist_applied"
  | "talking_point_added"
  | "talking_point_changed"
  | "talking_point_discussed"
  | "talking_point_reopened"
  | "talking_point_deleted"
  | "talking_points_reordered"
  | "project_created"
  | "project_changed"
  | "project_deleted"
  | "stage_created"
  | "stage_changed"
  | "stage_deleted"
  | "person_created"
  | "person_changed"
  | "person_deleted"
  | "import_applied"
  | "backup_restored"
  | "task_focused";

export type HistoryEntity =
  "task" | "project" | "stage" | "person" | "template" | "checklist" | "system";

/**
 * One append-only log line. `summary` is a human sentence ("Due date changed
 * from 2026-12-11 to 2026-12-14"); `before` / `after` hold the raw values for
 * the fields that changed, for UIs that render their own wording.
 */
export interface HistoryEvent {
  id: ID;
  /** Monotonic insertion order; newest has the highest. */
  seq: number;
  at: Instant;
  actor: Actor;
  kind: HistoryKind;
  entity: HistoryEntity;
  entityId: ID | null;
  projectId: ID | null;
  taskId: ID | null;
  summary: string;
  before: unknown;
  after: unknown;
}

/** A history event before the store gives it an id, time and actor. */
export interface HistoryChange {
  kind: HistoryKind;
  summary: string;
  before?: unknown;
  after?: unknown;
}

/* -------------------------------- templates ------------------------------- */

/** Where a blueprint date landing on a weekend goes. */
export type WeekendRule = "keep" | "friday" | "monday";

export interface TaskBlueprint {
  title: string;
  notes?: string;
  /** Text to copy, see {@link Task.draft}. */
  draft?: string;
  /** Starred, see {@link Task.starred}. Absent = not starred. */
  starred?: boolean;
  /** Days from the anchor date (may be negative). Absent/null = no due date. */
  offsetDays?: number | null;
  weekend?: WeekendRule;
  time?: ClockTime | null;
  /** Person handles (without `@`). Unknown ones are created on apply. */
  people?: string[];
  attachments?: Partial<AttachmentData>[];
  /** One level only; nested subtasks are ignored. */
  subtasks?: TaskBlueprint[];
}

export interface TemplateStage {
  name: string;
  note?: string;
  tasks: TaskBlueprint[];
}

export type TemplateKind = "project" | "stage";

export interface Template {
  id: ID;
  name: string;
  description: string;
  /** `project`: several stages, used to create a project. `stage`: one list. */
  kind: TemplateKind;
  stages: TemplateStage[];
  createdAt: Instant;
  updatedAt: Instant;
}

/* ------------------------------- checklists ------------------------------- */

/** One line of a checklist: becomes a subtask when the checklist is applied. */
export interface ChecklistItem {
  title: string;
  /** Absent or "" = none. */
  notes?: string;
}

/**
 * A reusable list of subtasks (a "snippet"): applying it to a task adds its
 * items as that task's subtasks, skipping titles the task already has.
 */
export interface Checklist {
  id: ID;
  name: string;
  items: ChecklistItem[];
  createdAt: Instant;
  updatedAt: Instant;
}

/* ------------------------------ notifications ----------------------------- */

/**
 * `jira_done`: every Jira ticket linked from an open task turned done-like
 * (see links.ts `jiraDoneSuggested`): "ABC-1 is Done - complete <task>?".
 */
export type NotificationKind =
  | "due"
  | "reminder"
  | "overdue_digest"
  | "daily_digest"
  | "jira_done"
  | "focus_end"
  /** Monthly: "N tasks in Someday - worth a look?" (no task; opens Someday). */
  | "someday_review";

export interface Notification {
  id: ID;
  taskId: ID | null;
  kind: NotificationKind;
  title: string;
  body: string;
  fireAt: Instant;
  deliveredAt: Instant | null;
  readAt: Instant | null;
  createdAt: Instant;
}

/* -------------------------------- settings -------------------------------- */

export type Appearance = "system" | "light" | "dark";

export interface NotificationSettings {
  due: boolean;
  reminder: boolean;
  digest: boolean;
  /** When the daily digest fires, `HH:MM`. */
  digestTime: ClockTime;
  /** No due notifications or digest on Saturdays and Sundays. */
  quietWeekends: boolean;
  /** "ABC-1 is Done - complete <task>?" when a task's Jira is all done. */
  jiraDone: boolean;
  /**
   * On the first Monday of each month at the digest time, a nudge to look
   * through Someday (only when it holds something).
   */
  somedayReview: boolean;
  /** "Focus done: <task>" when a focus session's time is up. */
  focusEnd: boolean;
}

export interface McpSettings {
  enabled: boolean;
  allowWrites: boolean;
}

/**
 * What a list does with a task the user just marked done there:
 * `countdown` keeps the row for `seconds` with a countdown, then collapses
 * it; `untilTomorrow` keeps it, checked, until the day changes.
 */
export type DoneTasksMode = "countdown" | "untilTomorrow";
export const DONE_TASKS_MODES: readonly DoneTasksMode[] = [
  "countdown",
  "untilTomorrow",
];

/** How strong the shrinking highlight behind a counting row is. */
export type DoneHighlight = "subtle" | "medium" | "strong";
export const DONE_HIGHLIGHTS: readonly DoneHighlight[] = [
  "subtle",
  "medium",
  "strong",
];

/** The countdown a done row may get, in seconds, in steps of half a second. */
export const DONE_SECONDS_MIN = 0.5;
export const DONE_SECONDS_MAX = 60;
/** The countdowns Settings offers, longest first. */
export const DONE_SECONDS_CHOICES: readonly number[] = [10, 5, 2, 1, 0.5];
/** How long a done row takes to slide away, in seconds; 0 = at once. */
export const DONE_HIDE_SECONDS: readonly number[] = [0, 0.5, 1, 2];

export interface DoneTasksSettings {
  mode: DoneTasksMode;
  /** `countdown`: how long the row stays before it hides. */
  seconds: number;
  /** `countdown`: how long hiding (the row collapsing) takes; 0 = instant. */
  hideSeconds: number;
  highlight: DoneHighlight;
  /**
   * A short sound, picked at random and synthesized in the page, when a
   * task is marked done in that page. Not for completions made in another
   * page or by the AI assistant.
   */
  sound: boolean;
}

export type CelebrationVolume = "low" | "medium" | "high";
export const CELEBRATION_VOLUMES: readonly CelebrationVolume[] = [
  "low",
  "medium",
  "high",
];

/** How many tasks done in a day earn a celebration: 1-20, default 3. */
export const CELEBRATION_EVERY_MIN = 1;
export const CELEBRATION_EVERY_MAX = 20;
export const CELEBRATION_EVERY_DEFAULT = 3;

/** The full-window celebration on every Nth task done in a day. */
export interface CelebrationSettings {
  enabled: boolean;
  /** Celebrate at every multiple of this many tasks done in a day. */
  every: number;
  /** Synthesized in the page; off until the user turns it on. */
  sound: boolean;
  volume: CelebrationVolume;
}

/**
 * How tall task rows are: `compact` keeps the title and its meta (project,
 * stage, counts, attachments) on one line when they fit; `twoLine` always
 * puts the meta on a second line under the title.
 */
export type TaskRowSize = "compact" | "twoLine";
export const TASK_ROW_SIZES: readonly TaskRowSize[] = ["compact", "twoLine"];

/** How often Taskbook asks Jira for the statuses of linked tickets. */
export type JiraRefreshMinutes = 15 | 30 | 60;
export const JIRA_REFRESH_MINUTES: readonly JiraRefreshMinutes[] = [15, 30, 60];

/**
 * Reading Jira statuses by itself. With an email here and an API token
 * (kept by the host in its own file, never in the database) Taskbook asks
 * `site` every `refreshMinutes` for the status of each Jira ticket linked
 * from an open task or a live project, and stores it on the links.
 */
export interface JiraSettings {
  enabled: boolean;
  /**
   * `https://<name>.atlassian.net`, no path; "" = not set. Bare Jira keys
   * (`ABC-123`) link to `<site>/browse/<key>`. A database opened with no
   * site takes it from the Jira links it already has.
   */
  site: string;
  /** The Atlassian account the API token belongs to. */
  email: string;
  refreshMinutes: JiraRefreshMinutes;
}

/** Focus sessions (./focus.ts). */
export interface FocusSettings {
  /** The length a session gets when none is picked: 25 or 50 minutes. */
  defaultMinutes: 25 | 50;
}

/** Everything the user can change in Settings, except the MCP and Jira tokens. */
export interface Settings {
  appearance: Appearance;
  taskRows: TaskRowSize;
  notifications: NotificationSettings;
  openAtLogin: boolean;
  mcp: McpSettings;
  doneTasks: DoneTasksSettings;
  celebrations: CelebrationSettings;
  jira: JiraSettings;
  focus: FocusSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  appearance: "system",
  taskRows: "compact",
  notifications: {
    due: true,
    reminder: true,
    digest: true,
    digestTime: "09:00",
    quietWeekends: true,
    jiraDone: true,
    somedayReview: true,
    focusEnd: true,
  },
  openAtLogin: false,
  mcp: { enabled: true, allowWrites: true },
  doneTasks: {
    mode: "countdown",
    seconds: 5,
    hideSeconds: 2,
    highlight: "subtle",
    sound: true,
  },
  celebrations: {
    enabled: true,
    every: CELEBRATION_EVERY_DEFAULT,
    sound: false,
    volume: "medium",
  },
  jira: {
    enabled: true,
    site: "",
    email: "",
    refreshMinutes: 30,
  },
  focus: { defaultMinutes: 25 },
};

/** Default due time used for reminders when a task has a date but no time. */
export const DEFAULT_DUE_TIME: ClockTime = "09:00";

export const INBOX_NAME = "Inbox";
