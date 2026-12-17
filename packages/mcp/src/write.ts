/**
 * Write tools. Every change goes through the store with actor `mcp`, so it
 * is recorded in history and pushed to the open window like a click.
 */
import type { SimilarTasksItem, UpdateTaskRequest } from "@taskbook/contracts";
import {
  TRASH_DAYS,
  checkStageDates,
  focusDurationText,
  detectAttachment,
  firstRepeatDate,
  idPrefix,
  idStartsWith,
  isIsoDate,
  normalizeRecurrence,
  normName,
  parseRepeat,
  repeatRule,
  type ID,
  type IsoDate,
  type ProjectStatus,
  type Recurrence,
  type RepeatSpec,
  type TaskStatus,
} from "@taskbook/core";
import { StoreError } from "@taskbook/store";
import { ToolError, type ToolContext } from "./context";
import {
  link,
  lookup,
  personSummary,
  projectSummary,
  similarSummary,
  talkingPointSummary,
  taskRef,
  taskSummary,
} from "./format";
import {
  findChecklist,
  findPerson,
  findProject,
  findStage,
  findTalkingPoint,
  findTask,
  findTemplate,
  findTrashed,
} from "./resolve";

const ACTOR = "mcp" as const;

function summary(ctx: ToolContext, id: ID) {
  return taskSummary(ctx.store.taskView(id), lookup(ctx.store));
}

const SIMILAR_WARNING =
  "Open tasks like this already exist: it may be a duplicate. Tell the user, and ask before deleting either.";

/** A done or cancelled task is no new work: no duplicate warning for it. */
const isOpen = (t: { status: string }) =>
  t.status !== "done" && t.status !== "cancelled";

/** Open tasks like the ones just created (never themselves), one list per task. */
function similarAfterCreate(ctx: ToolContext, id: ID) {
  const view = ctx.store.taskView(id);
  if (!isOpen(view)) return [];
  const l = lookup(ctx.store);
  const [item] = ctx.store.similarToNew([view], undefined, [id]);
  return (item?.similar ?? []).map((s) => similarSummary(s, l));
}

/** `repeat_text` read as a rule; one of `repeat` and `repeat_text` only. */
function readRepeatText(args: {
  repeat?: Recurrence;
  repeat_text?: string;
}): RepeatSpec | null {
  if (args.repeat_text === undefined) return null;
  if (args.repeat !== undefined)
    throw new ToolError("Give repeat or repeat_text, not both.");
  const spec = parseRepeat(args.repeat_text);
  if (!spec)
    throw new ToolError(
      `"${args.repeat_text}" is not a repeat rule. Try "every monday", "every 2 weeks", "monthly on the 1st", "every last friday", "end of every month" or "every 2 weeks after done", or give repeat as an object.`,
    );
  return spec;
}

/** A rule that falls on days of its own, not on the due date's. */
const namesDays = (spec: RepeatSpec): boolean =>
  spec.kind === "weekdays" ||
  spec.kind === "monthWeekday" ||
  spec.kind === "lastDay" ||
  (spec.kind === "months" && spec.day !== undefined);

/** The stored rule for a spec, its gaps filled from the due date. */
const ruleFor = (spec: RepeatSpec, due: IsoDate): Recurrence =>
  normalizeRecurrence(repeatRule(spec, due));

export interface CreateTaskArgs {
  title?: string;
  line?: string;
  project?: string;
  stage?: string;
  parent?: string;
  notes?: string;
  draft?: string;
  starred?: boolean;
  status?: TaskStatus;
  due?: string;
  time?: string;
  reminder?: string;
  people?: string[];
  links?: string[];
  repeat?: Recurrence;
  /** A repeat rule in words ("every last friday"), instead of `repeat`. */
  repeat_text?: string;
  /** Park it in Someday. */
  someday?: boolean;
}

