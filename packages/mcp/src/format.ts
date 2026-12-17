/**
 * Compact JSON for tool results: ids, titles, dates, status, project, people
 * and links - what a model needs to answer and to make the next call,
 * without the noise of every stored field.
 */
import type {
  PersonView,
  ProjectView,
  SimilarTask,
  TalkingPointView,
  TaskView,
} from "@taskbook/contracts";
import {
  attachmentHref,
  attachmentLabel,
  describeRecurrence,
  healthLabel,
  quietText,
  stageWarningText,
  type Attachment,
  type ProjectHealth,
  type HistoryEvent,
  type Project,
  type Stage,
  type TaskRef,
  type StageReadiness,
  type StageSpan,
  type Template,
} from "@taskbook/core";
import type { Store } from "@taskbook/store";

export interface Lookup {
  /** A project with its stages (no counts, readiness or health). */
  project(id: string): (Project & { stages: Stage[] }) | undefined;
  person(id: string): PersonView | undefined;
}

export function lookup(store: Store): Lookup {
  const projects = new Map(store.projectsWithStages().map((p) => [p.id, p]));
  const people = new Map(store.listPeople().map((p) => [p.id, p]));
  return {
    project: (id) => projects.get(id),
    person: (id) => people.get(id),
  };
}

/**
 * An attachment. Jira ones carry their `key` and, once set, the ticket's
 * `jiraStatus` (copied in from Jira by set_jira_status) and when it was set.
 */
export function link(a: Attachment) {
  return {
    id: a.id,
    kind: a.kind,
    label: attachmentLabel(a),
    ...(attachmentHref(a) ? { url: attachmentHref(a) } : {}),
    ...(a.quote ? { quote: a.quote } : {}),
    ...(a.kind === "jira" ? { key: a.key } : {}),
    ...(a.kind === "jira" && a.status
      ? { jiraStatus: a.status, jiraStatusSetAt: a.statusUpdatedAt }
      : {}),
  };
}

export function taskSummary(t: TaskView, l: Lookup) {
  const project = l.project(t.projectId);
  const stage = t.stageId
    ? project?.stages.find((s) => s.id === t.stageId)
    : undefined;
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    ...(t.starred ? { starred: true } : {}),
    due: t.dueDate
      ? t.dueTime
        ? `${t.dueDate} ${t.dueTime}`
        : t.dueDate
      : null,
    project: project?.name ?? t.projectId,
    ...(stage ? { stage: stage.name } : {}),
    ...(t.personIds.length
      ? { people: t.personIds.map((id) => `@${l.person(id)?.handle ?? id}`) }
      : {}),
    ...(t.attachments.length ? { links: t.attachments.map(link) } : {}),
    ...(t.waitingOn
      ? { waitingOn: `@${l.person(t.waitingOn)?.handle ?? t.waitingOn}` }
      : {}),
    ...(t.waitingSince ? { waitingSince: t.waitingSince } : {}),
    ...(t.someday ? { someday: true } : {}),
    ...(t.parentId ? { parentId: t.parentId } : {}),
    ...(t.subtaskCount
      ? { subtasks: `${t.subtaskDoneCount}/${t.subtaskCount} done` }
      : {}),
    ...(t.reminderAt ? { reminder: t.reminderAt.replace("T", " ") } : {}),
    ...(t.recurrence ? { repeats: describeRecurrence(t.recurrence) } : {}),
    ...(t.recurrence && t.previous
      ? { lastDone: t.previous.dueDate ?? t.previous.completedAt }
      : {}),
    ...(t.commentCount ? { comments: t.commentCount } : {}),
    ...(t.openBlockers.length
      ? { blocked: true, openBlockers: t.openBlockers.map(taskRef) }
      : {}),
    ...(t.jiraDoneSuggested ? { jiraDoneSuggested: true } : {}),
  };
}

/** An open task that looks like one being added (a duplicate warning). */
export function similarSummary(t: SimilarTask, l: Lookup) {
  return {
    id: t.id,
    title: t.title,
    project: l.project(t.projectId)?.name ?? t.projectId,
    due: t.dueTime ? `${t.dueDate} ${t.dueTime}` : t.dueDate,
    ...(t.repeats ? { repeats: true } : {}),
    ...(t.someday ? { someday: true } : {}),
    because:
      t.reason === "jira"
        ? "same Jira ticket"
        : t.reason === "link"
          ? "same link"
          : "similar title",
  };
}

/** Another task named from a task (a blocker, a task it blocks). */
export function taskRef(r: TaskRef) {
  return { id: r.id, title: r.title, status: r.status };
}

/**
 * A stage span for a model: the days and where they come from - `dates`
 * (the stage's own start and end), `tasks` (its tasks' due dates) or
 * `dates and tasks` (one own date, the other end from tasks).
 */
export function spanSummary(span: StageSpan | null) {
  if (!span) return null;
  return {
    start: span.start,
    end: span.end,
    from:
      !span.startDerived && !span.endDerived
        ? "dates"
        : span.startDerived && span.endDerived
          ? "tasks"
          : "dates and tasks",
  };
}

