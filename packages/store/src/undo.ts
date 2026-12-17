/**
 * Undo a whole change the page made (SPEC "Undo"). A write the page may
 * want to take back runs through {@link Store.undoable}: the history events
 * it wrote become a token (`<first seq>.<last seq>.<last event id>`), which
 * the host hands back in the `Taskbook-Undo` header. Undoing the token
 * reverts those events as one new change (with its own history):
 *
 *  - Field changes go back to their old values (core `changeUndo`). A later
 *    change to the same field (an undoable history event after the token,
 *    even one that set it back to the same value) refuses the undo; a field
 *    already back (a subtask that followed its parent) is left alone.
 *  - A task closed again (an undone reopen) gets its old completion time
 *    back; that re-completion is logged as a status change, so it does not
 *    count as a completion today (badges, the day's count).
 *  - Tasks the change moved to the trash come back (a subtask with its
 *    parent), unless trashed again since or deleted for good.
 *  - A repeating task whose completion is undone also loses the next
 *    occurrence that completion made, when nothing has touched that
 *    occurrence (or its subtasks) since: no history event after the change,
 *    no blocker link to or from it, not in the trash. A touched occurrence
 *    stays.
 */
import {
  changeUndo,
  isClosed,
  undoPlan,
  type ChangeUndo,
  type HistoryEvent,
  type ID,
  type Task,
  type TaskStatus,
} from "@taskbook/core";
import { badRequest, conflict, type Tx } from "./context";
import type { SqliteDriver, SqlValue } from "./driver";
import { updatePerson } from "./people";
import { updateProject, updateStage } from "./projects";
import * as reads from "./reads";
import { historyFromRow } from "./rows";
import { updateTask } from "./tasks";
import { getTrashed, restoreTask } from "./trash";

type Row = Record<string, SqlValue>;

const quote = (s: string) => `"${s}"`;

/** The newest history seq (0 when there is none). */
export function historySeq(db: SqliteDriver): number {
  const row = db.get<{ s: number | null }>("SELECT MAX(seq) AS s FROM history");
  return Number(row?.s ?? 0);
}

function eventsBetween(db: SqliteDriver, from: number, to: number) {
  return db
    .all<Row>("SELECT * FROM history WHERE seq > ? AND seq <= ? ORDER BY seq", [
      from,
      to,
    ])
    .map(historyFromRow);
}

/**
 * The token for what was written after history seq `from`, or null when
 * nothing of it can be undone.
 */
export function undoToken(db: SqliteDriver, from: number): string | null {
  const events = eventsBetween(db, from, historySeq(db));
  if (!events.length || !changeUndo(events)) return null;
  const last = events[events.length - 1]!;
  return `${events[0]!.seq}.${last.seq}.${last.id}`;
}

const TOO_OLD = "That change can no longer be undone.";

interface Token {
  from: number;
  to: number;
  lastId: string;
}

function parseToken(token: unknown): Token {
  const m =
    typeof token === "string" ? /^(\d+)\.(\d+)\.(.+)$/.exec(token) : null;
  if (!m || Number(m[1]) > Number(m[2])) throw badRequest("Not an undo token.");
  return { from: Number(m[1]), to: Number(m[2]), lastId: m[3]! };
}

function tokenEvents(db: SqliteDriver, t: Token): HistoryEvent[] {
  const events = eventsBetween(db, t.from - 1, t.to);
  // History was pruned (even partly), or replaced by a backup restore.
  if (
    events.length !== t.to - t.from + 1 ||
    events[0]!.seq !== t.from ||
    events[events.length - 1]!.id !== t.lastId
  )
    throw conflict(TOO_OLD);
  return events;
}

const norm = (k: string, v: unknown) =>
  JSON.stringify(k === "draft" ? (v ?? "") : (v ?? null));

/**
 * Undo the changes behind `tokens`, newest first (by their history, not
 * the order given), as one change.
 */
