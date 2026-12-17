/**
 * Checklists: reusable lists of subtasks. CRUD, apply one to a task (its
 * items become subtasks, titles the task already has are skipped), and save
 * a task's subtasks as one. Item rules come from core's checklists.ts.
 */
import type {
  ApplyChecklistResponse,
  CreateChecklistRequest,
  SaveChecklistRequest,
  UpdateChecklistRequest,
} from "@taskbook/contracts";
import {
  CHECKLIST_LIMITS,
  RELEASE_CHECKLIST,
  cleanChecklistText,
  parseChecklistItems,
  planChecklist,
  type Checklist,
  type ChecklistItem,
  type ID,
} from "@taskbook/core";
import { badRequest, notFound, type Tx } from "./context";
import type { SqliteDriver, SqlValue } from "./driver";
import { requireTask, subtasksOf } from "./reads";
import { CHECKLIST_INSERT, checklistFromRow, checklistParams } from "./rows";
import { createTask } from "./tasks";

type Row = Record<string, SqlValue>;

/* --------------------------------- reads --------------------------------- */

export function getChecklist(db: SqliteDriver, id: ID): Checklist | null {
  const r = db.get<Row>("SELECT * FROM checklists WHERE id = ?", [id]);
  return r ? checklistFromRow(r) : null;
}

export function requireChecklist(db: SqliteDriver, id: ID): Checklist {
  const c = getChecklist(db, id);
  if (!c) throw notFound("checklist", id);
  return c;
}

/** Every checklist, by name. */
export function allChecklists(db: SqliteDriver): Checklist[] {
  return db
    .all<Row>("SELECT * FROM checklists ORDER BY name COLLATE NOCASE, id")
    .map(checklistFromRow);
}

/* -------------------------------- writes --------------------------------- */

function cleanName(value: unknown): string {
  if (typeof value !== "string") throw badRequest("A checklist needs a name.");
  const name = cleanChecklistText(value);
  if (!name) throw badRequest("A checklist needs a name.");
  return name.slice(0, CHECKLIST_LIMITS.name);
}

function cleanItems(value: unknown): ChecklistItem[] {
  const res = parseChecklistItems(value);
  if ("error" in res) throw badRequest(res.error);
  return res.items;
}

function insertChecklist(tx: Tx, c: Checklist): void {
  tx.db.run(CHECKLIST_INSERT, checklistParams(c));
}

/** The example checklist, seeded once into a new database. */
export function seedExampleChecklist(tx: Tx): Checklist {
  const c: Checklist = {
    ...structuredClone(RELEASE_CHECKLIST),
    id: tx.newId(),
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  insertChecklist(tx, c);
  tx.touch("checklists");
  return c;
}

function created(
  tx: Tx,
  c: Checklist,
  summary: string,
  from?: { taskId: ID; projectId: ID },
): void {
  insertChecklist(tx, c);
  tx.record({
    kind: "checklist_saved",
    entity: "checklist",
    entityId: c.id,
    taskId: from?.taskId ?? null,
    projectId: from?.projectId ?? null,
    summary,
    after: { name: c.name, items: c.items.length },
  });
  tx.touch("checklists");
}

export function createChecklist(
  tx: Tx,
  req: CreateChecklistRequest,
): Checklist {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const c: Checklist = {
    id: tx.newId(),
    name: cleanName(req.name),
    items: req.items === undefined ? [] : cleanItems(req.items),
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  created(tx, c, `Checklist "${c.name}" created`);
  return c;
}

export function updateChecklist(
  tx: Tx,
  id: ID,
  patch: UpdateChecklistRequest,
): Checklist {
  if (typeof patch !== "object" || patch === null)
    throw badRequest("Body must be an object.");
  const before = requireChecklist(tx.db, id);
  const after: Checklist = { ...before };
  if (patch.name !== undefined) after.name = cleanName(patch.name);
  if (patch.items !== undefined) after.items = cleanItems(patch.items);
  after.updatedAt = tx.nowIso;
  tx.db.run(
    "UPDATE checklists SET name = ?, items_json = ?, updated_at = ? WHERE id = ?",
    [after.name, JSON.stringify(after.items), after.updatedAt, id],
  );
  tx.record({
    kind: "checklist_changed",
    entity: "checklist",
    entityId: id,
    summary:
      before.name !== after.name
        ? `Checklist "${before.name}" renamed to "${after.name}"`
        : `Checklist "${after.name}" changed`,
    before: { name: before.name, items: before.items },
    after: { name: after.name, items: after.items },
  });
  tx.touch("checklists");
  return after;
}

export function deleteChecklist(tx: Tx, id: ID): void {
  const c = requireChecklist(tx.db, id);
  tx.db.run("DELETE FROM checklists WHERE id = ?", [id]);
  tx.record({
    kind: "checklist_deleted",
    entity: "checklist",
    entityId: id,
    summary: `Checklist "${c.name}" deleted`,
    before: c,
  });
  tx.touch("checklists");
}

/**
 * Add the checklist's items as subtasks of the task, due with it. Items
 * whose title the task already has as a subtask (any status) are skipped.
 */
export function applyChecklist(
  tx: Tx,
  checklistId: ID,
  taskId: unknown,
): ApplyChecklistResponse {
  if (typeof taskId !== "string" || !taskId)
    throw badRequest("taskId is required.");
  const checklist = requireChecklist(tx.db, checklistId);
  const task = requireTask(tx.db, taskId);
  if (task.parentId)
    throw badRequest(
      "Subtasks are one level deep: apply the checklist to the parent task.",
    );
  const { add, skipped } = planChecklist(
    checklist.items,
    subtasksOf(tx.db, task.id).map((s) => s.title),
  );
  const taskIds: ID[] = [];
  for (const item of add) {
    taskIds.push(
      createTask(
        tx,
        {
          title: item.title,
          notes: item.notes ?? "",
          parentId: task.id,
          dueDate: task.dueDate,
        },
        { summary: `Created from checklist "${checklist.name}"` },
      ).id,
    );
  }
  tx.record({
    kind: "checklist_applied",
    entity: "task",
    entityId: task.id,
    taskId: task.id,
    projectId: task.projectId,
    summary:
      `Checklist "${checklist.name}" applied: ${taskIds.length} subtask${taskIds.length === 1 ? "" : "s"} added` +
      (skipped.length ? `, ${skipped.length} already there` : ""),
    after: { checklistId, added: taskIds.length, skipped },
  });
  tx.touch("tasks", { taskIds: [task.id, ...taskIds] });
  return { taskId: task.id, taskIds, skipped };
}

/** Save a task's subtasks (not cancelled ones) as a new checklist. */
export function saveChecklistFromTask(
  tx: Tx,
  taskId: ID,
  req: SaveChecklistRequest,
): Checklist {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const task = requireTask(tx.db, taskId);
  if (req.includeDone !== undefined && typeof req.includeDone !== "boolean")
    throw badRequest("includeDone must be true or false.");
  const includeDone = req.includeDone ?? true;
  const items = cleanItems(
    subtasksOf(tx.db, task.id)
      .filter(
        (s) => s.status !== "cancelled" && (includeDone || s.status !== "done"),
      )
      .map((s) => ({ title: s.title, notes: s.notes })),
  );
  if (!items.length)
    throw badRequest("That task has no subtasks to save as a checklist.");
  const c: Checklist = {
    id: tx.newId(),
    name: cleanName(req.name),
    items,
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  created(
    tx,
    c,
    `Saved the subtasks of "${task.title}" as checklist "${c.name}"`,
    { taskId: task.id, projectId: task.projectId },
  );
  return c;
}
