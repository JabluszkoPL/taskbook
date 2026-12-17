/**
 * Templates: stages of task blueprints whose due dates are offsets from an
 * anchor date.
 *
 *  - {@link instantiateTemplate} turns a template and an anchor date into
 *    dated stages and tasks (the store gives them ids and writes them).
 *  - {@link templateFromProject} goes the other way: offsets of an existing
 *    project's (or one stage's) tasks from a chosen anchor.
 *
 * A template stage with an empty name holds tasks that belong to no stage.
 */
import {
  addDays,
  diffDays,
  isClockTime,
  skipWeekendBackward,
  skipWeekendForward,
} from "./dates";
import { isAllowedUrl, normalizeAttachment } from "./links";
import { normalizeHandle } from "./mentions";
import type {
  AttachmentData,
  ClockTime,
  IsoDate,
  TaskBlueprint,
  Template,
  TemplateKind,
  TemplateStage,
  WeekendRule,
} from "./types";

export interface PlannedTask {
  title: string;
  notes: string;
  draft: string;
  starred: boolean;
  dueDate: IsoDate | null;
  dueTime: ClockTime | null;
  /** Handles, without `@`. */
  people: string[];
  attachments: AttachmentData[];
  subtasks: PlannedTask[];
}

export interface PlannedStage {
  /** "" = tasks without a stage. */
  name: string;
  note: string;
  tasks: PlannedTask[];
}

export function applyWeekendRule(
  date: IsoDate,
  rule: WeekendRule | undefined,
): IsoDate {
  if (rule === "friday") return skipWeekendBackward(date);
  if (rule === "monday") return skipWeekendForward(date);
  return date;
}

export function blueprintDue(
  bp: TaskBlueprint,
  anchor: IsoDate,
): IsoDate | null {
  if (bp.offsetDays === undefined || bp.offsetDays === null) return null;
  return applyWeekendRule(addDays(anchor, bp.offsetDays), bp.weekend);
}

function planTask(
  bp: TaskBlueprint,
  anchor: IsoDate,
  depth: number,
): PlannedTask {
  const dueDate = blueprintDue(bp, anchor);
  return {
    title: bp.title.trim(),
    notes: bp.notes ?? "",
    draft: bp.draft ?? "",
    starred: bp.starred === true,
    dueDate,
    dueTime: dueDate && bp.time && isClockTime(bp.time) ? bp.time : null,
    people: [
      ...new Set((bp.people ?? []).map(normalizeHandle).filter(Boolean)),
    ],
    attachments: (bp.attachments ?? [])
      .map((a) => normalizeAttachment(a))
      .filter((a): a is AttachmentData => a !== null),
    subtasks:
      depth === 0 ? (bp.subtasks ?? []).map((s) => planTask(s, anchor, 1)) : [],
  };
}

/** Dated stages and tasks for a template anchored at `anchor`. */
export function instantiateTemplate(
  template: { stages: readonly TemplateStage[] },
  anchor: IsoDate,
): PlannedStage[] {
  return template.stages.map((stage) => ({
    name: stage.name.trim(),
    note: stage.note ?? "",
    tasks: stage.tasks.map((bp) => planTask(bp, anchor, 0)),
  }));
}

/** A task as {@link templateFromProject} reads it. */
export interface SourceTask {
  title: string;
  notes: string;
  /** Absent = none (older callers). */
  draft?: string;
  /** Absent = not starred (older callers). */
  starred?: boolean;
  dueDate: IsoDate | null;
  dueTime: ClockTime | null;
  people: string[];
  attachments: AttachmentData[];
  subtasks?: SourceTask[];
}

export interface SourceStage {
  name: string;
  note: string;
  tasks: SourceTask[];
}

function blueprintOf(
  task: SourceTask,
  anchor: IsoDate,
  depth: number,
): TaskBlueprint {
  const bp: TaskBlueprint = { title: task.title };
  if (task.notes) bp.notes = task.notes;
  if (task.draft) bp.draft = task.draft;
  if (task.starred) bp.starred = true;
  if (task.dueDate) {
    bp.offsetDays = diffDays(anchor, task.dueDate);
    bp.weekend = "keep";
    if (task.dueTime) bp.time = task.dueTime;
  }
  if (task.people.length) bp.people = [...task.people];
  if (task.attachments.length) {
    // Keep only what describes the attachment, not where it hung.
    bp.attachments = task.attachments.map((a) => ({
      kind: a.kind,
      url: a.url,
      title: a.title,
      channel: a.channel,
      author: a.author,
      quote: a.quote,
      key: a.key,
    }));
  }
  if (depth === 0 && task.subtasks?.length) {
    bp.subtasks = task.subtasks.map((s) => blueprintOf(s, anchor, 1));
  }
  return bp;
}

/** A template (without id and timestamps) from a project's or stage's tasks. */
export function templateFromProject(input: {
  name: string;
  description?: string;
  kind: TemplateKind;
  anchor: IsoDate;
  stages: readonly SourceStage[];
}): Omit<Template, "id" | "createdAt" | "updatedAt"> {
  return {
    name: input.name.trim(),
    description: input.description ?? "",
    kind: input.kind,
    stages: input.stages.map((s) => ({
      name: s.name,
      ...(s.note ? { note: s.note } : {}),
      tasks: s.tasks.map((t) => blueprintOf(t, input.anchor, 0)),
    })),
  };
}

/* ------------------------------- validation ------------------------------ */

