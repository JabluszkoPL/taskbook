/**
 * Read tools. Each returns compact JSON (see ./format).
 */
import {
  TIMELINE_MONTHS,
  addDays,
  addMonths,
  healthLabel,
  spanOverlaps,
  oneOnOneContext,
  timelineRange,
  type ID,
  type TaskStatus,
} from "@taskbook/core";
import { ToolError, type ToolContext } from "./context";
import {
  historyLine,
  link,
  lookup,
  personSummary,
  projectSummary,
  healthSummaryJson,
  readinessSummary,
  taskRef,
  spanSummary,
  talkingPointSummary,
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
  const spans = new Map(ctx.store.stageSpans(p.id).map((s) => [s.id, s.span]));
  const readiness = new Map(p.readiness.map((r) => [r.stageId, r]));
  const {
    stageDates: _dates,
    stageReadiness: _readiness,
    ...summary
  } = projectSummary(p);
  return {
    ...summary,
    ...(p.health ? { health: healthSummaryJson(p.health, true) } : {}),
    description: p.description,
    stages: p.stages.map((s) => {
      const r = readiness.get(s.id);
      return {
        id: s.id,
        name: s.name,
        ...(s.note ? { note: s.note } : {}),
        startDate: s.startDate,
        endDate: s.endDate,
        span: spanSummary(spans.get(s.id) ?? null),
        readiness: r ? readinessSummary(r) : null,
        openTasks: byStage(s.id),
      };
    }),
    openTasksWithoutStage: byStage(null),
    recentHistory: ctx.store
      .history({ projectId: p.id, limit: args.history_limit ?? 15 })
      .events.map(historyLine),
  };
}

/**
 * Active (and, on request, paused) projects with their stages' spans in a
 * date range; default three months from the start of last month (one end
 * given: three months from it). Only
 * stages whose span overlaps the range; projects with none are named in
 * `withoutStagesInRange`.
 */
export function getTimeline(
  ctx: ToolContext,
  args: { from?: string; to?: string; include_paused?: boolean },
) {
  const today = ctx.store.today();
  // A missing end is three months from the other; neither = the default.
  const span = (d: string, months: number) =>
    addDays(addMonths(d, months), months > 0 ? -1 : 1);
  const range = timelineRange(today);
  const from =
    args.from ?? (args.to ? span(args.to, -TIMELINE_MONTHS) : range.from);
  const to = args.to ?? (args.from ? span(from, TIMELINE_MONTHS) : range.to);
  if (to < from) throw new ToolError("to must be on or after from.");
  const projects = ctx.store
    .timeline()
    .projects.filter((p) => p.status === "active" || args.include_paused);
  const rows = [];
  const without: string[] = [];
  for (const p of projects) {
    const stages = p.stages.filter((s) => spanOverlaps(s.span, from, to));
    if (!stages.length) {
      without.push(p.name);
      continue;
    }
    const current = p.stages.find((s) => s.id === p.currentStageId);
    rows.push({
      id: p.id,
      name: p.name,
      status: p.status,
      ...(p.health ? { health: healthLabel(p.health.level) } : {}),
      ...(current ? { currentStage: current.name } : {}),
      stages: stages.map((s) => ({
        id: s.id,
        name: s.name,
        ...spanSummary(s.span)!,
        readiness: readinessSummary(s.readiness),
      })),
    });
  }
  return {
    today,
    from,
    to,
    projects: rows,
    ...(without.length ? { withoutStagesInRange: without } : {}),
    note: 'from "dates" = the stage\'s own start/end; "tasks" = derived from its tasks\' due dates (open and done, not parked in Someday); "dates and tasks" = one own date, the other from tasks.',
  };
}

export interface ListTasksArgs {
  project?: string;
  stage?: string;
  status?: TaskStatus[];
  person?: string;
  waiting_on?: string;
  due_before?: string;
  due_after?: string;
  overdue?: boolean;
  text?: string;
  include_done?: boolean;
  blocked?: boolean;
  starred?: boolean;
  sort?: "due" | "starred";
  jira_done?: boolean;
  /** true = only tasks parked in Someday, false = none of them. */
  someday?: boolean;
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
  const waitingOn = args.waiting_on
    ? findPerson(ctx.store, args.waiting_on)
    : undefined;
  const limit = args.limit ?? 50;
  const all = ctx.store.listTasks(
    {
      ...(project ? { projectId: project.id } : {}),
      ...(stage ? { stageId: stage.id } : {}),
      ...(args.status ? { status: args.status } : {}),
      ...(person ? { personId: person.id } : {}),
      ...(waitingOn ? { waitingOn: waitingOn.id } : {}),
      ...(args.due_before ? { dueBefore: args.due_before } : {}),
      ...(args.due_after ? { dueAfter: args.due_after } : {}),
      ...(args.overdue !== undefined ? { overdue: args.overdue } : {}),
      ...(args.text ? { text: args.text } : {}),
      ...(args.blocked !== undefined ? { blocked: args.blocked } : {}),
      ...(args.starred !== undefined ? { starred: args.starred } : {}),
      ...(args.jira_done !== undefined ? { jiraDone: args.jira_done } : {}),
      ...(args.someday !== undefined ? { someday: args.someday } : {}),
      includeDone: args.include_done ?? false,
    },
    args.sort === "starred" ? "starred" : "due",
  );
  const l = lookup(ctx.store);
  return {
    total: all.length,
    ...(all.length > limit ? { truncated: true } : {}),
    tasks: all.slice(0, limit).map((t) => taskSummary(t, l)),
  };
}

