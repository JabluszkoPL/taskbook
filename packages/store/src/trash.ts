/**
 * The trash (SPEC "Trash"). Deleting a task moves it to the trash with its
 * subtasks: `deleted_at` is set and every other read leaves it out (reads.ts
 * `LIVE`). Its links stay, so a restore brings back its people, attachments,
 * comments and blocker links; while it is in the trash it blocks nothing.
 *
 * Rules kept here:
 *  - A trash entry is a trashed task whose parent is live (or that has
 *    none). Its subtasks in the trash (trashed with it or before it) are
 *    folded into it and come back with it; a subtask of a trashed parent is
 *    not restored on its own.
 *  - A restored subtask joins its parent's project and stage, wherever the
 *    parent is now. When that parent has meanwhile become a subtask itself,
 *    the subtask comes back as a task of its own there (subtasks are one
 *    level deep).
 *  - Delete forever takes the task and everything under it for good
 *    (history `task_deleted` for each; blocker links go, logged on the
 *    tasks they blocked). The host does it to every entry trashed more than
 *    {@link TRASH_DAYS} days ago (actor `system`).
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
import {
  blockingOf,
  getTask,
  getTaskAny,
  requireTask,
  subtasksOf,
} from "./reads";
import { taskFromRow } from "./rows";

type Row = Record<string, SqlValue>;

const quote = (s: string) => `"${s}"`;

interface Trashed {
  task: Task;
  deletedAt: string;
}

/** A task in the trash, or null when it is live or unknown. */
export function getTrashed(db: SqliteDriver, id: ID): Trashed | null {
  const t = getTaskAny(db, id);
  return t?.deletedAt ? { task: t.task, deletedAt: t.deletedAt } : null;
}

function requireTrashed(db: SqliteDriver, id: ID): Trashed {
  const t = getTrashed(db, id);
  if (t) return t;
  const live = getTask(db, id);
  if (live) throw badRequest(`${quote(live.title)} is not in the trash.`);
  throw notFound("task in the trash", id);
}

/** The subtasks of `parentId` in the trash (folded into its entry). */
function trashedSubtasks(db: SqliteDriver, parentId: ID): Task[] {
  return db
    .all<Row>(
      "SELECT * FROM tasks WHERE parent_id = ? AND deleted_at IS NOT NULL ORDER BY sort_order, created_at",
      [parentId],
    )
    .map(taskFromRow);
}

/** Trash entries (see the file comment) as SQL over `tasks t`. */
const ENTRY = `t.deleted_at IS NOT NULL
  AND (t.parent_id IS NULL
       OR EXISTS (SELECT 1 FROM tasks p WHERE p.id = t.parent_id AND p.deleted_at IS NULL))`;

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
    `SELECT parent_id, COUNT(*) AS n FROM tasks
      WHERE parent_id IS NOT NULL AND deleted_at IS NOT NULL
      GROUP BY parent_id`,
  )) {
    counts.set(String(r.parent_id), Number(r.n));
  }
  return db
    .all<Row>(
      `SELECT t.*, p.title AS parent_title, p.parent_id AS grandparent_id FROM tasks t
         LEFT JOIN tasks p ON p.id = t.parent_id
       WHERE ${ENTRY}
       ORDER BY t.deleted_at DESC, t.sort_order, t.created_at`,
    )
    .map((r) => {
      const deletedAt = String(r.deleted_at);
      const task = taskFromRow(r);
      return {
        task,
        deletedAt,
        daysLeft: trashDaysLeft(deletedAt, now),
        // Restored under a parent, its own subtasks stay behind.
        subtaskCount:
          task.parentId && r.grandparent_id === null
            ? 0
            : (counts.get(task.id) ?? 0),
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
 * Bring a task back from the trash with its subtasks in the trash. A subtask
 * whose parent is in the trash too is refused (restore the parent). Returns
 * the restored task.
 */
export function restoreTask(tx: Tx, id: ID): Task {
  const { task, deletedAt } = requireTrashed(tx.db, id);
  let parent: Task | null = null;
  // The parent became a subtask itself while this one was in the trash: it
  // comes back as a task of its own beside it (one level deep).
  let detached = false;
  if (task.parentId) {
    parent = getTask(tx.db, task.parentId);
    if (!parent) {
      const p = getTrashed(tx.db, task.parentId);
      throw badRequest(
        `${quote(task.title)} is a subtask of ${quote(p?.task.title ?? task.parentId)}, which is in the trash too: restore that instead.`,
      );
    }
    detached = parent.parentId !== null;
  }
  // Subtasks come along only when it comes back as a top-level task; under
  // a parent they would be two levels deep, so they stay in the trash,
  // entries of their own (restoring one detaches it).
  const underParent = parent !== null && !detached;
  const coming = [
    task,
    ...(underParent ? [] : trashedSubtasks(tx.db, task.id)),
  ];
  for (const t of coming) {
    const top = t === task;
    // A subtask lives in its parent's project and stage, which may have
    // moved while it was in the trash.
    const projectId = top && parent ? parent.projectId : t.projectId;
    const stageId = top && parent ? parent.stageId : t.stageId;
    const parentId = top && detached ? null : t.parentId;
    tx.db.run(
      "UPDATE tasks SET deleted_at = NULL, project_id = ?, stage_id = ?, parent_id = ? WHERE id = ?",
      [projectId, stageId, parentId, t.id],
    );
    tx.record({
      kind: "task_restored",
      entity: "task",
      entityId: t.id,
      taskId: t.id,
      projectId,
      summary: !top
        ? `Restored ${quote(t.title)} from the trash with ${quote(task.title)}`
        : detached
          ? `Restored ${quote(t.title)} from the trash as a task of its own: ${quote(parent!.title)} is a subtask now`
          : `Restored ${quote(t.title)} from the trash`,
      before: { deletedAt },
      after: { title: t.title, ...(detached && top ? { parentId: null } : {}) },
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
  // Everything under it goes (ON DELETE CASCADE), each with its event: its
  // subtasks, and theirs should one have become a parent meanwhile.
  const going = [
    task,
    ...tx.db
      .all<Row>(
        `SELECT * FROM tasks WHERE parent_id = ?
           OR parent_id IN (SELECT id FROM tasks WHERE parent_id = ?)
         ORDER BY parent_id = ? DESC, sort_order`,
        [id, id, id],
      )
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
 * Delete for good every trash entry (what is folded into it goes too), or
 * with `before` only the entries trashed before that instant. Returns how
 * many tasks went.
 */
function purge(tx: Tx, before: string | null): number {
  const rows = tx.db.all<Row>(
    `SELECT t.id FROM tasks t WHERE ${ENTRY} AND (? IS NULL OR t.deleted_at < ?)
      ORDER BY t.deleted_at`,
    [before, before],
  );
  let n = 0;
  for (const { id } of rows) n += deleteForever(tx, String(id));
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