/**
 * A stage's readiness for a model: top-level tasks done / open, the percent
 * done (null with nothing to count) and its warnings, each with the open
 * tasks behind it.
 */
export function readinessSummary(r: StageReadiness) {
  return {
    percent: r.percent,
    done: r.done,
    open: r.open,
    ...(r.warnings.length
      ? {
          warnings: r.warnings.map((w) => ({
            kind: w.kind,
            text: stageWarningText(w),
            tasks: w.tasks.map((t) => ({
              id: t.id,
              title: t.title,
              due: t.dueDate,
            })),
          })),
        }
      : {}),
  };
}

export function projectSummary(p: ProjectView) {
  const current = p.stages.find((s) => s.id === p.currentStageId);
  const dated = p.stages.filter((s) => s.startDate || s.endDate);
  return {
    id: p.id,
    name: p.name,
    status: p.status,
    ...(p.emoji ? { emoji: p.emoji } : {}),
    ...(p.isInbox ? { inbox: true } : {}),
    stages: p.stages.map((s) => s.name),
    ...(dated.length
      ? {
          stageDates: dated.map((s) => ({
            stage: s.name,
            start: s.startDate,
            end: s.endDate,
          })),
        }
      : {}),
    ...(current ? { currentStage: current.name } : {}),
    ...(p.health ? { health: healthSummaryJson(p.health) } : {}),
    ...stageReadinessLines(p),
    open: p.counts.open,
    overdue: p.counts.overdue,
    dueToday: p.counts.dueToday,
    ...(p.counts.someday ? { someday: p.counts.someday } : {}),
    done: p.counts.done,
    nextDue: p.nextDue
      ? {
          task: p.nextDue.title,
          taskId: p.nextDue.taskId,
          due: p.nextDue.dueDate,
        }
      : null,
    ...(p.links.length ? { links: p.links.map(link) } : {}),
  };
}

/**
 * A project's health for a model: the level ("On track", "At risk", "Off
 * track"), the reasons as lines and the quiet note. With `withTasks`, each
 * reason also lists its tasks.
 */
export function healthSummaryJson(h: ProjectHealth, withTasks = false) {
  return {
    level: healthLabel(h.level),
    ...(h.reasons.length
      ? {
          reasons: withTasks
            ? h.reasons.map((r) => ({
                text: r.text,
                severity: healthLabel(r.level),
                tasks: r.tasks.map((t) => ({
                  id: t.id,
                  title: t.title,
                  due: t.dueDate,
                })),
              }))
            : h.reasons.map((r) => r.text),
        }
      : {}),
    ...(h.quietDays !== null ? { quiet: quietText(h.quietDays) } : {}),
  };
}

/**
 * Per stage with tasks to count: its percent done and warning lines, as
 * `stageReadiness` (left out when no stage has any).
 */
function stageReadinessLines(p: ProjectView) {
  const names = new Map(p.stages.map((s) => [s.id, s.name]));
  const lines = p.readiness
    .filter((r) => r.total > 0)
    .map((r) => ({
      stage: names.get(r.stageId) ?? r.stageId,
      percent: r.percent,
      done: r.done,
      open: r.open,
      ...(r.warnings.length
        ? { warnings: r.warnings.map(stageWarningText) }
        : {}),
    }));
  return lines.length ? { stageReadiness: lines } : {};
}

export function historyLine(e: HistoryEvent) {
  return {
    at: e.at,
    actor: e.actor,
    kind: e.kind,
    summary: e.summary,
    ...(e.taskId ? { taskId: e.taskId } : {}),
    ...(e.projectId ? { projectId: e.projectId } : {}),
  };
}

export function personSummary(p: PersonView) {
  return {
    id: p.id,
    name: p.name,
    handle: `@${p.handle}`,
    ...(p.slackHandle ? { slack: `@${p.slackHandle}` } : {}),
    ...(p.email ? { email: p.email } : {}),
    ...(p.note ? { note: p.note } : {}),
    openTasks: p.openTaskCount,
    ...(p.openPointCount ? { openTalkingPoints: p.openPointCount } : {}),
  };
}

/** A 1:1 talking point for a model. */
export function talkingPointSummary(p: TalkingPointView) {
  return {
    id: p.id,
    text: p.text,
    ...(p.task ? { task: taskRef(p.task) } : {}),
    ...(p.done ? { discussedAt: p.doneAt } : {}),
  };
}

export function templateDetail(t: Template) {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    description: t.description,
    stages: t.stages.map((s) => ({
      name: s.name || "(no stage)",
      ...(s.note ? { note: s.note } : {}),
      tasks: s.tasks.map((b) => ({
        title: b.title,
        ...(b.starred ? { starred: true } : {}),
        ...(b.offsetDays !== undefined && b.offsetDays !== null
          ? { offsetDays: b.offsetDays }
          : {}),
        ...(b.weekend && b.weekend !== "keep" ? { weekend: b.weekend } : {}),
        ...(b.time ? { time: b.time } : {}),
        ...(b.people?.length ? { people: b.people.map((h) => `@${h}`) } : {}),
        ...(b.subtasks?.length
          ? { subtasks: b.subtasks.map((s) => s.title) }
          : {}),
      })),
    })),
  };
}