export function undoChanges(tx: Tx, tokens: readonly unknown[]): void {
  if (!Array.isArray(tokens) || tokens.length === 0)
    throw badRequest("tokens must be a list of undo tokens.");
  const parsed = tokens.map(parseToken).sort((a, b) => b.to - a.to);
  // What was there before this undo wrote anything: later events by this
  // undo itself are not "changed since".
  const top = historySeq(tx.db);
  const undone: Token[] = [];
  for (const token of parsed) {
    const events = tokenEvents(tx.db, token);
    const plan = changeUndo(events);
    if (!plan) throw badRequest("This change cannot be undone.");
    restore(tx, plan);
    revertFields(tx, plan, { token, top, undone });
    dropNextOccurrences(tx, plan, events, token.to);
    undone.push(token);
  }
}

function restore(tx: Tx, plan: ChangeUndo): void {
  const ids = new Set(plan.restore.map((r) => r.id));
  for (const { id, deletedAt } of plan.restore) {
    const trashed = getTrashed(tx.db, id);
    if (!trashed) {
      if (reads.getTask(tx.db, id)) continue; // back already
      throw conflict("That task was deleted for good: it cannot come back.");
    }
    if (trashed.deletedAt !== deletedAt)
      throw conflict(
        `${quote(trashed.task.title)} was moved to the trash again since.`,
      );
    // A subtask trashed with its parent comes back with it.
    if (trashed.task.parentId && ids.has(trashed.task.parentId)) continue;
    restoreTask(tx, id);
  }
}

function current(tx: Tx, entity: string, id: ID): Record<string, unknown> {
  const found =
    entity === "task"
      ? reads.getTask(tx.db, id)
      : entity === "project"
        ? reads.getProject(tx.db, id)
        : entity === "stage"
          ? reads.getStage(tx.db, id)
          : reads.getPerson(tx.db, id);
  if (!found) throw conflict(`That ${entity} is in the trash or gone.`);
  return found as unknown as Record<string, unknown>;
}

/** Where in history a later change to a field would be. */
interface Since {
  token: Token;
  /** The newest seq before this undo began. */
  top: number;
  /** Newer tokens this undo already took back (their events don't count). */
  undone: Token[];
}

/** Has `field` of the entity been changed (undoably) since the token? */
function changedSince(
  tx: Tx,
  p: ChangeUndo["plans"][number],
  field: string,
  since: Since,
): boolean {
  const later = tx.db
    .all<Row>(
      "SELECT * FROM history WHERE seq > ? AND seq <= ? AND entity = ? AND entity_id = ? ORDER BY seq",
      [since.token.to, since.top, p.entity, p.id],
    )
    .map(historyFromRow)
    .filter((e) => !since.undone.some((t) => e.seq >= t.from && e.seq <= t.to));
  return later.some((e) => {
    const plan = undoPlan(e);
    return !!plan && field in plan.patch;
  });
}

/**
 * When the task last closed before the change: its completion time, put
 * back when an undone reopen closes it again. Null when history no longer
 * has it.
 */
function closedAt(tx: Tx, id: ID, before: number): string | null {
  const rows = tx.db.all<Row>(
    "SELECT * FROM history WHERE entity = 'task' AND entity_id = ? AND seq < ? AND kind IN ('task_completed', 'status_changed') ORDER BY seq DESC",
    [id, before],
  );
  for (const e of rows.map(historyFromRow)) {
    if (typeof e.after === "string" && isClosed(e.after as TaskStatus))
      return e.at;
    return null;
  }
  return null;
}

const CHANGED =
  "It has changed since; undo the newer change first, or change it by hand.";

function revertFields(tx: Tx, plan: ChangeUndo, since: Since): void {
  // Parents first: their subtasks follow them back.
  const isSub = (p: (typeof plan.plans)[number]) =>
    p.entity === "task" && !!reads.getTask(tx.db, p.id)?.parentId;
  const ordered = [
    ...plan.plans.filter((p) => !isSub(p)),
    ...plan.plans.filter(isSub),
  ];
  for (const p of ordered) {
    const now = current(tx, p.entity, p.id);
    const patch: Record<string, unknown> = {};
    for (const [k, before] of Object.entries(p.patch)) {
      if (changedSince(tx, p, k, since)) throw conflict(CHANGED);
      const at = norm(k, now[k]);
      if (at === norm(k, p.expect[k])) patch[k] = before;
      else if (at !== norm(k, before)) throw conflict(CHANGED);
    }
    if (Object.keys(patch).length === 0) continue;
    const body = patch as never;
    if (p.entity === "task") {
      const reclose =
        typeof patch.status === "string" &&
        isClosed(patch.status as TaskStatus) &&
        !isClosed(now.status as TaskStatus);
      const at = reclose ? closedAt(tx, p.id, since.token.from) : null;
      const mark = historySeq(tx.db);
      updateTask(tx, p.id, body);
      if (reclose) recloseAsBefore(tx, p.id, at, mark);
    } else if (p.entity === "project") updateProject(tx, p.id, body);
    else if (p.entity === "stage") updateStage(tx, p.id, body);
    else updatePerson(tx, p.id, body);
  }
}

