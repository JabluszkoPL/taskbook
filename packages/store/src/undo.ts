/**
 * Undo a whole change the page made (SPEC "Undo"). A write the page may
 * want to take back runs through {@link Store.undoable}: the history events
 * it wrote become a token (`<first seq>.<last seq>.<last event id>`), which
 * the host hands back in the `Taskbook-Undo` header. Undoing the token
 * reverts those events as one new change (with its own history):
 *
 *  - Field changes go back to their old values (core `changeUndo`), but
 *    only where the field still holds what the change left: a later change
 *    to that field refuses the undo, and a field already back (a subtask
 *    that followed its parent) is left alone.
 *  - Tasks the change moved to the trash come back (a subtask with its
 *    parent), unless trashed again since or deleted for good.
 *  - A repeating task whose completion is undone also loses the next
 *    occurrence that completion made, when nothing has touched that
 *    occurrence (or its subtasks) since: no history event after the change,
 *    not in the trash. A touched occurrence stays.
 */
import {
  changeUndo,
  type ChangeUndo,
  type HistoryEvent,
  type ID,
  type Task,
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

function tokenEvents(
  db: SqliteDriver,
  token: unknown,
): { events: HistoryEvent[]; to: number } {
  const m =
    typeof token === "string" ? /^(\d+)\.(\d+)\.(.+)$/.exec(token) : null;
  if (!m) throw badRequest("Not an undo token.");
  const from = Number(m[1]);
  const to = Number(m[2]);
  const events = eventsBetween(db, from - 1, to);
  // History was pruned, or replaced by a backup restore, since.
  if (!events.length || events[events.length - 1]!.id !== m[3])
    throw conflict(TOO_OLD);
  return { events, to };
}

const norm = (k: string, v: unknown) =>
  JSON.stringify(k === "draft" ? (v ?? "") : (v ?? null));

/** Undo the changes behind `tokens`, newest first, as one change. */
export function undoChanges(tx: Tx, tokens: readonly unknown[]): void {
  if (!Array.isArray(tokens) || tokens.length === 0)
    throw badRequest("tokens must be a list of undo tokens.");
  for (const token of [...tokens].reverse()) {
    const { events, to } = tokenEvents(tx.db, token);
    const plan = changeUndo(events);
    if (!plan) throw badRequest("This change cannot be undone.");
    restore(tx, plan);
    revertFields(tx, plan);
    dropNextOccurrences(tx, plan, events, to);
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

function revertFields(tx: Tx, plan: ChangeUndo): void {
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
      const at = norm(k, now[k]);
      if (at === norm(k, p.expect[k])) patch[k] = before;
      else if (at !== norm(k, before))
        throw conflict(
          "It has changed since; undo the newer change first, or change it by hand.",
        );
    }
    if (Object.keys(patch).length === 0) continue;
    const body = patch as never;
    if (p.entity === "task") updateTask(tx, p.id, body);
    else if (p.entity === "project") updateProject(tx, p.id, body);
    else if (p.entity === "stage") updateStage(tx, p.id, body);
    else updatePerson(tx, p.id, body);
  }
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
