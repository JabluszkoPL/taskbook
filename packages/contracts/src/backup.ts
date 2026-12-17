/**
 * The JSON backup format: every table as domain records. The MCP token is
 * never part of it. `GET /api/backup` returns one; `POST /api/backup/restore`
 * replaces all data with one; the host writes one a day into
 * `<dataDir>/backups/` (14 kept).
 */
import type { CompletionRecord } from "./views";
import type {
  AchievementUnlock,
  Attachment,
  BlockerLink,
  Checklist,
  Comment,
  FocusSession,
  HistoryEvent,
  ID,
  Instant,
  Notification,
  Person,
  Project,
  Settings,
  Stage,
  Task,
  TalkingPoint,
  Template,
} from "@taskbook/core";

export const BACKUP_FORMAT = "taskbook-backup";
export const BACKUP_VERSION = 1;

export interface TaskPersonLink {
  taskId: ID;
  personId: ID;
}

/**
 * A task as a backup holds it: `deletedAt` is set when it is in the trash
 * (left out for live tasks and by older builds).
 */
export type BackupTask = Task & { deletedAt?: Instant | null };

export interface BackupData {
  projects: Project[];
  stages: Stage[];
  tasks: BackupTask[];
  people: Person[];
  taskPeople: TaskPersonLink[];
  attachments: Attachment[];
  /**
   * "Blocked by" links. Absent in backups from before them; links to a task
   * the backup lacks are dropped on restore.
   */
  taskBlockers?: BlockerLink[];
  comments: Comment[];
  history: HistoryEvent[];
  templates: Template[];
  /**
   * Checklists (left out by builds from before them: a restore of such a
   * backup keeps the checklists already there).
   */
  checklists?: Checklist[];
  /**
   * 1:1 talking points (left out by builds from before them: a restore of
   * such a backup keeps the points already there whose person it restores).
   */
  talkingPoints?: TalkingPoint[];
  notifications: Notification[];
  settings: Settings;
  /**
   * Unlocked badges and the completion log behind them (left out by older
   * builds). A restore adds them to what is there: badges are never lost.
   */
  achievements?: AchievementUnlock[];
  completions?: CompletionRecord[];
  /**
   * Ended focus sessions (left out by older builds); ones on a task the
   * backup lacks are dropped on restore. A running session is not kept.
   */
  focusSessions?: FocusSession[];
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  appVersion: string;
  schemaVersion: number;
  data: BackupData;
}

/** Null when `value` looks like a backup this version can restore. */
export function checkBackup(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return "Not a backup file.";
  const v = value as Record<string, unknown>;
  if (v.format !== BACKUP_FORMAT) return "Not a Taskbook backup (format).";
  if (v.version !== BACKUP_VERSION)
    return `Unsupported backup version ${String(v.version)}.`;
  const d = v.data as Record<string, unknown> | undefined;
  if (typeof d !== "object" || d === null) return "Backup has no data.";
  for (const key of [
    "projects",
    "stages",
    "tasks",
    "people",
    "taskPeople",
    "attachments",
    "comments",
    "history",
    "templates",
    "notifications",
  ]) {
    if (!Array.isArray(d[key])) return `Backup data.${key} must be a list.`;
  }
  for (const key of [
    "achievements",
    "completions",
    "focusSessions",
    "checklists",
    "talkingPoints",
  ]) {
    if (d[key] !== undefined && !Array.isArray(d[key]))
      return `Backup data.${key} must be a list.`;
  }
  if (d.taskBlockers !== undefined && !Array.isArray(d.taskBlockers))
    return "Backup data.taskBlockers must be a list.";
  return null;
}
