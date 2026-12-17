/**
 * What the API returns: domain records from @taskbook/core plus the derived
 * fields a screen needs (people, attachments, counts), so the web app never
 * has to join anything itself.
 */
import type {
  AchievementCategory,
  AchievementStats,
  Actor,
  Agenda,
  Attachment,
  ClockTime,
  Comment,
  HistoryEvent,
  ID,
  Instant,
  IsoDate,
  Person,
  Project,
  ProjectHealth,
  ProjectStatus,
  Settings,
  SimilarReason,
  Stage,
  StageReadiness,
  StageSpan,
  Task,
  TalkingPoint,
  TaskRef,
  TemplateKind,
} from "@taskbook/core";

/**
 * An open task that looks like one about to be added (core `similar.ts`):
 * enough for "Similar open task: <title> - <project> - <due>".
 */
export interface SimilarTask extends TaskRef {
  projectId: ID;
  parentId: ID | null;
  dueDate: IsoDate;
  dueTime: ClockTime | null;
  /** An open occurrence of a repeating series. */
  repeats: boolean;
  /** Parked in Someday (still a match: the same work, set aside). */
  someday: boolean;
  /** Why: a shared Jira key, a shared link, or a similar title. */
  reason: SimilarReason;
}

/** A task with what a row or card shows. */
export interface TaskView extends Task {
  /** People linked to the task, in the order they were added. */
  personIds: ID[];
  attachments: Attachment[];
  subtaskCount: number;
  subtaskDoneCount: number;
  commentCount: number;
  /**
   * For a repeating task: the occurrence whose completion created this one
   * (when it was done), else null.
   */
  previous: PreviousOccurrence | null;
  /**
   * The open (not done or cancelled) tasks this one is blocked by, oldest
   * link first; empty = not blocked.
   */
  openBlockers: TaskRef[];
  /**
   * "Jira done - Complete": the task is open, every Jira link on it reads
   * done and Taskbook suggested completing it (not dismissed since). See
   * core `jiraDoneSuggested`.
   */
  jiraDoneSuggested: boolean;
}

/** The occurrence before this one of a repeating task. */
export interface PreviousOccurrence {
  id: ID;
  /** The date it was due, or null when it had none. */
  dueDate: IsoDate | null;
  /** When it was marked done (an ISO instant). */
  completedAt: string | null;
}

/** Everything the task detail panel shows. */
export interface TaskDetail {
  task: TaskView;
  project: Project;
  stage: Stage | null;
  /** The parent when this is a subtask. */
  parent: TaskView | null;
  subtasks: TaskView[];
  people: Person[];
  /** Oldest first. */
  comments: Comment[];
  /** Newest first. */
  history: HistoryEvent[];
  /** Every task this one is blocked by, open or closed, oldest link first. */
  blockedBy: TaskRef[];
  /** Every task blocked by this one, oldest link first. */
  blocking: TaskRef[];
  /** Seconds of focus sessions logged on it (ended ones). */
  focusedSeconds: number;
}

export interface ProjectCounts {
  /** Every task, subtasks included. */
  total: number;
  /** todo + doing + waiting, parked ones included. */
  open: number;
  /** Open, not parked in Someday, due before today. */
  overdue: number;
  /** Open, not parked in Someday, due today. */
  dueToday: number;
  /** Open tasks parked in Someday. */
  someday: number;
  done: number;
}

export interface NextDue {
  taskId: ID;
  title: string;
  dueDate: IsoDate;
  dueTime: ClockTime | null;
}

/** A project card / header: the project, its stages and links, and counts. */
export interface ProjectView extends Project {
  /** Ordered. */
  stages: Stage[];
  /** Attachments on the project itself (Confluence, Jira epic, Slack...). */
  links: Attachment[];
  counts: ProjectCounts;
  /** The earliest open task due today or later (not in Someday), or null. */
  nextDue: NextDue | null;
  /**
   * The stage running today (its span, own dates or derived from its
   * tasks, contains today; see core timeline.ts), or null.
   */
  currentStageId: ID | null;
  /**
   * Each stage's readiness (done / open top-level tasks, percent, and
   * warnings about its end; see core readiness.ts), in stage order.
   */
  readiness: StageReadiness[];
  /**
   * On track / at risk / off track with the reasons and their tasks, and a
   * quiet note (see core health.ts). Null for paused and archived projects
   * and the Inbox.
   */
  health: ProjectHealth | null;
}

export interface PersonView extends Person {
  openTaskCount: number;
  /** Open 1:1 talking points ("Talk about"). */
  openPointCount: number;
}

