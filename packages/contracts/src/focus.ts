/**
 * Focus sessions over REST (`/api/focus`) and MCP. One session at a time,
 * kept by the host: every window and the Mac app's menu bar show the same
 * one, and it survives reloads and restarts. docs/API.md has the endpoints.
 */
import type { ID } from "@taskbook/core";

/** The running or paused session, as of {@link FocusState.at}. */
export interface ActiveFocus {
  id: ID;
  taskId: ID;
  /** The task's title and project, to show without another request. */
  title: string;
  projectId: ID;
  startedAt: string;
  plannedMinutes: number;
  running: boolean;
  /** Seconds focused so far. */
  focusedSeconds: number;
  /** Seconds left of the plan (it counts down from `at` while running). */
  remainingSeconds: number;
  /** When the time runs out, while running; null while paused. */
  endsAt: string | null;
}

/**
 * A session whose time ran out and that the window still asks about
 * ("Mark done", "+5 min", "Dismiss"), until one of them is picked or a new
 * session starts.
 */
export interface FinishedFocus {
  id: ID;
  taskId: ID;
  title: string;
  /** Seconds focused (its planned length). */
  seconds: number;
  endedAt: string;
  /** The task is still open (not done or cancelled), so "Mark done" fits. */
  taskOpen: boolean;
}

export interface FocusState {
  active: ActiveFocus | null;
  finished: FinishedFocus | null;
  /** The host's clock when this was read. */
  at: string;
}

/** `POST /api/focus`: start a session; a running one is stopped (and logged) first. */
export interface StartFocusRequest {
  taskId: ID;
  /** 1-240; default Settings -> Focus length. */
  minutes?: number;
}

/**
 * `POST /api/focus/extend`: add minutes to the active session, or, when
 * none runs, start a new one of that length on the finished session's task.
 */
export interface ExtendFocusRequest {
  /** 1-240; default 5. */
  minutes?: number;
}
