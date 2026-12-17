/**
 * Focus sessions (schema V9, core focus.ts). At most one session is active
 * (no `ended_at`): running (`resumed_at` set) or paused. Ending one logs it:
 * the row keeps its seconds and the task gets a "Focused 25 min" history
 * event; one stopped before {@link FOCUS_MIN_LOGGED_SECONDS} is dropped
 * instead. A session whose time ran out keeps `prompt` set while the
 * window asks what next ("Mark done", "+5 min", "Dismiss").
 *
 * A session whose time is up is settled (ended as completed, at the moment
 * it ran out) before any other focus change, even when the host has not
 * noticed yet (a Mac waking from sleep): {@link settleDueFocus}.
 *
 * The active session ends by itself, logged, when its task closes (done,
 * cancelled) or moves to the trash (restoring it starts nothing), and goes
 * away when the task is deleted for good (its sessions with it): see
 * {@link endFocusOfClosedTasks}, which the store runs in every change.
 */
import type {
  ActiveFocus,
  FinishedFocus,
  FocusState,
} from "@taskbook/contracts";
import {
  FOCUS_EXTEND_MINUTES,
  FOCUS_MAX_MINUTES,
  FOCUS_MIN_LOGGED_SECONDS,
  FOCUS_MIN_MINUTES,
  focusDurationText,
  focusElapsed,
  focusEndsAt,
  focusRemaining,
  isClosed,
  isFocusMinutes,
  type FocusSession,
  type ID,
  type Task,
} from "@taskbook/core";
import { badRequest, type Tx } from "./context";
import type { SqliteDriver, SqlValue } from "./driver";
import { getTask, getTaskAny, requireTask } from "./reads";

type Row = Record<string, SqlValue>;

export function focusFromRow(r: Row): FocusSession {
  const sn = (v: SqlValue | undefined) =>
    v === null || v === undefined ? null : String(v);
  return {
    id: String(r.id),
    taskId: String(r.task_id),
    startedAt: String(r.started_at),
    endedAt: sn(r.ended_at),
    seconds: Number(r.seconds ?? 0),
    plannedMinutes: Number(r.planned_minutes ?? 0),
    resumedAt: sn(r.resumed_at),
    pausedAt: sn(r.paused_at),
    completed: Number(r.completed ?? 0) === 1,
  };
}

export function activeFocus(db: SqliteDriver): FocusSession | null {
  const r = db.get<Row>(
    "SELECT * FROM focus_sessions WHERE ended_at IS NULL LIMIT 1",
  );
  return r ? focusFromRow(r) : null;
}

/** Ended sessions, oldest first (the backup's). */
export function endedFocusSessions(db: SqliteDriver): FocusSession[] {
  return db
    .all<Row>(
      "SELECT * FROM focus_sessions WHERE ended_at IS NOT NULL ORDER BY started_at, id",
    )
    .map(focusFromRow);
}

/**
 * Whether a session on this task should stop: the task is gone, in the
 * trash (`getTask` reads live tasks only) or closed.
 */
function focusTaskGone(task: Task | null): boolean {
  return !task || isClosed(task.status);
}

export function focusState(db: SqliteDriver, now: Date): FocusState {
  const nowMs = now.getTime();
  const s = activeFocus(db);
  let active: ActiveFocus | null = null;
  if (s) {
    const task = getTask(db, s.taskId);
    const endsAt = focusEndsAt(s);
    active = {
      id: s.id,
      taskId: s.taskId,
      title: task?.title ?? "",
      projectId: task?.projectId ?? "",
      startedAt: s.startedAt,
      plannedMinutes: s.plannedMinutes,
      running: s.resumedAt !== null,
      focusedSeconds: focusElapsed(s, nowMs),
      remainingSeconds: focusRemaining(s, nowMs),
      endsAt: endsAt === null ? null : new Date(endsAt).toISOString(),
    };
  }
  let finished: FinishedFocus | null = null;
  const p = db.get<Row>(
    "SELECT * FROM focus_sessions WHERE prompt = 1 AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1",
  );
  if (p) {
    const f = focusFromRow(p);
    const task = getTask(db, f.taskId);
    if (task)
      finished = {
        id: f.id,
        taskId: f.taskId,
        title: task.title,
        seconds: f.seconds,
        endedAt: f.endedAt!,
        taskOpen: !isClosed(task.status),
      };
  }
  return { active, finished, at: now.toISOString() };
}

function touchFocus(tx: Tx, taskId: ID): void {
  tx.touch("focus", { taskIds: [taskId] });
}

function clearPrompt(tx: Tx): void {
  const n = tx.db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM focus_sessions WHERE prompt = 1",
  );
  if (!Number(n?.n ?? 0)) return;
  tx.db.run("UPDATE focus_sessions SET prompt = 0 WHERE prompt = 1");
  tx.touch("focus");
}

