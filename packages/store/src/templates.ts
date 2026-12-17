/**
 * Templates: CRUD, apply into a project, create a project from one, and save
 * a project (or one stage) as a template. Dates come from core's
 * instantiateTemplate / templateFromProject.
 */
import type {
  ApplyTemplateRequest,
  ApplyTemplateResponse,
  CreateProjectFromTemplateRequest,
  CreateTemplateRequest,
  SaveTemplateRequest,
  UpdateTemplateRequest,
} from "@taskbook/contracts";
import {
  FEATURE_RELEASE_TEMPLATE,
  instantiateTemplate,
  isIsoDate,
  normName,
  templateFromProject,
  validateTemplateStages,
  type AttachmentData,
  type ID,
  type PlannedTask,
  type SourceStage,
  type SourceTask,
  type Task,
  type Template,
  type TemplateKind,
} from "@taskbook/core";
import { badRequest, type Tx } from "./context";
import type { SqlValue } from "./driver";
import { createProject, createStage } from "./projects";
import {
  allTasks,
  getPerson,
  requireProject,
  requireStage,
  requireTemplate,
  stagesOf,
} from "./reads";
import { attachmentFromRow } from "./rows";
import { createTask, insertAttachment } from "./tasks";

function kind(value: unknown): TemplateKind {
  if (value !== "project" && value !== "stage")
    throw badRequest("kind must be project or stage.");
  return value;
}

function checkAnchor(value: unknown): string {
  if (!isIsoDate(value))
    throw badRequest(
      `anchorDate must be a date as YYYY-MM-DD, not "${String(value)}".`,
    );
  return value;
}

function cleanName(value: unknown): string {
  if (typeof value !== "string" || !value.trim())
    throw badRequest("A template needs a name.");
  return value.replace(/\s+/g, " ").trim().slice(0, 200);
}

function insertTemplate(tx: Tx, t: Template): void {
  tx.db.run(
    "INSERT INTO templates (id, name, description, kind, stages_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [
      t.id,
      t.name,
      t.description,
      t.kind,
      JSON.stringify(t.stages),
      t.createdAt,
      t.updatedAt,
    ],
  );
}

