/**
 * Read tools. Each returns compact JSON (see ./format).
 */
import type { ID, TaskStatus } from "@taskbook/core";
import { ToolError, type ToolContext } from "./context";
import {
  historyLine,
  link,
  lookup,
  personSummary,
  projectSummary,
  taskSummary,
  templateDetail,
} from "./format";
import {
  findPerson,
  findProject,
  findStage,
  findTask,
  findTemplate,
} from "./resolve";

export function getAgenda(ctx: ToolContext, args: { days?: number }) {
  const days = args.days ?? 7;
  const a = ctx.store.agenda(days);
  const l = lookup(ctx.store);
  return {
    today: a.today,
    overdue: a.overdue.map((t) => taskSummary(t, l)),
    dueToday: a.dueToday.map((t) => taskSummary(t, l)),
    upcoming: a.upcoming.map((d) => ({
      date: d.date,
      tasks: d.tasks.map((t) => taskSummary(t, l)),
    })),
    waiting: a.waiting.map((t) => taskSummary(t, l)),
    note: "overdue = open tasks due before today; their status is unknown until confirmed.",
  };
}

export function listProjects(
  ctx: ToolContext,
  args: { include_archived?: boolean },
) {
  return ctx.store
    .listProjects({ includeArchived: args.include_archived ?? false })
    .map(projectSummary);
}

export function getProject(
  ctx: ToolContext,
  args: { project: string; history_limit?: number },
) {
  const p = findProject(ctx.store, args.project);
  const l = lookup(ctx.store);
  const open = ctx.store.listTasks(
    { projectId: p.id, parentId: null },
    "manual",
  );
  const byStage = (stageId: ID | null) =>
    open.filter((t) => t.stageId === stageId).map((t) => taskSummary(t, l));
  return {
    ...projectSummary(p),
    description: p.description,
    stages: p.stages.map((s) => ({
      id: s.id,
      name: s.name,
      ...(s.note ? { note: s.note } : {}),
      openTasks: byStage(s.id),
    })),
    openTasksWithoutStage: byStage(null),
    recentHistory: ctx.store
      .history({ projectId: p.id, limit: args.history_limit ?? 15 })
      .events.map(historyLine),
  };
}

export interface ListTasksArgs {
  project?: string;
  stage?: string;
  status?: TaskStatus[];
  person?: string;
  due_before?: string;
  due_after?: string;
  overdue?: boolean;
  text?: string;
  include_done?: boolean;
  limit?: number;
}

export function listTasks(ctx: ToolContext, args: ListTasksArgs) {
  const project = args.project
    ? findProject(ctx.store, args.project)
    : undefined;
  if (args.stage && !project) throw new ToolError("stage needs project.");
  const stage =
    args.stage && project ? findStage(project, args.stage) : undefined;
  const person = args.person ? findPerson(ctx.store, args.person) : undefined;
  const limit = args.limit ?? 50;
  const all = ctx.store.listTasks(
    {
      ...(project ? { projectId: project.id } : {}),
      ...(stage ? { stageId: stage.id } : {}),
      ...(args.status ? { status: args.status } : {}),
      ...(person ? { personId: person.id } : {}),
      ...(args.due_before ? { dueBefore: args.due_before } : {}),
      ...(args.due_after ? { dueAfter: args.due_after } : {}),
      ...(args.overdue !== undefined ? { overdue: args.overdue } : {}),
      ...(args.text ? { text: args.text } : {}),
      includeDone: args.include_done ?? false,
    },
    "due",
  );
  const l = lookup(ctx.store);
  return {
    total: all.length,
    ...(all.length > limit ? { truncated: true } : {}),
    tasks: all.slice(0, limit).map((t) => taskSummary(t, l)),
  };
}

export function getTask(
  ctx: ToolContext,
  args: { task: string; in_project?: string },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  const d = ctx.store.getTask(t.id);
  const l = lookup(ctx.store);
  return {
    ...taskSummary(d.task, l),
    notes: d.task.notes,
    ...(d.task.draft ? { draft: d.task.draft } : {}),
    ...(d.parent ? { parent: { id: d.parent.id, title: d.parent.title } } : {}),
    subtasks: d.subtasks.map((s) => taskSummary(s, l)),
    people: d.people.map((p) => ({
      id: p.id,
      name: p.name,
      handle: `@${p.handle}`,
    })),
    links: d.task.attachments.map(link),
    comments: d.comments.map((c) => ({
      at: c.createdAt,
      actor: c.actor,
      text: c.text,
    })),
    history: d.history.slice(0, 30).map(historyLine),
    createdAt: d.task.createdAt,
    ...(d.task.completedAt ? { completedAt: d.task.completedAt } : {}),
  };
}

export function listPeople(ctx: ToolContext) {
  return ctx.store.listPeople().map(personSummary);
}

export function listTemplates(ctx: ToolContext) {
  return ctx.store.listTemplates().map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    description: t.description,
    stages: t.stageCount,
    tasks: t.taskCount,
  }));
}

export function getTemplate(ctx: ToolContext, args: { template: string }) {
  return templateDetail(
    ctx.store.getTemplate(findTemplate(ctx.store, args.template).id),
  );
}

export function getHistory(
  ctx: ToolContext,
  args: {
    scope?: "task" | "project" | "all";
    task?: string;
    project?: string;
    since?: string;
    limit?: number;
  },
) {
  const scope =
    args.scope ?? (args.task ? "task" : args.project ? "project" : "all");
  let filter: { taskId?: ID; projectId?: ID } = {};
  if (scope === "task") {
    if (!args.task) throw new ToolError("scope task needs task.");
    filter = { taskId: findTask(ctx.store, args.task, args.project).id };
  } else if (scope === "project") {
    if (!args.project) throw new ToolError("scope project needs project.");
    filter = { projectId: findProject(ctx.store, args.project).id };
  }
  const page = ctx.store.history({
    ...filter,
    ...(args.since ? { since: args.since } : {}),
    limit: args.limit ?? 50,
  });
  return {
    events: page.events.map(historyLine),
    more: page.nextBefore !== null,
  };
}

export function listNotifications(
  ctx: ToolContext,
  args: { unread_only?: boolean; limit?: number },
) {
  const list = ctx.store.notifications({
    unreadOnly: args.unread_only ?? false,
    limit: args.limit ?? 30,
  });
  return {
    unread: list.unread,
    notifications: list.notifications.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      ...(n.body ? { body: n.body } : {}),
      ...(n.taskId ? { taskId: n.taskId } : {}),
      firedAt: n.fireAt,
      read: n.readAt !== null,
    })),
  };
}