/**
 * End a session at `endIso`: log it (history on its task), or drop it when
 * it was stopped early and under a minute. Returns the ended session, or
 * null when it was dropped.
 */
function endSession(
  tx: Tx,
  s: FocusSession,
  endIso: string,
  completed: boolean,
  prompt = false,
): FocusSession | null {
  const seconds = completed
    ? s.plannedMinutes * 60
    : focusElapsed(s, Date.parse(endIso));
  touchFocus(tx, s.taskId);
  if (!completed && seconds < FOCUS_MIN_LOGGED_SECONDS) {
    tx.db.run("DELETE FROM focus_sessions WHERE id = ?", [s.id]);
    return null;
  }
  tx.db.run(
    "UPDATE focus_sessions SET ended_at = ?, seconds = ?, resumed_at = NULL, paused_at = NULL, completed = ?, prompt = ? WHERE id = ?",
    [endIso, seconds, completed ? 1 : 0, prompt ? 1 : 0, s.id],
  );
  // A task just moved to the trash still gets its focused time logged.
  const task = getTaskAny(tx.db, s.taskId)?.task;
  if (task)
    tx.record({
      at: endIso,
      kind: "task_focused",
      entity: "task",
      entityId: task.id,
      projectId: task.projectId,
      taskId: task.id,
      summary: `Focused ${focusDurationText(seconds)}`,
      after: { seconds, plannedMinutes: s.plannedMinutes, completed },
    });
  return { ...s, endedAt: endIso, seconds, completed };
}

function minutesArg(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  if (!isFocusMinutes(value))
    throw badRequest(
      `minutes must be a whole number from ${FOCUS_MIN_MINUTES} to ${FOCUS_MAX_MINUTES}.`,
    );
  return value;
}

/**
 * Start a session on a task. A session already active is ended (and
 * logged) first; a finished one stops asking.
 */
export function startFocus(
  tx: Tx,
  taskId: unknown,
  minutes: unknown,
  defaultMinutes: number,
  openedAt: number,
): FocusSession {
  if (typeof taskId !== "string" || !taskId)
    throw badRequest("taskId must be a task id.");
  const task = requireTask(tx.db, taskId);
  if (isClosed(task.status))
    throw badRequest(
      `"${task.title}" is ${task.status}: reopen it to focus on it.`,
    );
  const planned = minutesArg(minutes, defaultMinutes);
  settleDueFocus(tx, openedAt);
  const current = activeFocus(tx.db);
  if (current) endSession(tx, current, tx.nowIso, false);
  clearPrompt(tx);
  const s: FocusSession = {
    id: tx.newId(),
    taskId: task.id,
    startedAt: tx.nowIso,
    endedAt: null,
    seconds: 0,
    plannedMinutes: planned,
    resumedAt: tx.nowIso,
    pausedAt: null,
    completed: false,
  };
  tx.db.run(
    "INSERT INTO focus_sessions (id, task_id, started_at, seconds, planned_minutes, resumed_at) VALUES (?, ?, ?, 0, ?, ?)",
    [s.id, s.taskId, s.startedAt, s.plannedMinutes, s.resumedAt],
  );
  touchFocus(tx, task.id);
  return s;
}

/**
 * The active session, after settling one whose time is up. Null when that
 * ended it; refused when there was none at all.
 */
function activeAfterSettling(tx: Tx, openedAt: number): FocusSession | null {
  if (settleDueFocus(tx, openedAt)) return null;
  const s = activeFocus(tx.db);
  if (!s) throw badRequest("No focus session is running.");
  return s;
}

/**
 * Pause the active session (a paused one stays as it is). Null when its
 * time had run out: then it ended instead.
 */
export function pauseFocus(tx: Tx, openedAt: number): FocusSession | null {
  const s = activeAfterSettling(tx, openedAt);
  if (!s || !s.resumedAt) return s;
  const seconds = focusElapsed(s, tx.now.getTime());
  tx.db.run(
    "UPDATE focus_sessions SET seconds = ?, resumed_at = NULL, paused_at = ? WHERE id = ?",
    [seconds, tx.nowIso, s.id],
  );
  touchFocus(tx, s.taskId);
  return { ...s, seconds, resumedAt: null, pausedAt: tx.nowIso };
}

/** Resume a paused session (a running one stays as it is). */
export function resumeFocus(tx: Tx, openedAt: number): FocusSession | null {
  const s = activeAfterSettling(tx, openedAt);
  if (!s || s.resumedAt) return s;
  tx.db.run(
    "UPDATE focus_sessions SET resumed_at = ?, paused_at = NULL WHERE id = ?",
    [tx.nowIso, s.id],
  );
  touchFocus(tx, s.taskId);
  return { ...s, resumedAt: tx.nowIso, pausedAt: null };
}

