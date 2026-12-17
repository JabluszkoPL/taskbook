/**
 * Live events, sent over Server-Sent Events at `GET /api/events`.
 *
 * Wire format: one `event: <type>` line and one `data: <json>` line per
 * event, a blank line after. A comment line (`: ping`) is sent every 25 s to
 * keep the connection open. EventSource reconnects on its own; after a
 * reconnect the client should refetch what it shows (events are not
 * replayed).
 */
import type {
  AchievementUnlock,
  Actor,
  ID,
  Notification,
  Settings,
} from "@taskbook/core";
import type { TaskView } from "./views";

/** What kind of data a change touched; the client refetches those. */
export type ChangeEntity =
  | "projects"
  | "tasks"
  | "people"
  | "templates"
  | "checklists"
  | "talkingPoints"
  | "history"
  | "notifications"
  | "settings"
  | "achievements"
  | "focus";

/** A committed change (from the UI, MCP, an import or a restore). */
export interface ChangeEvent {
  type: "change";
  actor: Actor;
  entities: ChangeEntity[];
  /** Tasks created, changed or deleted. */
  taskIds: ID[];
  /** Projects whose content or header changed. */
  projectIds: ID[];
  /**
   * Tasks this change marked done, as they are now (left out when none). The
   * page treats a completion by the MCP like a click: the row stays with its
   * countdown, the check sparkles, and it counts toward celebrations.
   */
  completed?: TaskView[];
  /**
   * Badges this change unlocked (left out when none): the page announces
   * them with a banner from the top.
   */
  achievements?: AchievementUnlock[];
  /**
   * Tasks this change left with no open blocker because one closed (done or
   * cancelled), still open and unblocked after it (left out when none). The
   * window that closed the blocker - every window, for an MCP change - says
   * "Unblocked: <title>".
   */
  unblocked?: UnblockedTask[];
  at: string;
}

/** A task a closed blocker left unblocked. */
export interface UnblockedTask {
  id: ID;
  title: string;
  /** The blocker whose closing unblocked it, when known. */
  by: ID | null;
}

export interface HelloEvent {
  type: "hello";
  version: string;
  at: string;
}

/** A notification just fired; the page may show it with the Notification API. */
export interface NotificationEvent {
  type: "notification";
  notification: Notification;
}

/** Open this task in the window (a notification was clicked, or MCP asked). */
export interface OpenTaskEvent {
  type: "open_task";
  taskId: ID;
}

/**
 * Show this view of the web app, a path like `/someday` (a notification
 * without a task was clicked).
 */
export interface OpenViewEvent {
  type: "open_view";
  path: string;
}

export interface SettingsEvent {
  type: "settings";
  settings: Settings;
}

export type LiveEvent =
  | HelloEvent
  | ChangeEvent
  | NotificationEvent
  | OpenTaskEvent
  | OpenViewEvent
  | SettingsEvent;

export type LiveEventType = LiveEvent["type"];

/** Frame one event for the wire. */
export function encodeSse(event: LiveEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