/** `{ focus }` when the active focus session is on this task. */
function focusOn(ctx: ToolContext, taskId: string) {
  const a = ctx.store.focusState().active;
  if (!a || a.taskId !== taskId) return {};
  return {
    focus: {
      running: a.running,
      plannedMinutes: a.plannedMinutes,
      minutesLeft: Math.ceil(a.remainingSeconds / 60),
      startedAt: a.startedAt,
      ...(a.endsAt ? { endsAt: a.endsAt } : {}),
    },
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
    blockedBy: d.blockedBy.map(taskRef),
    blocking: d.blocking.map(taskRef),
    comments: d.comments.map((c) => ({
      at: c.createdAt,
      actor: c.actor,
      text: c.text,
    })),
    history: d.history.slice(0, 30).map(historyLine),
    focusedMinutes: Math.round(d.focusedSeconds / 60),
    ...focusOn(ctx, t.id),
    createdAt: d.task.createdAt,
    ...(d.task.completedAt ? { completedAt: d.task.completedAt } : {}),
  };
}

/**
 * Jira tickets linked from tasks and projects, one entry per ticket with
 * every place it is linked and its stored status. Open tasks and live
 * projects only, unless include_done.
 */
export function listJiraLinks(
  ctx: ToolContext,
  args: { include_done?: boolean },
) {
  const links = ctx.store.jiraLinks({ includeClosed: args.include_done });
  const tasks = new Map(
    ctx.store
      .listTasks({ includeDone: args.include_done ?? false })
      .map((t) => [t.id, t]),
  );
  const projects = ctx.store.projectNames();
  const tickets = new Map<
    string,
    {
      key: string;
      url: string;
      jiraStatus: string | null;
      jiraStatusSetAt: string | null;
      on: Record<string, unknown>[];
    }
  >();
  for (const a of links) {
    const task = a.taskId
      ? (tasks.get(a.taskId) ?? ctx.store.taskView(a.taskId))
      : null;
    const where = task
      ? {
          attachment: a.id,
          taskId: task.id,
          task: task.title,
          taskStatus: task.status,
        }
      : {
          attachment: a.id,
          project: projects.get(a.projectId ?? "") ?? a.projectId,
        };
    let t = tickets.get(a.key);
    if (!t) {
      t = {
        key: a.key,
        url: a.url,
        jiraStatus: a.status || null,
        jiraStatusSetAt: a.statusUpdatedAt,
        on: [],
      };
      tickets.set(a.key, t);
    }
    // The most recently set status wins when the links disagree.
    if (
      a.status &&
      (!t.jiraStatusSetAt ||
        (a.statusUpdatedAt ?? "") > (t.jiraStatusSetAt ?? ""))
    ) {
      t.jiraStatus = a.status;
      t.jiraStatusSetAt = a.statusUpdatedAt;
    }
    t.on.push(where);
  }
  const jira = ctx.store.settings().jira;
  return {
    total: tickets.size,
    tickets: [...tickets.values()],
    note:
      jira.enabled && jira.email
        ? `Taskbook refreshes these statuses from Jira itself every ${jira.refreshMinutes} minutes (Settings > Jira, when an API token is saved); set_jira_status is only needed for an update now. null = never set.`
        : "jiraStatus is what was last stored with set_jira_status (Taskbook's own Jira refresh is not set up). null = never set.",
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

/**
 * A person's 1:1 list: open talking points in order, what is worth raising
 * (tasks waiting on them, their blocked tasks, their tasks due within 7 days
 * or overdue) and, on request, points discussed in the last 30 days.
 */
export function listTalkingPoints(
  ctx: ToolContext,
  args: { person: string; include_discussed?: boolean },
) {
  const person = findPerson(ctx.store, args.person);
  const list = ctx.store.talkingPoints(person.id);
  const detail = ctx.store.getPerson(person.id);
  const context = oneOnOneContext(
    detail.openTasks,
    detail.waitingOn,
    ctx.store.today(),
  );
  const l = lookup(ctx.store);
  return {
    person: { id: person.id, name: person.name, handle: `@${person.handle}` },
    open: list.open.map(talkingPointSummary),
    ...(args.include_discussed
      ? { discussed: list.discussed.map(talkingPointSummary) }
      : {}),
    worthRaising: {
      waitingOn: context.waitingOn.map((t) => taskSummary(t, l)),
      blocked: context.blocked.map((t) => taskSummary(t, l)),
      dueSoon: context.dueSoon.map((t) => taskSummary(t, l)),
    },
  };
}

export function listChecklists(ctx: ToolContext) {
  return ctx.store.listChecklists().map((c) => ({
    id: c.id,
    name: c.name,
    items: c.items.map((i) => (i.notes ? i : { title: i.title })),
  }));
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

/** The trash, newest first: what restore_task can bring back. */
export function listTrash(ctx: ToolContext, args: { limit?: number }) {
  const { items, retentionDays } = ctx.store.trash();
  const l = lookup(ctx.store);
  const limit = args.limit ?? 50;
  return {
    retentionDays,
    total: items.length,
    tasks: items.slice(0, limit).map((i) => ({
      id: i.task.id,
      title: i.task.title,
      status: i.task.status,
      due: i.task.dueDate,
      project: l.project(i.task.projectId)?.name ?? i.task.projectId,
      trashedAt: i.deletedAt,
      deletedForGoodInDays: i.daysLeft,
      ...(i.subtaskCount ? { subtasks: i.subtaskCount } : {}),
      ...(i.parentTitle ? { subtaskOf: i.parentTitle } : {}),
    })),
  };
}
