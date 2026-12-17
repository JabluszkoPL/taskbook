/**
 * The trash (SPEC "Trash"). Deleting a task moves it to the trash with its
 * subtasks: `deleted_at` is set and every other read leaves it out (reads.ts
 * `LIVE`). Its links stay, so a restore brings back its people, attachments,
 * comments and blocker links; while it is in the trash it blocks nothing.
 *
 * Rules kept here:
 *  - A trash entry is a trashed task whose parent is live (or that has
 *    none). Subtasks trashed with their parent (same `deleted_at`) come back
 *    with it; a subtask of a trashed parent is not restored on its own.
 *  - A restored subtask joins its parent's project and stage, wherever the
 *    parent is now.
 *  - Delete forever takes the task and its subtasks for good (history
 *    `task_deleted`; blocker links go, logged on the tasks they blocked).
 *    The host does it to everything trashed more than {@link TRASH_DAYS}
 *    days ago (actor `system`).
 */
import type { TrashItem } from "@taskbook/contracts";
import {
  TRASH_DAYS,
  trashCutoff,
  trashDaysLeft,
  type ID,
  type Task,
} from "@taskbook/core";
import { recordBlockersDeleted } from "./blockers";
import { badRequest, notFound, type Tx } from "./context";
import type { SqliteDriver, SqlValue } from "./driver";
import { blockingOf, getTask, requireTask, subtasksOf } from "./reads";
import { taskFromRow } from "./rows";

type Row = Record<string, SqlValue>;

const quote = (s: string) => `"${s}"`;

interface Trashed {
  task: Task;
  deletedAt: string;
}

/** A task in the trash, or null when it is live or unknown. */
export function getTrashed(db: SqliteDriver, id: ID): Trashed | null {
  const r = db.get<Row>(
    "SELECT * FROM tasks WHERE id = ? AND deleted_at IS NOT NULL",
    [id],
  );
  return r ? { task: taskFromRow(r), deletedAt: String(r.deleted_at) } : null;
}

function requireTrashed(db: SqliteDriver, id: ID): Trashed {
  const t = getTrashed(db, id);
  if (t) return t;
  const live = getTask(db, id);
  if (live) throw badRequest(`${quote(live.title)} is not in the trash.`);
  throw notFound("task in the trash", id);
}

/** The subtasks of `parentId` that went to the trash with it. */
function trashedWith(
  db: SqliteDriver,
  parentId: ID,
  deletedAt: string,
): Task[] {
  return db
    .all<Row>(
      "SELECT * FROM tasks WHERE parent_id = ? AND deleted_at = ? ORDER BY sort_order, created_at",
      [parentId, deletedAt],
    )
    .map(taskFromRow);
}

/** Ids of the tasks the given ones block (live), to refresh their rows. */
function blockedBy(db: SqliteDriver, tasks: Task[]): Task[] {
  const ids = new Set(tasks.map((t) => t.id));
  const out = new Map<ID, Task>();
  for (const t of tasks)
    for (const ref of blockingOf(db, t.id)) {
      if (ids.has(ref.id) || out.has(ref.id)) continue;
      const task = getTask(db, ref.id);
      if (task) out.set(task.id, task);
    }
  return [...out.values()];
}

function touchAll(tx: Tx, tasks: Task[]): void {
  tx.touch("tasks", {
    taskIds: tasks.map((t) => t.id),
    projectIds: tasks.map((t) => t.projectId),
  });
  tx.touch("projects", { projectIds: tasks.map((t) => t.projectId) });
  tx.touch("people");
}

/** The trash, newest first (see the file comment for what is an entry). */
export function trashList(db: SqliteDriver, now: Date): TrashItem[] {
  const counts = new Map<string, number>();
  for (const r of db.all<Row>(
    `SELECT parent_id, deleted_at, COUNT(*) AS n FROM tasks
      WHERE parent_id IS NOT NULL AND deleted_at IS NOT NULL
      GROUP BY parent_id, deleted_at`,
  )) {
    counts.set(`${String(r.parent_id)} ${String(r.deleted_at)}`, Number(r.n));
  }
  return db
    .all<Row>(
      `SELECT t.*, p.title AS parent_title FROM tasks t
         LEFT JOIN tasks p ON p.id = t.parent_id
       WHERE t.deleted_at IS NOT NULL
         AND (t.parent_id IS NULL OR p.deleted_at IS NULL)
       ORDER BY t.deleted_at DESC, t.sort_order, t.created_at`,
    )
    .map((r) => {
      const deletedAt = String(r.deleted_at);
      const task = taskFromRow(r);
      return {
        task,
        deletedAt,
        daysLeft: trashDaysLeft(deletedAt, now),
        subtaskCount: counts.get(`${task.id} ${deletedAt}`) ?? 0,
        parentTitle: r.parent_title === null ? null : String(r.parent_title),
      };
    });
}