export function seedExampleTemplate(tx: Tx): Template {
  const t: Template = {
    ...structuredClone(FEATURE_RELEASE_TEMPLATE),
    id: tx.newId(),
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  insertTemplate(tx, t);
  tx.touch("templates");
  return t;
}

export function createTemplate(tx: Tx, req: CreateTemplateRequest): Template {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const problem = validateTemplateStages(req.stages);
  if (problem) throw badRequest(problem);
  const t: Template = {
    id: tx.newId(),
    name: cleanName(req.name),
    description: typeof req.description === "string" ? req.description : "",
    kind: kind(req.kind),
    stages: req.stages,
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  insertTemplate(tx, t);
  tx.record({
    kind: "template_saved",
    entity: "template",
    entityId: t.id,
    summary: `Template "${t.name}" created`,
    after: { name: t.name, kind: t.kind },
  });
  tx.touch("templates");
  return t;
}

export function updateTemplate(
  tx: Tx,
  id: ID,
  patch: UpdateTemplateRequest,
): Template {
  if (typeof patch !== "object" || patch === null)
    throw badRequest("Body must be an object.");
  const before = requireTemplate(tx.db, id);
  const after: Template = { ...before };
  if (patch.name !== undefined) after.name = cleanName(patch.name);
  if (patch.description !== undefined) {
    if (typeof patch.description !== "string")
      throw badRequest("description must be text.");
    after.description = patch.description;
  }
  if (patch.kind !== undefined) after.kind = kind(patch.kind);
  if (patch.stages !== undefined) {
    const problem = validateTemplateStages(patch.stages);
    if (problem) throw badRequest(problem);
    after.stages = patch.stages;
  }
  after.updatedAt = tx.nowIso;
  tx.db.run(
    "UPDATE templates SET name = ?, description = ?, kind = ?, stages_json = ?, updated_at = ? WHERE id = ?",
    [
      after.name,
      after.description,
      after.kind,
      JSON.stringify(after.stages),
      after.updatedAt,
      id,
    ],
  );
  tx.record({
    kind: "template_changed",
    entity: "template",
    entityId: id,
    summary:
      before.name !== after.name
        ? `Template "${before.name}" renamed to "${after.name}"`
        : `Template "${after.name}" changed`,
    before: { name: before.name, kind: before.kind },
    after: { name: after.name, kind: after.kind },
  });
  tx.touch("templates");
  return after;
}

export function deleteTemplate(tx: Tx, id: ID): void {
  const t = requireTemplate(tx.db, id);
  tx.db.run("DELETE FROM templates WHERE id = ?", [id]);
  tx.record({
    kind: "template_deleted",
    entity: "template",
    entityId: id,
    summary: `Template "${t.name}" deleted`,
    before: t,
  });
  tx.touch("templates");
}

/* ---------------------------------- apply --------------------------------- */

function createPlanned(
  tx: Tx,
  planned: PlannedTask,
  where: { projectId: ID; stageId: ID | null; parentId?: ID },
  template: Template,
  out: ID[],
): Task {
  const task = createTask(
    tx,
    {
      title: planned.title,
      notes: planned.notes,
      draft: planned.draft,
      starred: planned.starred,
      ...(where.parentId
        ? { parentId: where.parentId }
        : { projectId: where.projectId, stageId: where.stageId }),
      dueDate: planned.dueDate,
      dueTime: planned.dueTime,
      handles: planned.people,
    },
    { summary: `Created from template "${template.name}"` },
  );
  out.push(task.id);
  for (const a of planned.attachments)
    insertAttachment(tx, { taskId: task.id }, a);
  for (const sub of planned.subtasks) {
    createPlanned(tx, sub, { ...where, parentId: task.id }, template, out);
  }
  return task;
}

export function applyTemplate(
  tx: Tx,
  templateId: ID,
  req: ApplyTemplateRequest,
): ApplyTemplateResponse {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const template = requireTemplate(tx.db, templateId);
  const project = requireProject(tx.db, req.projectId);
  const anchor = checkAnchor(req.anchorDate);
  let target: ID | null = null;
  if (req.stageId) {
    const stage = requireStage(tx.db, req.stageId);
    if (stage.projectId !== project.id)
      throw badRequest(`Stage "${stage.name}" belongs to another project.`);
    target = stage.id;
  }

  const stageIds: ID[] = [];
  const taskIds: ID[] = [];
  for (const planned of instantiateTemplate(template, anchor)) {
    let stageId: ID | null;
    if (target) {
      stageId = target;
    } else if (!planned.name) {
      stageId = null;
    } else {
      const existing = stagesOf(tx.db, project.id).find(
        (s) => normName(s.name) === normName(planned.name),
      );
      stageId =
        existing?.id ??
        createStage(tx, project.id, { name: planned.name, note: planned.note })
          .id;
    }
    if (stageId && !stageIds.includes(stageId)) stageIds.push(stageId);
    for (const t of planned.tasks)
      createPlanned(
        tx,
        t,
        { projectId: project.id, stageId },
        template,
        taskIds,
      );
  }

  tx.record({
    kind: "template_applied",
    entity: "project",
    entityId: project.id,
    projectId: project.id,
    summary: `Template "${template.name}" applied (anchor ${anchor}): ${taskIds.length} task${taskIds.length === 1 ? "" : "s"}`,
    after: {
      templateId,
      anchorDate: anchor,
      stageId: target,
      taskCount: taskIds.length,
    },
  });
  tx.touch("projects", { projectIds: [project.id] });
  return { projectId: project.id, stageIds, taskIds };
}

export function createProjectFromTemplate(
  tx: Tx,
  templateId: ID,
  req: CreateProjectFromTemplateRequest,
): ApplyTemplateResponse {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const template = requireTemplate(tx.db, templateId);
  const anchor = checkAnchor(req.anchorDate);
  const project = createProject(
    tx,
    {
      name: req.name ?? template.name,
      color: req.color,
      emoji: req.emoji,
      description: req.description ?? template.description,
    },
    `Project "${req.name ?? template.name}" created from template "${template.name}"`,
  );
  return applyTemplate(tx, templateId, {
    projectId: project.id,
    anchorDate: anchor,
  });
}

/* ---------------------------------- save ---------------------------------- */

function sourceTask(
  tx: Tx,
  t: Task,
  all: Task[],
  includeDone: boolean,
): SourceTask {
  const people = tx.db
    .all<{ person_id: string }>(
      "SELECT person_id FROM task_people WHERE task_id = ? ORDER BY position",
      [t.id],
    )
    .map((r) => getPerson(tx.db, r.person_id)?.handle)
    .filter((h): h is string => !!h);
  const attachments: AttachmentData[] = tx.db
    .all<Record<string, SqlValue>>(
      "SELECT * FROM attachments WHERE task_id = ? ORDER BY sort_order",
      [t.id],
    )
    .map(attachmentFromRow);
  return {
    title: t.title,
    notes: t.notes,
    draft: t.draft,
    starred: t.starred,
    dueDate: t.dueDate,
    dueTime: t.dueTime,
    people,
    attachments,
    subtasks: all
      .filter((s) => s.parentId === t.id && keep(s, includeDone))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s) => sourceTask(tx, s, all, includeDone)),
  };
}

function keep(t: Task, includeDone: boolean): boolean {
  return t.status !== "cancelled" && (includeDone || t.status !== "done");
}

export function saveTemplateFromProject(
  tx: Tx,
  projectId: ID,
  req: SaveTemplateRequest,
): Template {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const project = requireProject(tx.db, projectId);
  const anchor = checkAnchor(req.anchorDate);
  const includeDone = req.includeDone ?? true;
  const all = allTasks(tx.db).filter((t) => t.projectId === projectId);
  const top = (stageId: ID | null) =>
    all
      .filter(
        (t) => !t.parentId && t.stageId === stageId && keep(t, includeDone),
      )
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((t) => sourceTask(tx, t, all, includeDone));

  let stages: SourceStage[];
  let templateKind: TemplateKind;
  if (req.stageId) {
    const stage = requireStage(tx.db, req.stageId);
    if (stage.projectId !== projectId)
      throw badRequest(`Stage "${stage.name}" belongs to another project.`);
    stages = [{ name: stage.name, note: stage.note, tasks: top(stage.id) }];
    templateKind = "stage";
  } else {
    stages = stagesOf(tx.db, projectId).map((s) => ({
      name: s.name,
      note: s.note,
      tasks: top(s.id),
    }));
    const loose = top(null);
    if (loose.length) stages.unshift({ name: "", note: "", tasks: loose });
    templateKind = "project";
  }
  const body = templateFromProject({
    name: cleanName(req.name),
    description: typeof req.description === "string" ? req.description : "",
    kind: templateKind,
    anchor,
    stages,
  });
  const t: Template = {
    ...body,
    id: tx.newId(),
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  insertTemplate(tx, t);
  tx.record({
    kind: "template_saved",
    entity: "template",
    entityId: t.id,
    projectId,
    summary: `Saved ${req.stageId ? `stage "${stages[0].name}"` : `project "${project.name}"`} as template "${t.name}"`,
    after: { name: t.name, kind: t.kind, anchorDate: anchor },
  });
  tx.touch("templates");
  return t;
}
