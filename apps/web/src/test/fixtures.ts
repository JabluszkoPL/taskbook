/**
 * Synthetic data for web tests: never real projects, people or doc content.
 */
import type {
  Bootstrap,
  PersonView,
  ProjectView,
  TaskDetail,
  TaskView,
} from "@taskbook/contracts";
import {
  DEFAULT_SETTINGS,
  type Stage,
  type StageReadiness,
} from "@taskbook/core";

export const TODAY = "2026-12-14";
const AT = "2026-12-01T10:00:00.000Z";

export function stage(
  id: string,
  projectId: string,
  name: string,
  sortOrder = 0,
  over: Partial<Stage> = {},
): Stage {
  return {
    id,
    projectId,
    name,
    note: "",
    sortOrder,
    startDate: null,
    endDate: null,
    ...over,
  };
}

export function project(
  over: Partial<ProjectView> & { id: string; name: string },
): ProjectView {
  return {
    color: "",
    emoji: "",
    description: "",
    status: "active",
    isInbox: false,
    sortOrder: 1,
    createdAt: AT,
    updatedAt: AT,
    stages: [],
    links: [],
    counts: {
      total: 0,
      open: 0,
      overdue: 0,
      dueToday: 0,
      someday: 0,
      done: 0,
    },
    nextDue: null,
    currentStageId: null,
    readiness: [],
    health: null,
    ...over,
  };
}

/** A stage's readiness: nothing to count unless `over` says otherwise. */
export function readiness(
  stageId: string,
  over: Partial<StageReadiness> = {},
): StageReadiness {
  return {
    stageId,
    done: 0,
    open: 0,
    total: 0,
    percent: null,
    end: null,
    warnings: [],
    ...over,
  };
}

export function person(
  over: Partial<PersonView> & { id: string; name: string; handle: string },
): PersonView {
  return {
    slackHandle: "",
    email: "",
    note: "",
    createdAt: AT,
    updatedAt: AT,
    openTaskCount: 0,
    openPointCount: 0,
    ...over,
  };
}

export function task(
  over: Partial<TaskView> & { id: string; title: string },
): TaskView {
  return {
    projectId: "inbox",
    stageId: null,
    parentId: null,
    notes: "",
    draft: "",
    starred: false,
    status: "todo",
    waitingOn: null,
    waitingSince: null,
    someday: false,
    // Out of every view's range unless a test sets one.
    dueDate: "2027-06-30",
    dueTime: null,
    reminderAt: null,
    recurrence: null,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
    completedAt: null,
    personIds: [],
    attachments: [],
    subtaskCount: 0,
    subtaskDoneCount: 0,
    commentCount: 0,
    previous: null,
    openBlockers: [],
    jiraDoneSuggested: false,
    ...over,
  };
}

export const INBOX = project({
  id: "inbox",
  name: "Inbox",
  isInbox: true,
  sortOrder: 0,
});
export const ALPHA = project({
  id: "alpha",
  name: "Alpha Launch",
  emoji: "🚀",
  stages: [
    stage("s-pre", "alpha", "Pre-production", 0),
    stage("s-beta", "alpha", "Beta", 1),
  ],
  counts: {
    total: 3,
    open: 3,
    overdue: 1,
    dueToday: 0,
    someday: 0,
    done: 0,
  },
});
export const JESS = person({ id: "p-jess", name: "Jess", handle: "jess" });
export const MAYA = person({ id: "p-maya", name: "Maya", handle: "maya" });

export function bootstrap(over: Partial<Bootstrap> = {}): Bootstrap {
  return {
    version: "0.1.0",
    today: TODAY,
    doneToday: 0,
    projects: [INBOX, ALPHA],
    people: [JESS, MAYA],
    templates: [],
    settings: structuredClone(DEFAULT_SETTINGS),
    unreadNotifications: 0,
    ...over,
  };
}

export function detail(
  t: TaskView,
  over: Partial<TaskDetail> = {},
): TaskDetail {
  const p = [INBOX, ALPHA].find((x) => x.id === t.projectId) ?? INBOX;
  return {
    task: t,
    project: p,
    stage: p.stages.find((s) => s.id === t.stageId) ?? null,
    parent: null,
    subtasks: [],
    people: [],
    comments: [],
    history: [],
    blockedBy: [],
    blocking: [],
    focusedSeconds: 0,
    ...over,
  };
}