/** A 1:1 talking point with the task it links to (when it still exists). */
export interface TalkingPointView extends TalkingPoint {
  task: TaskRef | null;
}

/** GET /api/people/:id/talking-points */
export interface TalkingPointList {
  personId: ID;
  /** Open points, in the order they will be raised. */
  open: TalkingPointView[];
  /**
   * Checked points, newest first: by default those checked within the last
   * 30 days (Warsaw dates); every one with `?discussed=all`.
   */
  discussed: TalkingPointView[];
}

export interface PersonDetail {
  person: PersonView;
  /** Open tasks, by due date. */
  openTasks: TaskView[];
  /** Tasks waiting on them (status `waiting`), by due (follow-up) date. */
  waitingOn: TaskView[];
}

export interface TemplateSummary {
  id: ID;
  name: string;
  description: string;
  kind: TemplateKind;
  stageCount: number;
  /** Tasks the template creates, subtasks included. */
  taskCount: number;
  updatedAt: string;
}

export type AgendaView = Agenda<TaskView> & { days: number };

/**
 * A task in the trash (GET /api/trash). Subtasks in the trash under a
 * trashed parent are not listed on their own: they come back with it.
 */
export interface TrashItem {
  task: Task;
  /** When it was moved to the trash. */
  deletedAt: Instant;
  /** Whole days before it is deleted for good (0 = at the next purge). */
  daysLeft: number;
  /**
   * Its subtasks in the trash (trashed with it or before), which come back
   * and are deleted forever with it.
   */
  subtaskCount: number;
  /** The parent's title, for a subtask trashed on its own; else null. */
  parentTitle: string | null;
}

/** The trash, newest first. */
export interface TrashList {
  items: TrashItem[];
  /** How long a task stays in the trash (days). */
  retentionDays: number;
}

export interface SearchResults {
  tasks: TaskView[];
  projects: ProjectView[];
  people: PersonView[];
}

/** The first call the web app makes. */
export interface Bootstrap {
  version: string;
  today: IsoDate;
  /**
   * Tasks the user (or an AI assistant over MCP) marked done on `today`
   * (Europe/Warsaw), each once and subtasks included. Counted from history, so within a day it never goes
   * down: reopening or deleting a task does not lower it. The one exception
   * is a backup restore, which replaces history and with it the count.
   */
  doneToday: number;
  projects: ProjectView[];
  people: PersonView[];
  templates: TemplateSummary[];
  settings: Settings;
  unreadNotifications: number;
}

export interface HistoryPage {
  /** Newest first. */
  events: HistoryEvent[];
  /** Pass as `before` for the next (older) page; null when there is none. */
  nextBefore: number | null;
}

/* ------------------------------ achievements ------------------------------ */

/** One badge as the Achievements page shows it. */
export interface AchievementView {
  id: string;
  /** "???" for a secret one still locked. */
  title: string;
  description: string;
  emoji: string;
  category: AchievementCategory;
  secret: boolean;
  unlockedAt: Instant | null;
  /** Counted badges still locked: how far along (value <= target). */
  progress: { value: number; target: number } | null;
}

export interface AchievementList {
  /** Catalog order. */
  achievements: AchievementView[];
  stats: AchievementStats;
}

/** A task's first completion, as the completion log keeps it (backups). */
export interface CompletionRecord {
  taskId: ID;
  at: Instant;
  projectId: ID | null;
  actor: Extract<Actor, "user" | "mcp">;
  recurring: boolean;
}

/** A stage on the timeline: the stage and when it runs (null = no bar). */
export interface TimelineStage extends Stage {
  span: StageSpan | null;
  /** How far along it is and its warnings (see core readiness.ts). */
  readiness: StageReadiness;
}

/** One project's row group on the timeline. */
export interface TimelineProject {
  id: ID;
  name: string;
  emoji: string;
  color: string;
  status: ProjectStatus;
  /** As on ProjectView: null for paused projects. */
  health: ProjectHealth | null;
  /** The stage running today, or null. */
  currentStageId: ID | null;
  /** In stage order. */
  stages: TimelineStage[];
}

/**
 * `GET /api/timeline`: active and paused projects (not archived, not the
 * Inbox) in project order, each with its stages' spans.
 */
export interface TimelineView {
  today: IsoDate;
  /** The range asked for, or null when none was (every stage is listed). */
  from: IsoDate | null;
  to: IsoDate | null;
  projects: TimelineProject[];
}