/**
 * Stop the active session early and log it. Returns it, or null when
 * nothing was running or it was under a minute (dropped). One whose time
 * had run out ends as completed.
 */
export function stopFocus(tx: Tx, openedAt: number): FocusSession | null {
  const settled = settleDueFocus(tx, openedAt);
  if (settled) return settled.session;
  const s = activeFocus(tx.db);
  if (!s) return null;
  return endSession(tx, s, tx.nowIso, false);
}

/**
 * Add minutes to the active session; with none active, start a new session
 * of that length on the task of the finished one the window asks about.
 */
export function extendFocus(
  tx: Tx,
  minutes: unknown,
  defaultMinutes: number,
  openedAt: number,
): FocusSession {
  const add = minutesArg(minutes, FOCUS_EXTEND_MINUTES);
  // Time already up: it ends, and +5 starts a new session after it.
  settleDueFocus(tx, openedAt);
  const s = activeFocus(tx.db);
  if (s) {
    const planned = Math.min(FOCUS_MAX_MINUTES, s.plannedMinutes + add);
    tx.db.run("UPDATE focus_sessions SET planned_minutes = ? WHERE id = ?", [
      planned,
      s.id,
    ]);
    touchFocus(tx, s.taskId);
    return { ...s, plannedMinutes: planned };
  }
  const p = tx.db.get<{ task_id: string }>(
    "SELECT task_id FROM focus_sessions WHERE prompt = 1 ORDER BY ended_at DESC LIMIT 1",
  );
  if (!p) throw badRequest("No focus session to extend.");
  return startFocus(tx, p.task_id, add, defaultMinutes, openedAt);
}

/** Stop asking about a finished session. */
export function dismissFocus(tx: Tx): void {
  clearPrompt(tx);
}

/**
 * End the running session if its time is up, as completed at the moment it
 * ran out. It keeps asking (`prompt`) unless that moment came before
 * `openedAt`, when this store was opened (the app was not running then):
 * `late`. A Mac that slept with the app running is not late. Returns it,
 * or null.
 */
export function settleDueFocus(
  tx: Tx,
  openedAt: number,
): { session: FocusSession; task: Task; late: boolean } | null {
  const s = activeFocus(tx.db);
  const endsAt = s ? focusEndsAt(s) : null;
  if (!s || endsAt === null || endsAt > tx.now.getTime()) return null;
  const late = endsAt < openedAt;
  const task = getTask(tx.db, s.taskId);
  const ended = endSession(tx, s, new Date(endsAt).toISOString(), true, !late);
  if (!ended || !task) return null;
  return { session: ended, task, late };
}

/**
 * The active session ends (logged) when a change closes its task. Runs in
 * the change's own transaction, for the tasks it touched.
 */
export function endFocusOfClosedTasks(tx: Tx, taskIds: ReadonlySet<ID>): void {
  if (taskIds.size === 0) return;
  const s = activeFocus(tx.db);
  if (!s || !taskIds.has(s.taskId)) return;
  if (focusTaskGone(getTask(tx.db, s.taskId)))
    endSession(tx, s, tx.nowIso, false);
}

/** The active session's task, to see after a change whether it went. */
export function activeFocusTaskId(db: SqliteDriver): ID | null {
  const r = db.get<{ task_id: string }>(
    "SELECT task_id FROM focus_sessions WHERE ended_at IS NULL LIMIT 1",
  );
  return r ? String(r.task_id) : null;
}

/** Restore ended sessions from a backup; bad rows are skipped. Returns the count. */
export function restoreFocusSessions(
  db: SqliteDriver,
  sessions: readonly unknown[],
  taskIds: ReadonlySet<ID>,
): number {
  let kept = 0;
  const seen = new Set<string>();
  for (const raw of sessions) {
    if (typeof raw !== "object" || raw === null) continue;
    const f = raw as Partial<FocusSession>;
    if (
      typeof f.id !== "string" ||
      seen.has(f.id) ||
      typeof f.taskId !== "string" ||
      !taskIds.has(f.taskId) ||
      typeof f.startedAt !== "string" ||
      typeof f.endedAt !== "string" ||
      typeof f.seconds !== "number" ||
      !Number.isFinite(f.seconds) ||
      f.seconds < 0
    )
      continue;
    const planned = isFocusMinutes(f.plannedMinutes)
      ? f.plannedMinutes
      : Math.max(FOCUS_MIN_MINUTES, Math.ceil(f.seconds / 60));
    db.run(
      "INSERT INTO focus_sessions (id, task_id, started_at, ended_at, seconds, planned_minutes, completed) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        f.id,
        f.taskId,
        f.startedAt,
        f.endedAt,
        Math.round(f.seconds),
        planned,
        f.completed ? 1 : 0,
      ],
    );
    seen.add(f.id);
    kept++;
  }
  return kept;
}