export function createTask(ctx: ToolContext, args: CreateTaskArgs) {
  if (!args.title === !args.line)
    throw new ToolError(
      "Give either title or line (a quick-add line), not both.",
    );
  const spec = readRepeatText(args);
  const project = args.project
    ? findProject(ctx.store, args.project)
    : undefined;
  const stage = args.stage
    ? project
      ? findStage(project, args.stage)
      : null
    : undefined;
  if (stage === null) throw new ToolError("stage needs project.");
  const parent = args.parent ? findTask(ctx.store, args.parent) : undefined;

  let id: ID;
  let parsed: unknown;
  let due = args.due;
  let repeat = args.repeat;
  if (spec) {
    // No date given: the first day the rule falls on, as in quick add (a
    // date in the line counts as given).
    if (!due) {
      const line = args.line
        ? ctx.store.quickAdd({ line: args.line, dryRun: true }).parsed
        : null;
      const typed = line?.tokens.find((t) => t.kind === "date" && t.text);
      due = typed ? line!.dueDate : firstRepeatDate(spec, ctx.store.today());
    }
    repeat = ruleFor(spec, due);
  }
  if (args.line) {
    // One store call: the line and every extra field in one transaction,
    // so a bad extra (an invalid reminder, say) creates nothing.
    const res = ctx.store.quickAdd(
      {
        line: args.line,
        projectId: project?.id,
        stageId: stage?.id,
        parentId: parent?.id ?? null,
      },
      ACTOR,
      {
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
        ...(args.draft !== undefined ? { draft: args.draft } : {}),
        ...(args.starred !== undefined ? { starred: args.starred } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(due ? { dueDate: due } : {}),
        ...(args.time ? { dueTime: args.time } : {}),
        ...(args.reminder ? { reminderAt: args.reminder } : {}),
        ...(repeat ? { recurrence: repeat } : {}),
        ...(args.someday !== undefined ? { someday: args.someday } : {}),
        ...(args.people?.length ? { handles: args.people } : {}),
        ...(args.links?.length
          ? { attachments: args.links.map((text) => ({ text })) }
          : {}),
      },
    );
    id = res.task!.id;
    parsed = res.parsed.tokens.map((t) => `${t.kind}: ${t.label}`);
  } else {
    id = ctx.store.createTask(
      {
        title: args.title!,
        notes: args.notes,
        draft: args.draft,
        starred: args.starred,
        projectId: project?.id,
        stageId: stage?.id ?? null,
        parentId: parent?.id ?? null,
        status: args.status,
        dueDate: due ?? null,
        dueTime: args.time ?? null,
        reminderAt: args.reminder ?? null,
        recurrence: repeat ?? null,
        ...(args.someday !== undefined ? { someday: args.someday } : {}),
        handles: args.people,
        attachments: (args.links ?? []).map((text) => ({ text })),
      },
      ACTOR,
    ).id;
  }
  const similar = similarAfterCreate(ctx, id);
  return {
    created: summary(ctx, id),
    ...(parsed ? { parsed } : {}),
    ...(similar.length ? { warning: SIMILAR_WARNING, similar } : {}),
  };
}

export interface CreateTasksArgs {
  lines?: string[];
  text?: string;
  project?: string;
  stage?: string;
  parent?: string;
  dry_run?: boolean;
}

/**
 * Many tasks from quick-add lines in one transaction (all or nothing): one
 * per non-empty line, list markers (`- `, `1. `, `[ ] `) stripped and a
 * checked box (`[x]`) read as done.
 */
export function createTasks(ctx: ToolContext, args: CreateTasksArgs) {
  if (!args.lines === (args.text === undefined))
    throw new ToolError("Give either lines or text, not both.");
  const project = args.project
    ? findProject(ctx.store, args.project)
    : undefined;
  if (args.stage && !project) throw new ToolError("stage needs project.");
  const stage = project && args.stage ? findStage(project, args.stage) : null;
  const parent = args.parent ? findTask(ctx.store, args.parent) : undefined;
  const res = ctx.store.quickAddBatch(
    {
      lines: args.lines ?? [args.text!],
      projectId: project?.id,
      stageId: stage?.id ?? null,
      parentId: parent?.id ?? null,
      dryRun: args.dry_run ?? false,
    },
    ACTOR,
  );
  if (!res.tasks) {
    const l = lookup(ctx.store);
    const similar = ctx.store.similarToNew(
      res.items.map((i) => ({
        title: i.parsed.title,
        attachments: i.parsed.attachments,
      })),
    );
    return {
      preview: res.items.map((i, n) => ({
        line: i.line,
        title: i.parsed.title,
        ...(i.done ? { done: true } : {}),
        parsed: i.parsed.tokens.map((t) => `${t.kind}: ${t.label}`),
        ...similarFields(similar[n], (s) => similarSummary(s, l)),
      })),
    };
  }
  const ids = res.tasks.map((t) => t.id);
  const l = lookup(ctx.store);
  const similar = ctx.store.similarToNew(res.tasks, undefined, ids);
  const warnings = similar.flatMap((item, n) => {
    if (!isOpen(res.tasks![n]!)) return [];
    const fields = similarFields(item, (s) => similarSummary(s, l));
    return Object.keys(fields).length
      ? [{ row: n + 1, title: res.tasks![n]!.title, ...fields }]
      : [];
  });
  return {
    count: res.tasks.length,
    created: res.tasks.map((t) => summary(ctx, t.id)),
    ...(warnings.length
      ? { warning: SIMILAR_WARNING, possible_duplicates: warnings }
      : {}),
  };
}

/**
 * `similar` (open tasks like it) and `same_as_rows` (earlier rows of this
 * batch it repeats, counting from 1) for one batch row, when it has any.
 */
function similarFields<T>(
  item: SimilarTasksItem | undefined,
  show: (s: SimilarTasksItem["similar"][number]) => T,
) {
  return {
    ...(item?.similar.length ? { similar: item.similar.map(show) } : {}),
    ...(item?.sameAs.length
      ? { same_as_rows: item.sameAs.map((i) => i + 1) }
      : {}),
  };
}

export interface UpdateTaskArgs {
  task: string;
  in_project?: string;
  title?: string;
  notes?: string;
  draft?: string;
  starred?: boolean;
  status?: TaskStatus;
  due?: string;
  time?: string;
  reminder?: string;
  repeat?: Recurrence;
  /** A repeat rule in words, instead of `repeat`. */
  repeat_text?: string;
  /** A person (id, @handle, name); null or "" clears it. */
  waiting_on?: string | null;
  /** true parks it in Someday, false brings it back (see `due`). */
  someday?: boolean;
  /** No "due": every task keeps a due date. */
  clear?: ("time" | "reminder" | "repeat" | "notes" | "draft" | "waiting_on")[];
}

export function updateTask(ctx: ToolContext, args: UpdateTaskArgs) {
  const t = findTask(ctx.store, args.task, args.in_project);
  const patch: UpdateTaskRequest = {};
  if (args.title !== undefined) patch.title = args.title;
  if (args.notes !== undefined) patch.notes = args.notes;
  if (args.draft !== undefined) patch.draft = args.draft;
  if (args.starred !== undefined) patch.starred = args.starred;
  if (args.status !== undefined) patch.status = args.status;
  if (args.due !== undefined) patch.dueDate = args.due;
  if (args.time !== undefined) patch.dueTime = args.time;
  if (args.reminder !== undefined) patch.reminderAt = args.reminder;
  if (args.repeat !== undefined) patch.recurrence = args.repeat;
  const spec = readRepeatText(args);
  if (spec) {
    // A rule on set days ("every last friday") moves the task to its first
    // one from today (or from a later due date), as quick add dates it;
    // "every 2 weeks" takes its anchor from the due date as it is.
    let due = args.due ?? t.dueDate;
    if (!args.due && namesDays(spec)) {
      const today = ctx.store.today();
      due = firstRepeatDate(spec, due > today ? due : today);
      if (due !== t.dueDate) patch.dueDate = due;
    }
    patch.recurrence = ruleFor(spec, due);
  }
  if (args.someday !== undefined) patch.someday = args.someday;
  if (args.waiting_on !== undefined)
    patch.waitingOn =
      args.waiting_on === null || !args.waiting_on.trim()
        ? null
        : findPerson(ctx.store, args.waiting_on).id;
  for (const field of args.clear ?? []) {
    if (field === "time") patch.dueTime = null;
    else if (field === "reminder") patch.reminderAt = null;
    else if (field === "repeat") patch.recurrence = null;
    else if (field === "notes") patch.notes = "";
    else if (field === "draft") patch.draft = "";
    else if (field === "waiting_on") patch.waitingOn = null;
  }
  if (Object.keys(patch).length === 0)
    throw new ToolError("Nothing to change: give a field or clear.");
  ctx.store.updateTask(t.id, patch, ACTOR);
  return { updated: summary(ctx, t.id) };
}

export function completeTask(
  ctx: ToolContext,
  args: { task: string; in_project?: string },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  const before = new Set(
    ctx.store.listTasks({ projectId: t.projectId }).map((x) => x.id),
  );
  const waiting = ctx.store
    .getTask(t.id)
    .blocking.filter((b) => b.status !== "done" && b.status !== "cancelled");
  ctx.store.completeTask(t.id, ACTOR);
  const next = t.recurrence
    ? ctx.store
        .listTasks({ projectId: t.projectId })
        .find((x) => !before.has(x.id) && x.title === t.title)
    : undefined;
  const unblocked = waiting
    .map((b) => ctx.store.taskView(b.id))
    .filter((v) => v.openBlockers.length === 0);
  return {
    completed: summary(ctx, t.id),
    ...(next ? { nextOccurrence: summary(ctx, next.id) } : {}),
    ...(unblocked.length
      ? { unblocked: unblocked.map((v) => ({ id: v.id, title: v.title })) }
      : {}),
  };
}

export function startFocus(
  ctx: ToolContext,
  args: { task: string; in_project?: string; minutes?: number },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  const before = ctx.store.focusState().active;
  const a = ctx.store.startFocus(t.id, args.minutes, ACTOR).active!;
  return {
    focus: {
      task: taskRef(ctx.store.taskView(t.id)),
      plannedMinutes: a.plannedMinutes,
      startedAt: a.startedAt,
      endsAt: a.endsAt,
    },
    ...(before
      ? { stoppedFirst: { id: before.taskId, title: before.title } }
      : {}),
  };
}

export function stopFocus(ctx: ToolContext) {
  const active = ctx.store.focusState().active;
  if (!active) return { stopped: null, note: "No focus session was running." };
  const logged = ctx.store.stopFocus(ACTOR);
  return {
    stopped: { id: active.taskId, title: active.title },
    logged: logged
      ? `Focused ${focusDurationText(logged.seconds)}`
      : "Under a minute: not logged.",
    ...(logged ? { minutes: Math.round(logged.seconds / 60) } : {}),
  };
}

export function reopenTask(
  ctx: ToolContext,
  args: { task: string; in_project?: string },
) {
  const t = findTask(ctx.store, args.task, args.in_project, false);
  ctx.store.reopenTask(t.id, ACTOR);
  return { reopened: summary(ctx, t.id) };
}

export function postponeTask(
  ctx: ToolContext,
  args: {
    task: string;
    in_project?: string;
    days?: number;
    weeks?: number;
    next_monday?: boolean;
    to?: string;
    weekend_aware?: boolean;
  },
) {
  const given = [
    args.days !== undefined,
    args.weeks !== undefined,
    !!args.next_monday,
    args.to !== undefined,
  ];
  if (given.filter(Boolean).length !== 1)
    throw new ToolError("Give exactly one of days, weeks, next_monday, to.");
  const t = findTask(ctx.store, args.task, args.in_project);
  const weekendAware = args.weekend_aware ?? true;
  const req =
    args.to !== undefined
      ? { to: args.to, weekendAware }
      : args.next_monday
        ? { nextMonday: true as const, weekendAware }
        : args.weeks !== undefined
          ? { weeks: args.weeks, weekendAware }
          : { days: args.days!, weekendAware };
  const from = t.dueDate;
  ctx.store.postponeTask(t.id, req, ACTOR);
  return { from, postponed: summary(ctx, t.id) };
}

export function moveTask(
  ctx: ToolContext,
  args: {
    task: string;
    in_project?: string;
    project?: string;
    stage?: string;
    no_stage?: boolean;
    position?: number;
  },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  if (args.stage && args.no_stage)
    throw new ToolError("Give stage or no_stage, not both.");
  const project = args.project
    ? findProject(ctx.store, args.project)
    : ctx.store.getProject(t.projectId);
  const stage = args.stage ? findStage(project, args.stage) : undefined;
  ctx.store.moveTask(
    t.id,
    {
      ...(args.project ? { projectId: project.id } : {}),
      ...(stage
        ? { stageId: stage.id }
        : args.no_stage
          ? { stageId: null }
          : {}),
      ...(args.position !== undefined ? { index: args.position } : {}),
    },
    ACTOR,
  );
  return { moved: summary(ctx, t.id) };
}

/** Move a task (and its subtasks) to the trash. */
export function deleteTask(
  ctx: ToolContext,
  args: { task: string; in_project?: string },
) {
  const t = findTask(ctx.store, args.task, args.in_project, false);
  ctx.store.deleteTask(t.id, ACTOR);
  return {
    trashed: { id: t.id, title: t.title, subtasks: t.subtaskCount },
    note: `In the trash for ${TRASH_DAYS} days: restore_task brings it back, then it is deleted for good.`,
  };
}

/** Bring a task (and the subtasks trashed with it) back from the trash. */
export function restoreTask(ctx: ToolContext, args: { task: string }) {
  let id: ID;
  try {
    id = findTrashed(ctx.store, args.task).task.id;
  } catch (err) {
    // Not a trash entry by that name. An id the store knows (a live task, a
    // subtask whose parent is in the trash) gets the store's own reason.
    if (!(err instanceof ToolError)) throw err;
    try {
      ctx.store.restoreTask(args.task, ACTOR);
    } catch (storeErr) {
      if (storeErr instanceof StoreError && storeErr.code !== "not_found")
        throw storeErr;
      throw err;
    }
    id = args.task;
    return { restored: summary(ctx, id) };
  }
  ctx.store.restoreTask(id, ACTOR);
  return { restored: summary(ctx, id) };
}

export function addPeople(
  ctx: ToolContext,
  args: { task: string; in_project?: string; people: string[] },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  ctx.store.addPeople(t.id, { handles: args.people }, ACTOR);
  return { updated: summary(ctx, t.id) };
}

export function removePeople(
  ctx: ToolContext,
  args: { task: string; in_project?: string; people: string[] },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  for (const ref of args.people) {
    const p = findPerson(ctx.store, ref);
    if (!t.personIds.includes(p.id))
      throw new ToolError(`@${p.handle} is not on "${t.title}".`);
    ctx.store.removePerson(t.id, p.id, ACTOR);
  }
  return { updated: summary(ctx, t.id) };
}

export function addAttachment(
  ctx: ToolContext,
  args: {
    task?: string;
    in_project?: string;
    project?: string;
    link: string;
    title?: string;
  },
) {
  if (!args.task === !args.project)
    throw new ToolError("Give task or project (not both).");
  const input = {
    text: args.link,
    ...(args.title ? { title: args.title } : {}),
  };
  if (args.task) {
    const t = findTask(ctx.store, args.task, args.in_project);
    const att = ctx.store.addTaskAttachment(t.id, input, ACTOR);
    return { added: link(att), task: summary(ctx, t.id) };
  }
  const p = findProject(ctx.store, args.project!);
  const att = ctx.store.addProjectLink(p.id, input, ACTOR);
  return { added: link(att), project: p.name };
}

export function removeAttachment(
  ctx: ToolContext,
  args: { attachment: string },
) {
  ctx.store.removeAttachment(args.attachment, ACTOR);
  return { removed: args.attachment };
}

/**
 * Store a Jira ticket's status on the links to it: on one task, one project,
 * or (neither given) every task and project that links the ticket.
 */
export function setJiraStatus(
  ctx: ToolContext,
  args: {
    key: string;
    status: string;
    task?: string;
    in_project?: string;
    project?: string;
  },
) {
  if (args.task && args.project)
    throw new ToolError("Give task or project, not both.");
  const detected = detectAttachment(args.key.trim().toUpperCase());
  const fromUrl = detectAttachment(args.key.trim());
  const key =
    detected?.kind === "jira"
      ? detected.key
      : fromUrl?.kind === "jira"
        ? fromUrl.key
        : null;
  if (!key)
    throw new ToolError(
      `"${args.key}" is not a Jira key (ABC-123) or a Jira browse URL.`,
    );
  let ids: ID[];
  let where: string;
  if (args.task) {
    const t = findTask(ctx.store, args.task, args.in_project);
    ids = t.attachments
      .filter((a) => a.kind === "jira" && a.key === key)
      .map((a) => a.id);
    where = `"${t.title}"`;
  } else if (args.project) {
    const p = findProject(ctx.store, args.project);
    ids = p.links
      .filter((a) => a.kind === "jira" && a.key === key)
      .map((a) => a.id);
    where = `project ${p.name}`;
  } else {
    ids = ctx.store.jiraLinks({ key, includeClosed: true }).map((a) => a.id);
    where = "any task or project";
  }
  if (!ids.length)
    throw new ToolError(
      `${key} is not linked from ${where}. Attach it first with add_attachment.`,
    );
  const updated = ctx.store.setAttachmentStatuses(ids, args.status, ACTOR);
  const l = lookup(ctx.store);
  return {
    key,
    jiraStatus: updated[0].status || null,
    updated: updated.map((a) =>
      a.taskId
        ? {
            attachment: a.id,
            taskId: a.taskId,
            task: ctx.store.taskView(a.taskId).title,
            ...(ctx.store.taskView(a.taskId).jiraDoneSuggested
              ? { jiraDoneSuggested: true }
              : {}),
          }
        : {
            attachment: a.id,
            project: l.project(a.projectId ?? "")?.name ?? a.projectId,
          },
    ),
  };
}

/** Hide a task's "Jira done - Complete" suggestion (store jiraDone.ts). */
export function dismissJiraDone(
  ctx: ToolContext,
  args: { task: string; in_project?: string },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  ctx.store.dismissJiraDone(t.id, ACTOR);
  return { dismissed: summary(ctx, t.id) };
}

/** The task's blockers and the tasks it blocks, after a change. */
function blockerState(ctx: ToolContext, id: ID) {
  const d = ctx.store.getTask(id);
  return {
    task: taskSummary(d.task, lookup(ctx.store)),
    blockedBy: d.blockedBy.map(taskRef),
    blocking: d.blocking.map(taskRef),
  };
}

export function addBlocker(
  ctx: ToolContext,
  args: {
    task: string;
    in_project?: string;
    blocked_by: string;
    blocked_by_project?: string;
  },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  const b = findTask(ctx.store, args.blocked_by, args.blocked_by_project);
  const had = ctx.store.getTask(t.id).blockedBy.some((x) => x.id === b.id);
  ctx.store.addBlocker(t.id, b.id, ACTOR);
  return {
    ...(had
      ? { note: `"${t.title}" was already blocked by "${b.title}".` }
      : {}),
    ...blockerState(ctx, t.id),
  };
}

export function removeBlocker(
  ctx: ToolContext,
  args: {
    task: string;
    in_project?: string;
    blocked_by: string;
    blocked_by_project?: string;
  },
) {
  const t = findTask(ctx.store, args.task, args.in_project, false);
  const linked = ctx.store.getTask(t.id).blockedBy;
  // Look among this task's own blockers first (closed ones count too), so a
  // title shared with an unrelated task is not ambiguous.
  const ref = args.blocked_by;
  const prefix = idPrefix(ref);
  const own = linked.filter(
    (x) =>
      x.id === ref ||
      (prefix !== null && idStartsWith(x.id, prefix)) ||
      normName(x.title) === normName(ref),
  );
  const b =
    own.length === 1
      ? own[0]
      : findTask(ctx.store, ref, args.blocked_by_project, false);
  if (!linked.some((x) => x.id === b.id))
    throw new ToolError(
      `"${t.title}" is not blocked by "${b.title}".${
        linked.length
          ? ` Its blockers: ${linked.map((x) => `${x.id} ("${x.title}")`).join(", ")}.`
          : " It has no blockers."
      }`,
    );
  ctx.store.removeBlocker(t.id, b.id, ACTOR);
  return blockerState(ctx, t.id);
}

export function addComment(
  ctx: ToolContext,
  args: { task: string; in_project?: string; text: string },
) {
  const t = findTask(ctx.store, args.task, args.in_project);
  const c = ctx.store.addComment(t.id, args.text, ACTOR);
  return {
    comment: { id: c.id, at: c.createdAt, text: c.text },
    task: { id: t.id, title: t.title },
  };
}

export function createProject(
  ctx: ToolContext,
  args: {
    name: string;
    stages?: string[];
    color?: string;
    emoji?: string;
    description?: string;
    status?: ProjectStatus;
  },
) {
  const p = ctx.store.createProject(
    {
      name: args.name,
      stages: args.stages,
      color: args.color,
      emoji: args.emoji,
      description: args.description,
      status: args.status,
    },
    ACTOR,
  );
  return { created: projectSummary(p) };
}

export function updateProject(
  ctx: ToolContext,
  args: {
    project: string;
    name?: string;
    status?: ProjectStatus;
    color?: string;
    emoji?: string;
    description?: string;
    add_stages?: string[];
    stage_dates?: StageDatesArg[];
  },
) {
  const p = findProject(ctx.store, args.project);
  const patch = {
    ...(args.name !== undefined ? { name: args.name } : {}),
    ...(args.status !== undefined ? { status: args.status } : {}),
    ...(args.color !== undefined ? { color: args.color } : {}),
    ...(args.emoji !== undefined ? { emoji: args.emoji } : {}),
    ...(args.description !== undefined
      ? { description: args.description }
      : {}),
  };
  if (
    Object.keys(patch).length === 0 &&
    !args.add_stages?.length &&
    !args.stage_dates?.length
  ) {
    throw new ToolError("Nothing to change.");
  }
  // Check every stage date before changing anything.
  const known = [...p.stages.map((s) => s.name), ...(args.add_stages ?? [])];
  for (const d of args.stage_dates ?? []) {
    if (d.start_date === undefined && d.end_date === undefined)
      throw new ToolError(
        `stage_dates for "${d.stage}" needs start_date or end_date.`,
      );
    for (const v of [d.start_date, d.end_date]) {
      if (v && !isIsoDate(v))
        throw new ToolError(
          `Stage dates must be YYYY-MM-DD, or "" to clear, not "${v}".`,
        );
    }
    const isNew =
      !p.stages.some((s) => s.id === d.stage) &&
      !p.stages.some((s) => normName(s.name) === normName(d.stage)) &&
      known.some((n) => normName(n) === normName(d.stage));
    const current = isNew ? null : findStage(p, d.stage);
    const pick = (v: string | undefined, was: string | null | undefined) =>
      v === undefined ? (was ?? null) : v || null;
    const problem = checkStageDates(
      pick(d.start_date, current?.startDate),
      pick(d.end_date, current?.endDate),
    );
    if (problem) throw new ToolError(`Stage "${d.stage}": ${problem}`);
  }
  if (Object.keys(patch).length) ctx.store.updateProject(p.id, patch, ACTOR);
  for (const name of args.add_stages ?? [])
    ctx.store.createStage(p.id, { name }, ACTOR);
  if (args.stage_dates?.length) {
    const fresh = ctx.store.getProject(p.id);
    for (const d of args.stage_dates) {
      const stage = findStage(fresh, d.stage);
      ctx.store.updateStage(
        stage.id,
        {
          ...(d.start_date !== undefined
            ? { startDate: d.start_date || null }
            : {}),
          ...(d.end_date !== undefined ? { endDate: d.end_date || null } : {}),
        },
        ACTOR,
      );
    }
  }
  const after = ctx.store.getProject(p.id);
  return {
    updated: projectSummary(after),
    ...(args.stage_dates?.length
      ? {
          stages: after.stages.map((s) => ({
            name: s.name,
            startDate: s.startDate,
            endDate: s.endDate,
          })),
        }
      : {}),
  };
}

/** One entry of update_project's `stage_dates`: "" clears a date. */
export interface StageDatesArg {
  stage: string;
  start_date?: string;
  end_date?: string;
}

export function applyTemplate(
  ctx: ToolContext,
  args: {
    template: string;
    project: string;
    stage?: string;
    anchor_date: string;
  },
) {
  const tpl = findTemplate(ctx.store, args.template);
  const project = findProject(ctx.store, args.project);
  const stage = args.stage ? findStage(project, args.stage) : undefined;
  const res = ctx.store.applyTemplate(
    tpl.id,
    {
      projectId: project.id,
      stageId: stage?.id ?? null,
      anchorDate: args.anchor_date,
    },
    ACTOR,
  );
  const l = lookup(ctx.store);
  return {
    project: project.name,
    created: res.taskIds.length,
    tasks: res.taskIds
      .slice(0, 50)
      .map((id) => taskSummary(ctx.store.taskView(id), l)),
  };
}

export function createProjectFromTemplate(
  ctx: ToolContext,
  args: {
    template: string;
    anchor_date: string;
    name?: string;
    emoji?: string;
    color?: string;
  },
) {
  const tpl = findTemplate(ctx.store, args.template);
  const res = ctx.store.createProjectFromTemplate(
    tpl.id,
    {
      anchorDate: args.anchor_date,
      name: args.name,
      emoji: args.emoji,
      color: args.color,
    },
    ACTOR,
  );
  return {
    created: projectSummary(ctx.store.getProject(res.projectId)),
    tasks: res.taskIds.length,
  };
}

export function saveTemplateFromProject(
  ctx: ToolContext,
  args: {
    project: string;
    name: string;
    anchor_date: string;
    stage?: string;
    description?: string;
    include_done?: boolean;
  },
) {
  const project = findProject(ctx.store, args.project);
  const stage = args.stage ? findStage(project, args.stage) : undefined;
  const t = ctx.store.saveTemplateFromProject(
    project.id,
    {
      name: args.name,
      anchorDate: args.anchor_date,
      stageId: stage?.id ?? null,
      description: args.description,
      includeDone: args.include_done,
    },
    ACTOR,
  );
  return {
    saved: { id: t.id, name: t.name, kind: t.kind, stages: t.stages.length },
  };
}

export function createChecklist(
  ctx: ToolContext,
  args: {
    name: string;
    items?: { title: string; notes?: string }[];
    from_task?: string;
    in_project?: string;
  },
) {
  if (!args.items === !args.from_task)
    throw new ToolError(
      "Give either items or from_task (save that task's subtasks), not both.",
    );
  const c = args.from_task
    ? ctx.store.saveChecklistFromTask(
        findTask(ctx.store, args.from_task, args.in_project).id,
        { name: args.name },
        ACTOR,
      )
    : ctx.store.createChecklist(
        { name: args.name, items: args.items ?? [] },
        ACTOR,
      );
  return { created: { id: c.id, name: c.name, items: c.items } };
}

export function applyChecklist(
  ctx: ToolContext,
  args: { checklist: string; task: string; in_project?: string },
) {
  const c = findChecklist(ctx.store, args.checklist);
  const t = findTask(ctx.store, args.task, args.in_project);
  const res = ctx.store.applyChecklist(c.id, t.id, ACTOR);
  const l = lookup(ctx.store);
  return {
    task: taskRef(ctx.store.taskView(t.id)),
    added: res.taskIds.map((id) => taskSummary(ctx.store.taskView(id), l)),
    skipped: res.skipped,
  };
}

export function addTalkingPoint(
  ctx: ToolContext,
  args: { person: string; text?: string; task?: string; in_project?: string },
) {
  if (!args.text?.trim() && !args.task)
    throw new ToolError("Give the text, a task, or both.");
  const person = findPerson(ctx.store, args.person);
  const task = args.task
    ? findTask(ctx.store, args.task, args.in_project)
    : null;
  const p = ctx.store.addTalkingPoint(
    person.id,
    {
      ...(args.text?.trim() ? { text: args.text } : {}),
      ...(task ? { taskId: task.id } : {}),
    },
    ACTOR,
  );
  const list = ctx.store.talkingPoints(person.id);
  return {
    added: talkingPointSummary(
      list.open.find((x) => x.id === p.id) ?? { ...p, task: null },
    ),
    person: { id: person.id, name: person.name },
    openPoints: list.open.length,
  };
}

export function completeTalkingPoint(
  ctx: ToolContext,
  args: { point: string; person?: string; done?: boolean },
) {
  const point = findTalkingPoint(ctx.store, args.point, args.person);
  const p = ctx.store.updateTalkingPoint(
    point.id,
    { done: args.done ?? true },
    ACTOR,
  );
  const list = ctx.store.talkingPoints(p.personId);
  return {
    point: { id: p.id, text: p.text, done: p.done, discussedAt: p.doneAt },
    openPoints: list.open.map(talkingPointSummary),
  };
}

export function upsertPerson(
  ctx: ToolContext,
  args: {
    person?: string;
    name?: string;
    handle?: string;
    slack_handle?: string;
    email?: string;
    note?: string;
  },
) {
  const fields = {
    ...(args.name !== undefined ? { name: args.name } : {}),
    ...(args.handle !== undefined ? { handle: args.handle } : {}),
    ...(args.slack_handle !== undefined
      ? { slackHandle: args.slack_handle }
      : {}),
    ...(args.email !== undefined ? { email: args.email } : {}),
    ...(args.note !== undefined ? { note: args.note } : {}),
  };
  if (args.person) {
    const p = findPerson(ctx.store, args.person);
    ctx.store.updatePerson(p.id, fields, ACTOR);
    const view = ctx.store.listPeople().find((x) => x.id === p.id)!;
    return { updated: personSummary(view) };
  }
  if (!args.name)
    throw new ToolError(
      "A new person needs a name (or pass person to update one).",
    );
  const p = ctx.store.createPerson({ ...fields, name: args.name }, ACTOR);
  return {
    created: personSummary(ctx.store.listPeople().find((x) => x.id === p.id)!),
  };
}

export function importMarkdown(
  ctx: ToolContext,
  args: { markdown: string; dry_run?: boolean },
) {
  const report = ctx.store.importMarkdown(args.markdown, {
    dryRun: args.dry_run ?? true,
    actor: ACTOR,
  });
  return {
    ...report,
    ...(report.dryRun
      ? {
          note: "Dry run: nothing was written. Call again with dry_run false to import.",
        }
      : {}),
  };
}
