/**
 * "Jira says done - complete the task?"
 *
 * When a Jira link's status changes to a done-like one (core
 * `isJiraDone`: Done, Closed, Resolved...) from anywhere but the user's own
 * hand (Taskbook's Jira refresh, an AI assistant over MCP), and that leaves
 * every Jira link on an open task done-like, Taskbook suggests completing
 * the task:
 *
 *  - each Jira link on it remembers the status the suggestion was made for
 *    (`done_suggested_for`), so rows, cards and the panel show
 *    "Jira done - Complete" (core `jiraDoneSuggested`);
 *  - a `jira_done` notification is stored (unless Settings > Notifications
 *    turned it off); the scheduler delivers it.
 *
 * Any later status change on a link clears what it remembered (tasks.ts),
 * so each transition suggests once: the 30-minute refresh, which finds the
 * same status, never repeats it. A move between done-like statuses while
 * the suggestion shows (Resolved -> Closed) keeps it, with no second
 * notification. The first status read for a new link ("" -> Done) is not a
 * transition. Dismiss clears it on every link; closing the task does too.
 */
import {
  isClosed,
  isJiraDone,
  jiraAllDone,
  jiraDoneSuggested,
  type Attachment,
  type ID,
} from "@taskbook/core";
import { badRequest, type Tx } from "./context";
import type { SqlValue } from "./driver";
import { insertNotification } from "./notifications";
import { getProject, getTask, requireTask } from "./reads";
import { attachmentFromRow } from "./rows";
import { readSettings } from "./settings";

export interface StatusChange {
  before: Attachment;
  after: Attachment;
}

/** The Jira links on a task, in their order. */
export function taskJiraLinks(tx: Tx, taskId: ID): Attachment[] {
  return tx.db
    .all<Record<string, SqlValue>>(
      "SELECT * FROM attachments WHERE task_id = ? AND kind = 'jira' ORDER BY sort_order, created_at",
      [taskId],
    )
    .map(attachmentFromRow);
}

/**
 * After Jira statuses changed (in this transaction): suggest completing each
 * open task whose Jira links are now all done-like. Changes by the user's
 * own hand (actor `user`) suggest nothing.
 */
export function suggestJiraDone(
  tx: Tx,
  changes: readonly StatusChange[],
): void {
  if (tx.actor === "user") return;
  // The first link on each task that turned done names it in the notification.
  const turned = new Map<ID, Attachment>();
  for (const { before, after } of changes) {
    if (!after.taskId || before.status === after.status) continue;
    // The first status read for a new link is not a transition: linking an
    // already-done ticket to a new task ("Verify ABC-1 on prod") suggests
    // nothing.
    if (before.status === "") continue;
    if (!isJiraDone(after.status) || turned.has(after.taskId)) continue;
    turned.set(after.taskId, after);
  }
  if (turned.size === 0) return;
  const notify = readSettings(tx.db).notifications.jiraDone;
  for (const [taskId, link] of turned) {
    const task = getTask(tx.db, taskId);
    if (!task || isClosed(task.status)) continue;
    const links = taskJiraLinks(tx, taskId);
    // Every link done, and not suggested for these very statuses already.
    if (!jiraAllDone(links) || jiraDoneSuggested(task, links)) continue;
    tx.db.run(
      "UPDATE attachments SET done_suggested_for = status WHERE task_id = ? AND kind = 'jira'",
      [taskId],
    );
    tx.touch("tasks", { taskIds: [taskId], projectIds: [task.projectId] });
    if (!notify) continue;
    const project = getProject(tx.db, task.projectId);
    const body = [
      ...(project && !project.isInbox ? [project.name] : []),
      ...(links.length > 1
        ? [`${links.map((a) => a.key).join(", ")} are all done`]
        : []),
    ].join(" · ");
    const row = insertNotification(
      tx.db,
      {
        kind: "jira_done",
        taskId,
        title: `${link.key} is ${link.status} - complete ${task.title}?`,
        body,
        fireAt: tx.nowIso,
      },
      tx.newId(),
      tx.nowIso,
    );
    if (row) tx.touch("notifications");
  }
}

/**
 * Hide a task's "Jira done - Complete" suggestion until a Jira status on it
 * changes again. Refused when it shows no suggestion.
 */
export function dismissJiraDone(tx: Tx, taskId: ID): void {
  const task = requireTask(tx.db, taskId);
  const links = taskJiraLinks(tx, taskId);
  if (!jiraDoneSuggested(task, links))
    throw badRequest(
      `"${task.title}" has no suggestion to complete it (its Jira is not all done, or it was dismissed).`,
    );
  clearJiraDone(tx, taskId);
  tx.record({
    kind: "attachment_changed",
    entity: "task",
    entityId: taskId,
    taskId,
    projectId: task.projectId,
    summary: `Dismissed "Jira done - complete?" (${links.map((a) => `${a.key} ${a.status}`).join(", ")})`,
  });
  tx.touch("tasks", { taskIds: [taskId], projectIds: [task.projectId] });
}

/** Forget any suggestion on a task's Jira links (dismissed, or task closed). */
export function clearJiraDone(tx: Tx, taskId: ID): void {
  tx.db.run(
    "UPDATE attachments SET done_suggested_for = '' WHERE task_id = ? AND done_suggested_for <> ''",
    [taskId],
  );
}
