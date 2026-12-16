/**
 * Project, stage and project-link mutations.
 */
import type {
  AttachmentInput,
  CreateProjectRequest,
  CreateStageRequest,
  UpdateProjectRequest,
  UpdateStageRequest,
} from "@taskbook/contracts";
import {
  INBOX_NAME,
  PROJECT_STATUSES,
  attachmentLabel,
  checkStageDates,
  isIsoDate,
  diffProject,
  diffStage,
  type Attachment,
  type ID,
  type Project,
  type ProjectStatus,
  type Stage,
} from "@taskbook/core";
import { badRequest, type Tx } from "./context";
import type { SqlValue } from "./driver";
import { allProjects, requireProject, requireStage, stagesOf } from "./reads";
import { readSettings } from "./settings";
import {
  PROJECT_INSERT,
  STAGE_INSERT,
  projectParams,
  stageParams,
  taskFromRow,
} from "./rows";
import { insertAttachment, resolveAttachment } from "./tasks";

function name(value: unknown, what: string): string {
  if (typeof value !== "string") throw badRequest(`${what} name must be text.`);
  const n = value.replace(/\s+/g, " ").trim();
  if (!n) throw badRequest(`A ${what} needs a name.`);
  if (n.length > 200)
    throw badRequest(`${what} name is too long (max 200 characters).`);
  return n;
}

function str(value: unknown, field: string, max = 20_000): string {
  if (typeof value !== "string") throw badRequest(`${field} must be text.`);
  if (value.length > max) throw badRequest(`${field} is too long.`);
  return value;
}

/** A stage date from a request: a real YYYY-MM-DD, or null to clear. */
function stageDate(value: unknown, field: string): string | null {
  if (value === null || value === "") return null;
  if (!isIsoDate(value))
    throw badRequest(`${field} must be a date as YYYY-MM-DD, or null.`);
  return value;
}

function checkDates(stage: Stage): void {
  const problem = checkStageDates(stage.startDate, stage.endDate);
  if (problem) throw badRequest(problem);
}

function status(value: unknown): ProjectStatus {
  if (!PROJECT_STATUSES.includes(value as ProjectStatus)) {
    throw badRequest(`status must be one of: ${PROJECT_STATUSES.join(", ")}.`);
  }
  return value as ProjectStatus;
}