function checkBlueprint(
  v: unknown,
  path: string,
  depth: number,
): string | null {
  if (typeof v !== "object" || v === null) return `${path} must be an object.`;
  const b = v as Record<string, unknown>;
  if (typeof b.title !== "string" || !b.title.trim())
    return `${path}.title is required.`;
  if (b.notes !== undefined && typeof b.notes !== "string")
    return `${path}.notes must be text.`;
  if (b.draft !== undefined && typeof b.draft !== "string")
    return `${path}.draft must be text.`;
  if (b.starred !== undefined && typeof b.starred !== "boolean")
    return `${path}.starred must be true or false.`;
  if (
    b.offsetDays !== undefined &&
    b.offsetDays !== null &&
    !(
      Number.isInteger(b.offsetDays) && Math.abs(b.offsetDays as number) <= 3650
    )
  ) {
    return `${path}.offsetDays must be a whole number of days.`;
  }
  if (
    b.weekend !== undefined &&
    !["keep", "friday", "monday"].includes(b.weekend as string)
  ) {
    return `${path}.weekend must be keep, friday or monday.`;
  }
  if (b.time !== undefined && b.time !== null && !isClockTime(b.time)) {
    return `${path}.time must be HH:MM.`;
  }
  if (
    b.people !== undefined &&
    !(Array.isArray(b.people) && b.people.every((p) => typeof p === "string"))
  ) {
    return `${path}.people must be a list of handles.`;
  }
  if (b.attachments !== undefined) {
    if (!Array.isArray(b.attachments))
      return `${path}.attachments must be a list.`;
    for (let i = 0; i < b.attachments.length; i++) {
      const a = b.attachments[i] as unknown;
      const at = `${path}.attachments[${i}]`;
      if (typeof a !== "object" || a === null || Array.isArray(a)) {
        return `${at} must be an object such as {"url": "https://..."}.`;
      }
      const url = (a as Record<string, unknown>).url;
      if (
        url !== undefined &&
        (typeof url !== "string" || (url !== "" && !isAllowedUrl(url)))
      ) {
        return `${at}.url must be an http, https, mailto or slack URL.`;
      }
      if (!normalizeAttachment(a as Partial<AttachmentData>)) {
        return `${at} needs a url, a Jira key or a #channel.`;
      }
    }
  }
  if (b.subtasks !== undefined) {
    if (!Array.isArray(b.subtasks)) return `${path}.subtasks must be a list.`;
    if (depth > 0 && b.subtasks.length)
      return `${path}: subtasks can't have subtasks.`;
    for (let i = 0; i < b.subtasks.length; i++) {
      const err = checkBlueprint(
        b.subtasks[i],
        `${path}.subtasks[${i}]`,
        depth + 1,
      );
      if (err) return err;
    }
  }
  return null;
}

/** Null when `stages` is a valid template body, else what is wrong. */
export function validateTemplateStages(stages: unknown): string | null {
  if (!Array.isArray(stages)) return "stages must be a list.";
  for (let i = 0; i < stages.length; i++) {
    const s = stages[i] as Record<string, unknown>;
    if (typeof s !== "object" || s === null)
      return `stages[${i}] must be an object.`;
    if (typeof s.name !== "string")
      return `stages[${i}].name must be text ("" = no stage).`;
    if (s.note !== undefined && typeof s.note !== "string")
      return `stages[${i}].note must be text.`;
    if (!Array.isArray(s.tasks)) return `stages[${i}].tasks must be a list.`;
    for (let j = 0; j < s.tasks.length; j++) {
      const err = checkBlueprint(s.tasks[j], `stages[${i}].tasks[${j}]`, 0);
      if (err) return err;
    }
  }
  return null;
}

/** Count of tasks (with subtasks) a template would create. */
export function countBlueprints(stages: readonly TemplateStage[]): number {
  return stages.reduce(
    (n, s) =>
      n + s.tasks.reduce((m, t) => m + 1 + (t.subtasks?.length ?? 0), 0),
    0,
  );
}

/** The generic example seeded into a new database. Safe to delete. */
export const FEATURE_RELEASE_TEMPLATE: Omit<
  Template,
  "id" | "createdAt" | "updatedAt"
> = {
  name: "Feature release",
  description:
    "Example: a feature from kickoff to release. The anchor date is the release day; tasks are dated relative to it. Edit or delete freely.",
  kind: "project",
  stages: [
    {
      name: "Pre-production",
      tasks: [
        {
          title: "Kickoff meeting",
          offsetDays: -42,
          weekend: "monday",
          time: "10:00",
        },
        {
          title: "Write the feature brief",
          offsetDays: -40,
          weekend: "friday",
        },
        {
          title: "Estimate with the team",
          offsetDays: -35,
          weekend: "friday",
          subtasks: [
            { title: "Design estimate" },
            { title: "Dev estimate" },
            { title: "QA estimate" },
          ],
        },
        { title: "Create Jira epic", offsetDays: -35, weekend: "friday" },
      ],
    },
    {
      name: "Production",
      tasks: [
        {
          title: "Mid-production check-in",
          offsetDays: -21,
          weekend: "friday",
        },
        { title: "Feature complete", offsetDays: -14, weekend: "friday" },
      ],
    },
    {
      name: "Beta",
      tasks: [
        { title: "Beta build to testers", offsetDays: -10, weekend: "friday" },
        { title: "Collect beta feedback", offsetDays: -5, weekend: "friday" },
        {
          title: "Go / no-go decision",
          offsetDays: -3,
          weekend: "friday",
          time: "14:00",
        },
      ],
    },
    {
      name: "Release",
      tasks: [
        { title: "Release", offsetDays: 0, weekend: "keep" },
        { title: "Post-release check", offsetDays: 1, weekend: "monday" },
        { title: "Retro", offsetDays: 7, weekend: "monday" },
      ],
    },
  ],
};