/**
 * Move a task to the trash with its live subtasks. A repeating task's next
 * occurrence is not created (that only follows a completion). Returns the
 * tasks trashed, the task first.
 */
export function trashTask(tx: Tx, id: ID): Task[] {
  const task = requireTask(tx.db, id);
  const going = [task, ...subtasksOf(tx.db, id)];
  // Computed before: once trashed they no longer show as blocking anything.
  const freed = blockedBy(tx.db, going);
  for (const t of going) {
    tx.db.run("UPDATE tasks SET deleted_at = ? WHERE id = ?", [
      tx.nowIso,
      t.id,
    ]);
    tx.record({
      kind: "task_trashed",
      entity: "task",
      entityId: t.id,
      taskId: t.id,
      projectId: t.projectId,
      summary:
        t === task
          ? `Moved ${quote(t.title)} to the trash`
          : `Moved ${quote(t.title)} to the trash with ${quote(task.title)}`,
      before: { title: t.title },
      after: { deletedAt: tx.nowIso },
    });
  }
  touchAll(tx, [...going, ...freed]);
  return going;
}

/**
 * Bring a task back from the trash with the subtasks that went with it.
 * A subtask whose parent is in the trash too is refused (restore the
 * parent). Returns the restored task.
 */
export function restoreTask(tx: Tx, id: ID): Task {
  const { task, deletedAt } = requireTrashed(tx.db, id);
  let parent: Task | null = null;
  if (task.parentId) {
    parent = getTask(tx.db, task.parentId);
    if (!parent) {
      const p = getTrashed(tx.db, task.parentId);
      throw badRequest(
        `${quote(task.title)} is a subtask of ${quote(p?.task.title ?? task.parentId)}, which is in the trash too: restore that instead.`,
      );
    }
  }
  const coming = [task, ...trashedWith(tx.db, task.id, deletedAt)];
  for (const t of coming) {
    // A subtask lives in its parent's project and stage, which may have
    // moved while it was in the trash.
    const projectId = parent ? parent.projectId : t.projectId;
    const stageId = parent ? parent.stageId : t.stageId;
    tx.db.run(
      "UPDATE tasks SET deleted_at = NULL, project_id = ?, stage_id = ? WHERE id = ?",
      [projectId, stageId, t.id],
    );
    tx.record({
      kind: "task_restored",
      entity: "task",
      entityId: t.id,
      taskId: t.id,
      projectId,
      summary:
        t === task
          ? `Restored ${quote(t.title)} from the trash`
          : `Restored ${quote(t.title)} from the trash with ${quote(task.title)}`,
      before: { deletedAt },
      after: { title: t.title },
    });
  }
  const back = coming.map((t) => requireTask(tx.db, t.id));
  touchAll(tx, [...back, ...blockedBy(tx.db, back), task]);
  return back[0];
}

/**
 * Delete a task in the trash for good, with all its subtasks. Returns how
 * many tasks went.
 */
export function deleteForever(tx: Tx, id: ID): number {
  const { task } = requireTrashed(tx.db, id);
  const going = [
    task,
    ...tx.db
      .all<Row>("SELECT * FROM tasks WHERE parent_id = ?", [id])
      .map(taskFromRow),
  ];
  // Their blocker links go with them (ON DELETE CASCADE); say so on the
  // live tasks they blocked.
  recordBlockersDeleted(tx, going);
  const why =
    tx.actor === "system" ? ` after ${TRASH_DAYS} days in the trash` : "";
  for (const t of going) {
    tx.record({
      kind: "task_deleted",
      entity: "task",
      entityId: t.id,
      taskId: t.id,
      projectId: t.projectId,
      summary: `Deleted ${quote(t.title)} forever${why}`,
      before: t,
    });
  }
  tx.db.run("DELETE FROM tasks WHERE id = ?", [id]);
  tx.touch("tasks", {
    taskIds: going.map((t) => t.id),
    projectIds: [task.projectId],
  });
  return going.length;
}

/**
 * Delete for good every task in the trash, or with `before` only those
 * trashed before that instant. Returns how many tasks went.
 */
function purge(tx: Tx, before: string | null): number {
  const rows = tx.db.all<Row>(
    `SELECT id FROM tasks WHERE deleted_at IS NOT NULL AND (? IS NULL OR deleted_at < ?)
      ORDER BY parent_id IS NOT NULL, deleted_at`,
    [before, before],
  );
  let n = 0;
  for (const { id } of rows) {
    // A subtask may have gone with its parent already.
    if (!getTrashed(tx.db, String(id))) continue;
    n += deleteForever(tx, String(id));
  }
  return n;
}

/** Empty the trash. Returns how many tasks were deleted for good. */
export function emptyTrash(tx: Tx): number {
  return purge(tx, null);
}

/** Delete for good what was trashed more than {@link TRASH_DAYS} days ago. */
export function purgeTrash(tx: Tx): number {
  return purge(tx, trashCutoff(tx.now));
}
