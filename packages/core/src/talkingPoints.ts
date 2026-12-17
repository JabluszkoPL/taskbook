/**
 * 1:1 talking points ("Talk about" a person): text rules, which checked
 * points still show as recently discussed, the tasks worth raising at the
 * next 1:1, and the agenda as Markdown for pasting into chat or a doc.
 */
import { addDays, compareDates, warsawToday } from "./dates";
import { isSomeday } from "./someday";
import type { ID, IsoDate, TaskRef, TaskStatus, TalkingPoint } from "./types";

export const TALKING_POINT_LIMITS = {
  text: 1000,
  /** Open points per person. */
  open: 200,
} as const;

/** Checked points stay under "Discussed" this many days. */
export const DISCUSSED_DAYS = 30;

/** A point's text as stored: single-spaced and trimmed. */
export function cleanTalkingPointText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** The text as stored, or a message saying what is wrong. */
export function parseTalkingPointText(
  value: unknown,
): { text: string } | { error: string } {
  if (typeof value !== "string") return { error: "text must be text." };
  const text = cleanTalkingPointText(value);
  if (!text) return { error: "A talking point needs some text." };
  if (text.length > TALKING_POINT_LIMITS.text)
    return {
      error: `A talking point holds at most ${TALKING_POINT_LIMITS.text} characters.`,
    };
  return { text };
}

/**
 * Whether a checked point still shows as discussed on `today`: it was
 * checked (Warsaw date) within the last {@link DISCUSSED_DAYS} days.
 */
export function isRecentlyDiscussed(
  point: Pick<TalkingPoint, "done" | "doneAt">,
  today: IsoDate,
): boolean {
  if (!point.done || !point.doneAt) return false;
  const at = new Date(point.doneAt);
  if (Number.isNaN(at.getTime())) return false;
  return compareDates(warsawToday(at), addDays(today, -DISCUSSED_DAYS)) >= 0;
}

/** What a context task needs: a task row with its open blockers. */
export interface AgendaTask {
  id: ID;
  title: string;
  status: TaskStatus;
  dueDate: IsoDate | null;
  openBlockers: TaskRef[];
  /** Parked in Someday: never worth raising (see someday.ts). */
  someday?: boolean;
}

/** Tasks worth raising at the next 1:1, in three lists without repeats. */
export interface OneOnOneContext<T extends AgendaTask> {
  /** Tasks waiting on the person. */
  waitingOn: T[];
  /** Their open tasks that are blocked by another open task. */
  blocked: T[];
  /** Their other open tasks due within 7 days, or overdue. */
  dueSoon: T[];
}

/** How far ahead "due soon" looks. */
export const DUE_SOON_DAYS = 7;

const OPEN: readonly TaskStatus[] = ["todo", "doing", "waiting"];

/**
 * Sort a person's tasks into what to raise: everything waiting on them,
 * then (once each) their blocked open tasks, then their open tasks due
 * within {@link DUE_SOON_DAYS} days or overdue. Input order is kept;
 * tasks parked in Someday are left out.
 */
export function oneOnOneContext<T extends AgendaTask>(
  openTasks: readonly T[],
  waitingOn: readonly T[],
  today: IsoDate,
): OneOnOneContext<T> {
  const seen = new Set<ID>();
  const waiting = waitingOn.filter((t) => {
    if (!OPEN.includes(t.status) || isSomeday(t) || seen.has(t.id))
      return false;
    seen.add(t.id);
    return true;
  });
  const open = openTasks.filter(
    (t) => OPEN.includes(t.status) && !isSomeday(t) && !seen.has(t.id),
  );
  const blocked = open.filter((t) => t.openBlockers.length > 0);
  for (const t of blocked) seen.add(t.id);
  const horizon = addDays(today, DUE_SOON_DAYS);
  const dueSoon = open.filter(
    (t) =>
      !seen.has(t.id) &&
      t.dueDate !== null &&
      compareDates(t.dueDate, horizon) <= 0,
  );
  return { waitingOn: waiting, blocked, dueSoon };
}

/** One line of the agenda: a point, with the task it links to if any. */
export interface AgendaPoint {
  text: string;
  task?: { title: string } | null;
}

function dueNote(t: AgendaTask, today: IsoDate): string {
  if (!t.dueDate) return "";
  const c = compareDates(t.dueDate, today);
  if (c < 0) return ` (overdue, due ${t.dueDate})`;
  if (c === 0) return " (due today)";
  return ` (due ${t.dueDate})`;
}

/** One line per item: text is single-spaced, never escaped (it is pasted into chat). */
function plain(text: string): string {
  return cleanTalkingPointText(text);
}

/**
 * The agenda for a 1:1 as Markdown: open points as a checklist, then the
 * tasks worth raising. Sections with nothing in them are left out.
 */
export function oneOnOneMarkdown(input: {
  personName: string;
  today: IsoDate;
  points: readonly AgendaPoint[];
  context: OneOnOneContext<AgendaTask>;
}): string {
  const { personName, today, points, context } = input;
  const name = plain(personName);
  const lines: string[] = [`## 1:1 with ${name} (${today})`];
  const section = (title: string, items: string[]) => {
    if (!items.length) return;
    lines.push("", `### ${title}`, ...items);
  };
  section(
    "Talking points",
    points.map((p) => {
      const linked =
        p.task && cleanTalkingPointText(p.task.title) !== p.text
          ? ` (task: ${plain(p.task.title)})`
          : "";
      return `- [ ] ${plain(p.text)}${linked}`;
    }),
  );
  section(
    `Waiting on ${name}`,
    context.waitingOn.map((t) => `- ${plain(t.title)}${dueNote(t, today)}`),
  );
  section(
    "Blocked",
    context.blocked.map(
      (t) =>
        `- ${plain(t.title)}${dueNote(t, today)}, blocked by ${t.openBlockers
          .map((b) => plain(b.title))
          .join(", ")}`,
    ),
  );
  section(
    "Due soon",
    context.dueSoon.map((t) => `- ${plain(t.title)}${dueNote(t, today)}`),
  );
  if (lines.length === 1) lines.push("", "Nothing to talk about yet.");
  return lines.join("\n") + "\n";
}