/**
 * An undone reopen closed the task again: it was done (or cancelled) all
 * along, so it keeps its old completion time, and the completion the
 * update recorded is logged as a status change instead, which the day's
 * count and badges leave out.
 */
function recloseAsBefore(
  tx: Tx,
  id: ID,
  completedAt: string | null,
  mark: number,
): void {
  if (completedAt)
    tx.db.run("UPDATE tasks SET completed_at = ? WHERE id = ?", [
      completedAt,
      id,
    ]);
  tx.db.run(
    "UPDATE history SET kind = 'status_changed', summary = ? WHERE seq > ? AND entity = 'task' AND entity_id = ? AND kind = 'task_completed'",
    ["Done again: the reopen was undone", mark, id],
  );
  tx.notCompleted(id);
}

/** The task and its subtasks (live or trashed). */
function family(db: SqliteDriver, id: ID): ID[] {
  return [
    id,
    ...db
      .all<{ id: string }>("SELECT id FROM tasks WHERE parent_id = ?", [id])
      .map((r) => String(r.id)),
  ];
}

function dropNextOccurrences(
  tx: Tx,
  plan: ChangeUndo,
  events: HistoryEvent[],
  to: number,
): void {
  const made = new Set(
    events.filter((e) => e.kind === "task_created").map((e) => e.entityId),
  );
  for (const id of plan.completed) {
    const task = reads.getTask(tx.db, id);
    if (!task || task.status === "done") continue;
    const row = tx.db.get<{ next_occurrence_id: SqlValue }>(
      "SELECT next_occurrence_id FROM tasks WHERE id = ?",
      [id],
    );
    const nextId = row?.next_occurrence_id
      ? String(row.next_occurrence_id)
      : null;
    // Only the occurrence this completion made (an earlier one stays).
    if (!nextId || !made.has(nextId)) continue;
    const next = reads.getTask(tx.db, nextId);
    if (!next) continue; // in the trash or gone: touched
    const ids = family(tx.db, nextId);
    const marks = ids.map(() => "?").join(", ");
    const touched = tx.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM history WHERE seq > ? AND (entity_id IN (${marks}) OR task_id IN (${marks}))`,
      [to, ...ids, ...ids],
    );
    if (Number(touched?.n ?? 0) > 0) continue;
    // A blocker link another task added is logged on that task only.
    const linked = tx.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM task_blockers WHERE task_id IN (${marks}) OR blocked_by_id IN (${marks})`,
      [...ids, ...ids],
    );
    if (Number(linked?.n ?? 0) > 0) continue;
    removeOccurrence(tx, task, next);
  }
}

function removeOccurrence(tx: Tx, task: Task, next: Task): void {
  const going = [next, ...reads.subtasksOf(tx.db, next.id)];
  for (const t of going) {
    tx.record({
      kind: "task_deleted",
      entity: "task",
      entityId: t.id,
      taskId: t.id,
      projectId: t.projectId,
      summary:
        t === next
          ? `Removed ${quote(t.title)} due ${t.dueDate}: the next occurrence of a completion that was undone`
          : `Removed ${quote(t.title)} with the next occurrence of ${quote(task.title)}`,
      before: t,
    });
  }
  tx.db.run("DELETE FROM tasks WHERE id = ?", [next.id]);
  tx.db.run("UPDATE tasks SET next_occurrence_id = NULL WHERE id = ?", [
    task.id,
  ]);
  tx.touch("tasks", {
    taskIds: [...going.map((t) => t.id), task.id],
    projectIds: [next.projectId],
  });
}
