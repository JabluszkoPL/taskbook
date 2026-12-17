/**
 * "Blocked by" links between tasks (core's BlockerLink). Each change is
 * recorded on the blocked task, in the caller's transaction:
 *  - `blocker_added` / `blocker_removed` when a link is made or taken away
 *    (also when the blocker is deleted, which drops its links);
 *  - `task_unblocked` when a blocker closing (done or cancelled) leaves an
 *    open task with no open blocker. It carries the actor of that change -
 *    the person or the MCP who closed the blocker - since their change is
 *    what unblocked it.
 * A link to itself or one that would close a loop is refused; adding a link
 * that exists changes nothing. A repeating task's next occurrence starts
 * without links (see tasks.ts).
 */
import { blockerProblem, isClosed, type ID, type Task } from "@taskbook/core";
import { badRequest, notFound, type Tx } from "./context";
import {
  blockerEdges,
  blockersOf,
  blockingOf,
  getTaskAny,
  hasBlocker,
  requireTask,
  taskTitleAny,
} from "./reads";

const quote = (s: string) => `"${s}"`;

/** The blocker named in a history event's before / after. */
function blockerValue(blocker: Pick<Task, "id" | "title">) {
  return { blockerId: blocker.id, blockerTitle: blocker.title };
}

function touchTasks(tx: Tx, tasks: Task[]): void {
  tx.touch("tasks", {
    taskIds: tasks.map((t) => t.id),
    projectIds: tasks.map((t) => t.projectId),
  });
}

/**
 * Mark `taskId` blocked by `blockedById`. Returns false when the link was
 * there already (nothing written).
 */
export function addBlocker(tx: Tx, taskId: ID, blockedById: unknown): boolean {
  if (typeof blockedById !== "string" || !blockedById)
    throw badRequest("blockedById must be a task id.");
  const task = requireTask(tx.db, taskId);
  const blocker = requireTask(tx.db, blockedById);
  const problem = blockerProblem(
    blockerEdges(tx.db),
    task.id,
    blocker.id,
    // A link to a task in the trash still counts (a restore brings it
    // back), so a loop through one names it as such.
    (id) => taskTitleAny(tx.db, id),
  );
  if (problem) throw badRequest(problem);
  if (hasBlocker(tx.db, task.id, blocker.id)) return false;
  tx.db.run(
    "INSERT INTO task_blockers (task_id, blocked_by_id, created_at) VALUES (?, ?, ?)",
    [task.id, blocker.id, tx.nowIso],
  );
  tx.record({
    kind: "blocker_added",
    entity: "task",
    entityId: task.id,
    taskId: task.id,
    projectId: task.projectId,
    summary: `Blocked by ${quote(blocker.title)}`,
    after: blockerValue(blocker),
  });
  touchTasks(tx, [task, blocker]);
  return true;
}

/**
 * Take the link away. Refused when there is none. The blocker may be in the
 * trash: its links are hidden but still close loops, so they can be removed.
 */
export function removeBlocker(tx: Tx, taskId: ID, blockedById: ID): void {
  const task = requireTask(tx.db, taskId);
  const blocker = getTaskAny(tx.db, blockedById)?.task ?? null;
  if (!blocker || !hasBlocker(tx.db, task.id, blocker.id))
    throw notFound(`blocker of ${quote(task.title)}`, blockedById);
  tx.db.run(
    "DELETE FROM task_blockers WHERE task_id = ? AND blocked_by_id = ?",
    [task.id, blocker.id],
  );
  tx.record({
    kind: "blocker_removed",
    entity: "task",
    entityId: task.id,
    taskId: task.id,
    projectId: task.projectId,
    summary: `No longer blocked by ${quote(blocker.title)}`,
    before: blockerValue(blocker),
  });
  touchTasks(tx, [task, blocker]);
}

/**
 * `closed` was just marked done or cancelled: record `task_unblocked` on
 * every open task it was the last open blocker of. Returns those tasks.
 */
export function recordUnblocked(tx: Tx, closed: Task): Task[] {
  const out: Task[] = [];
  for (const ref of blockingOf(tx.db, closed.id)) {
    if (isClosed(ref.status)) continue;
    if (blockersOf(tx.db, ref.id).some((b) => !isClosed(b.status))) continue;
    const task = requireTask(tx.db, ref.id);
    tx.record({
      kind: "task_unblocked",
      entity: "task",
      entityId: task.id,
      taskId: task.id,
      projectId: task.projectId,
      summary: `Unblocked: ${quote(closed.title)} is ${closed.status === "done" ? "done" : "cancelled"}`,
      after: blockerValue(closed),
    });
    out.push(task);
  }
  if (out.length) touchTasks(tx, out);
  return out;
}

/**
 * The tasks in `deleted` are about to go, and their links with them: record
 * `blocker_removed` on each task (not itself deleted) one of them blocked.
 */
export function recordBlockersDeleted(tx: Tx, deleted: Task[]): void {
  const gone = new Set(deleted.map((t) => t.id));
  const touched: Task[] = [];
  for (const blocker of deleted) {
    for (const ref of blockingOf(tx.db, blocker.id)) {
      if (gone.has(ref.id)) continue;
      const task = requireTask(tx.db, ref.id);
      tx.record({
        kind: "blocker_removed",
        entity: "task",
        entityId: task.id,
        taskId: task.id,
        projectId: task.projectId,
        summary: `No longer blocked by ${quote(blocker.title)}: it was deleted`,
        before: blockerValue(blocker),
      });
      touched.push(task);
    }
  }
  if (touched.length) touchTasks(tx, touched);
}