/** The Inbox, created if missing. Called when a store opens. */
export function ensureInbox(tx: Tx): Project {
  const row = tx.db.get<Record<string, SqlValue>>(
    "SELECT id FROM projects WHERE is_inbox = 1",
  );
  if (row) return requireProject(tx.db, String(row.id));
  const inbox: Project = {
    id: tx.newId(),
    name: INBOX_NAME,
    color: "",
    emoji: "📥",
    description: "Unsorted tasks.",
    status: "active",
    isInbox: true,
    sortOrder: 0,
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  tx.db.run(PROJECT_INSERT, projectParams(inbox));
  tx.record({
    kind: "project_created",
    entity: "project",
    entityId: inbox.id,
    projectId: inbox.id,
    summary: "Project Inbox created",
    after: inbox,
  });
  tx.touch("projects", { projectIds: [inbox.id] });
  return inbox;
}

export function createProject(
  tx: Tx,
  req: CreateProjectRequest,
  summary?: string,
): Project {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const max = tx.db.get<{ n: SqlValue }>(
    "SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM projects",
  );
  const project: Project = {
    id: tx.newId(),
    name: name(req.name, "project"),
    color: req.color === undefined ? "" : str(req.color, "color", 64),
    emoji: req.emoji === undefined ? "" : str(req.emoji, "emoji", 32),
    description:
      req.description === undefined ? "" : str(req.description, "description"),
    status: req.status === undefined ? "active" : status(req.status),
    isInbox: false,
    sortOrder: Number(max?.n ?? 1),
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  tx.db.run(PROJECT_INSERT, projectParams(project));
  tx.record({
    kind: "project_created",
    entity: "project",
    entityId: project.id,
    projectId: project.id,
    summary: summary ?? `Project "${project.name}" created`,
    after: project,
  });
  tx.touch("projects", { projectIds: [project.id] });
  for (const stageName of req.stages ?? [])
    createStage(tx, project.id, { name: stageName });
  return project;
}

export function updateProject(
  tx: Tx,
  id: ID,
  patch: UpdateProjectRequest,
): Project {
  if (typeof patch !== "object" || patch === null)
    throw badRequest("Body must be an object.");
  const before = requireProject(tx.db, id);
  const after: Project = { ...before };
  if (patch.name !== undefined) after.name = name(patch.name, "project");
  if (patch.color !== undefined) after.color = str(patch.color, "color", 64);
  if (patch.emoji !== undefined) after.emoji = str(patch.emoji, "emoji", 32);
  if (patch.description !== undefined)
    after.description = str(patch.description, "description");
  if (patch.status !== undefined) {
    after.status = status(patch.status);
    if (before.isInbox && after.status !== "active")
      throw badRequest("The Inbox can't be paused or archived.");
  }
  const changes = diffProject(before, after);
  if (changes.length === 0) return before;
  after.updatedAt = tx.nowIso;
  tx.db.run(
    "UPDATE projects SET name = ?, color = ?, emoji = ?, description = ?, status = ?, updated_at = ? WHERE id = ?",
    [
      after.name,
      after.color,
      after.emoji,
      after.description,
      after.status,
      after.updatedAt,
      id,
    ],
  );
  for (const c of changes)
    tx.record({ ...c, entity: "project", entityId: id, projectId: id });
  tx.touch("projects", { projectIds: [id] });
  return after;
}

export function deleteProject(tx: Tx, id: ID): void {
  const project = requireProject(tx.db, id);
  if (project.isInbox) throw badRequest("The Inbox can't be deleted.");
  const tasks = tx.db
    .all<Record<string, SqlValue>>(
      "SELECT * FROM tasks WHERE project_id = ? ORDER BY parent_id IS NULL, sort_order",
      [id],
    )
    .map(taskFromRow);
  const taskIds = tasks.map((t) => t.id);
  // Each task's own timeline ends with its deletion, as with delete_task.
  for (const t of tasks) {
    tx.record({
      kind: "task_deleted",
      entity: "task",
      entityId: t.id,
      taskId: t.id,
      projectId: id,
      summary: `Deleted "${t.title}" with project "${project.name}"`,
      before: t,
    });
  }
  tx.db.run("DELETE FROM projects WHERE id = ?", [id]);
  tx.record({
    kind: "project_deleted",
    entity: "project",
    entityId: id,
    projectId: id,
    summary: `Project "${project.name}" deleted with ${taskIds.length} task${taskIds.length === 1 ? "" : "s"}`,
    before: { ...project, taskCount: taskIds.length },
  });
  tx.touch("projects", { projectIds: [id] });
  tx.touch("tasks", { taskIds });
  tx.touch("people");
}

/** Put `ids` first, in that order; the rest keep their relative order. */
function reorder(current: ID[], ids: ID[]): ID[] {
  const wanted = ids.filter((id) => current.includes(id));
  return [
    ...new Set([...wanted, ...current.filter((id) => !wanted.includes(id))]),
  ];
}

export function reorderProjects(tx: Tx, ids: ID[]): void {
  if (!Array.isArray(ids)) throw badRequest("ids must be a list.");
  const current = allProjects(tx.db).filter((p) => !p.isInbox);
  const order = reorder(
    current.map((p) => p.id),
    ids.map(String),
  );
  let changed = false;
  order.forEach((pid, i) => {
    const p = current.find((x) => x.id === pid)!;
    if (p.sortOrder !== i + 1) {
      tx.db.run("UPDATE projects SET sort_order = ? WHERE id = ?", [
        i + 1,
        pid,
      ]);
      changed = true;
    }
  });
  if (changed) {
    tx.record({
      kind: "reordered",
      entity: "project",
      summary: "Projects reordered",
      after: order,
    });
    tx.touch("projects");
  }
}

/* --------------------------------- stages --------------------------------- */

export function createStage(
  tx: Tx,
  projectId: ID,
  req: CreateStageRequest,
): Stage {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const project = requireProject(tx.db, projectId);
  const existing = stagesOf(tx.db, projectId);
  const stage: Stage = {
    id: tx.newId(),
    projectId,
    name: name(req.name, "stage"),
    note: req.note === undefined ? "" : str(req.note, "note"),
    sortOrder: existing.length,
    startDate:
      req.startDate === undefined
        ? null
        : stageDate(req.startDate, "startDate"),
    endDate:
      req.endDate === undefined ? null : stageDate(req.endDate, "endDate"),
  };
  checkDates(stage);
  tx.db.run(STAGE_INSERT, stageParams(stage, tx.nowIso));
  tx.record({
    kind: "stage_created",
    entity: "stage",
    entityId: stage.id,
    projectId,
    summary: `Stage "${stage.name}" added to "${project.name}"`,
    after: stage,
  });
  tx.touch("projects", { projectIds: [projectId] });
  if (req.index !== undefined) {
    if (!Number.isInteger(req.index) || req.index < 0)
      throw badRequest("index must be a whole number from 0.");
    const ids = existing.map((s) => s.id);
    ids.splice(Math.min(req.index, ids.length), 0, stage.id);
    writeStageOrder(tx, projectId, ids);
    stage.sortOrder = ids.indexOf(stage.id);
  }
  return stage;
}

function writeStageOrder(tx: Tx, projectId: ID, ids: ID[]): boolean {
  let changed = false;
  const stages = stagesOf(tx.db, projectId);
  ids.forEach((sid, i) => {
    const s = stages.find((x) => x.id === sid);
    if (s && s.sortOrder !== i) {
      tx.db.run("UPDATE stages SET sort_order = ? WHERE id = ?", [i, sid]);
      changed = true;
    }
  });
  return changed;
}

export function updateStage(tx: Tx, id: ID, patch: UpdateStageRequest): Stage {
  if (typeof patch !== "object" || patch === null)
    throw badRequest("Body must be an object.");
  const before = requireStage(tx.db, id);
  const after: Stage = { ...before };
  if (patch.name !== undefined) after.name = name(patch.name, "stage");
  if (patch.note !== undefined) after.note = str(patch.note, "note");
  if (patch.startDate !== undefined)
    after.startDate = stageDate(patch.startDate, "startDate");
  if (patch.endDate !== undefined)
    after.endDate = stageDate(patch.endDate, "endDate");
  checkDates(after);
  const changes = diffStage(before, after);
  if (changes.length === 0) return before;
  tx.db.run(
    "UPDATE stages SET name = ?, note = ?, start_date = ?, end_date = ? WHERE id = ?",
    [after.name, after.note, after.startDate, after.endDate, id],
  );
  for (const c of changes)
    tx.record({
      ...c,
      entity: "stage",
      entityId: id,
      projectId: after.projectId,
    });
  tx.touch("projects", { projectIds: [after.projectId] });
  tx.touch("tasks");
  return after;
}

/** Delete a stage; its tasks stay in the project without a stage. */
export function deleteStage(tx: Tx, id: ID): void {
  const stage = requireStage(tx.db, id);
  const taskIds = tx.db
    .all<{ id: string }>("SELECT id FROM tasks WHERE stage_id = ?", [id])
    .map((r) => r.id);
  tx.db.run(
    "UPDATE tasks SET stage_id = NULL, updated_at = ? WHERE stage_id = ?",
    [tx.nowIso, id],
  );
  for (const tid of taskIds) {
    tx.record({
      kind: "moved_stage",
      entity: "task",
      entityId: tid,
      taskId: tid,
      projectId: stage.projectId,
      summary: `Removed from stage "${stage.name}" (stage deleted)`,
      before: id,
      after: null,
    });
  }
  tx.db.run("DELETE FROM stages WHERE id = ?", [id]);
  tx.record({
    kind: "stage_deleted",
    entity: "stage",
    entityId: id,
    projectId: stage.projectId,
    summary: `Stage "${stage.name}" deleted`,
    before: stage,
  });
  const rest = stagesOf(tx.db, stage.projectId).map((s) => s.id);
  writeStageOrder(tx, stage.projectId, rest);
  tx.touch("projects", { projectIds: [stage.projectId] });
  tx.touch("tasks", { taskIds });
}

export function reorderStages(tx: Tx, projectId: ID, ids: ID[]): void {
  if (!Array.isArray(ids)) throw badRequest("ids must be a list.");
  requireProject(tx.db, projectId);
  const order = reorder(
    stagesOf(tx.db, projectId).map((s) => s.id),
    ids.map(String),
  );
  if (writeStageOrder(tx, projectId, order)) {
    tx.record({
      kind: "stage_changed",
      entity: "project",
      entityId: projectId,
      projectId,
      summary: "Stages reordered",
      after: order,
    });
    tx.touch("projects", { projectIds: [projectId] });
  }
}

/* ---------------------------------- links --------------------------------- */

export function addProjectLink(
  tx: Tx,
  projectId: ID,
  input: AttachmentInput,
): Attachment {
  requireProject(tx.db, projectId);
  const att = insertAttachment(
    tx,
    { projectId },
    resolveAttachment(input, readSettings(tx.db).jira.site),
  );
  tx.record({
    kind: "attachment_added",
    entity: "project",
    entityId: projectId,
    projectId,
    summary: `Linked ${attachmentLabel(att)}`,
    after: att,
  });
  tx.touch("projects", { projectIds: [projectId] });
  return att;
}
