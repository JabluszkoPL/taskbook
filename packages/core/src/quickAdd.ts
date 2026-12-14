/**
 * The quick-add line parser.
 *
 *   "Send deck to @jess #alpha /beta tomorrow 15:00 https://x.slack.com/archives/C1/p2"
 *
 * becomes a title ("Send deck to @jess"), a project, a stage, a due date and
 * time, people and attachments. Recognised tokens:
 *
 *  - `@name`       -> person (kept in the title; new handles are created)
 *  - `#project`    -> project, fuzzy (an unmatched `#word`, e.g. a Slack
 *                     channel, stays in the title)
 *  - `/stage`      -> stage of the chosen project, fuzzy (unmatched stays)
 *  - dates         -> `today`, `tomorrow`, weekday names (`monday` anywhere;
 *                     short `mon`..`sun` only after "on" / "next" or as the
 *                     last word), `next week`, `+3d`, `+2w`, `in 3 days`,
 *                     `in 2 weeks`, `YYYY-MM-DD`, `DD.MM` (two digits each),
 *                     `DD.MM.YYYY`, Polish `dziś`, `jutro`, `pojutrze`, and
 *                     `📅 YYYY-MM-DD`; a preceding "on" goes with the date.
 *                     Numbers glued to dots (1.2.3, 2.5) are never dates.
 *  - time          -> `HH:MM` (optionally after "at"), `3pm`, `9:30am`; a
 *                     time alone means today, or tomorrow once it has passed
 *  - `@mentions` are never read as dates or times
 *  - URLs          -> attachments (kind detected), removed from the title
 *
 * The first date and the first time win; later ones stay in the title.
 * Pure: the caller passes today's date and the known projects, stages and
 * people. {@link QuickAddResult.tokens} is what a live preview shows.
 */
import {
  addDays,
  dateParts,
  isIsoDate,
  makeDate,
  nextMonday,
  nextWeekday,
  normalizeClockTime,
  warsawParts,
  warsawToday,
} from "./dates";
import { detectAttachment, findUrls } from "./links";
import { fuzzyScore } from "./match";
import { extractMentions, fold, nameFromHandle } from "./mentions";
import type { AttachmentData, ClockTime, ID, IsoDate } from "./types";

export interface QuickAddContext {
  today: IsoDate;
  projects: readonly { id: ID; name: string; status?: string }[];
  stages: readonly { id: ID; projectId: ID; name: string }[];
  people: readonly { id: ID; handle: string; name: string }[];
  /** The project of the list quick add was opened in; `/stage` uses it. */
  defaultProjectId?: ID | null;
  /**
   * The current Warsaw time, `HH:MM`. A time typed without a date is today
   * if still ahead, else tomorrow. Default: read from the clock when `today`
   * is the real today.
   */
  nowTime?: ClockTime;
}

export type QuickAddTokenKind =
  "project" | "stage" | "date" | "time" | "person" | "attachment";

export interface QuickAddToken {
  kind: QuickAddTokenKind;
  /** The text as typed. */
  text: string;
  /** What it was read as: a project name, `2026-12-14`, `@jess (new)`... */
  label: string;
}

export interface QuickAddPerson {
  handle: string;
  /** Null when the handle is new and would be created. */
  personId: ID | null;
  name: string;
}

export interface QuickAddResult {
  title: string;
  projectId: ID | null;
  stageId: ID | null;
  dueDate: IsoDate | null;
  dueTime: ClockTime | null;
  people: QuickAddPerson[];
  attachments: AttachmentData[];
  tokens: QuickAddToken[];
}

const L = "\\p{L}\\p{N}";
const BEFORE = `(?<![${L}])`;
const AFTER = `(?![${L}])`;
/** Not glued to a number like 1.2.3 or 2,5: no digit-dot before or dot-digit after. */
const NUM_BEFORE = `(?<![${L}.,:])`;
const NUM_AFTER = `(?![${L}]|[.,:]\\d)`;

const FULL_WEEKDAYS: Record<string, number> = {
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sunday: 7,
};
const SHORT_WEEKDAYS: Record<string, number> = {
  mon: 1,
  tue: 2,
  tues: 2,
  wed: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  fri: 5,
  sat: 6,
  sun: 7,
};
const WEEKDAYS: Record<string, number> = {
  ...FULL_WEEKDAYS,
  ...SHORT_WEEKDAYS,
};
const alt = (o: Record<string, number>) =>
  Object.keys(o)
    .sort((a, b) => b.length - a.length)
    .join("|");
const FULL_ALT = alt(FULL_WEEKDAYS);
const SHORT_ALT = alt(SHORT_WEEKDAYS);
const ANY_ALT = alt(WEEKDAYS);
/** A full weekday name is a word on its own (not "Monday-ish"). */
const WORD_AFTER = `(?![${L}-])`;

interface DateRule {
  /** Global, so every match can be tried in turn. */
  re: RegExp;
  read(m: RegExpExecArray, today: IsoDate): IsoDate | null;
}

const DATE_RULES: DateRule[] = [
  {
    re: new RegExp(`📅\\s*(\\d{4}-\\d{2}-\\d{2})${AFTER}`, "gu"),
    read: (m) => (isIsoDate(m[1]) ? m[1] : null),
  },
  {
    re: new RegExp(
      `(?<![${L}.,:-])(\\d{4}-\\d{2}-\\d{2})(?![${L}-]|[.,:]\\d)`,
      "gu",
    ),
    read: (m) => (isIsoDate(m[1]) ? m[1] : null),
  },
  {
    re: new RegExp(
      `${NUM_BEFORE}(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})${NUM_AFTER}`,
      "gu",
    ),
    read: (m) => {
      const d = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
      return isIsoDate(d) ? d : null;
    },
  },
  {
    // DD.MM with two digits each, so "2.5 days" or "build 3.12" stay text.
    re: new RegExp(`${NUM_BEFORE}(\\d{2})\\.(\\d{2})${NUM_AFTER}`, "gu"),
    read: (m, today) => dayMonthToDate(Number(m[1]), Number(m[2]), today),
  },
  {
    re: new RegExp(`${BEFORE}(?:today|tdy|dziś|dzis|dzisiaj)${AFTER}`, "giu"),
    read: (_m, today) => today,
  },
  {
    re: new RegExp(`${BEFORE}(?:tomorrow|tmr|tmrw|jutro)${AFTER}`, "giu"),
    read: (_m, today) => addDays(today, 1),
  },
  {
    re: new RegExp(`${BEFORE}pojutrze${AFTER}`, "giu"),
    read: (_m, today) => addDays(today, 2),
  },
  {
    re: new RegExp(`${BEFORE}next\\s+week${AFTER}`, "giu"),
    read: (_m, today) => nextMonday(today),
  },
  {
    re: new RegExp(`${BEFORE}next\\s+(${ANY_ALT})${WORD_AFTER}`, "giu"),
    read: (m, today) => {
      // The named day in next calendar week (Monday to Sunday).
      const monday = nextMonday(today);
      return addDays(monday, WEEKDAYS[m[1].toLowerCase()] - 1);
    },
  },
  {
    // Full names anywhere as a word; short ones only after "on" or as the
    // last word, so "Sun icon redesign" keeps its title.
    re: new RegExp(
      `${BEFORE}(?:(${FULL_ALT})${WORD_AFTER}|on\\s+(${SHORT_ALT})${WORD_AFTER}|(${SHORT_ALT})(?=\\s*$))`,
      "giu",
    ),
    read: (m, today) =>
      nextWeekday(today, WEEKDAYS[(m[1] ?? m[2] ?? m[3]).toLowerCase()]),
  },
  {
    re: new RegExp(`(?<![${L}+])\\+(\\d{1,3})\\s*([dw])${AFTER}`, "giu"),
    read: (m, today) =>
      addDays(today, Number(m[1]) * (m[2].toLowerCase() === "w" ? 7 : 1)),
  },
  {
    re: new RegExp(
      `${BEFORE}in\\s+(\\d{1,3}|a|one)\\s+(days?|weeks?)${AFTER}`,
      "giu",
    ),
    read: (m, today) => {
      const n = /^\d+$/.test(m[1]) ? Number(m[1]) : 1;
      return addDays(today, n * (m[2].toLowerCase().startsWith("w") ? 7 : 1));
    },
  },
];

const TIME_RULES: { re: RegExp; read(m: RegExpExecArray): ClockTime | null }[] =
  [
    {
      re: new RegExp(
        `${NUM_BEFORE}(?:at\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)${AFTER}`,
        "giu",
      ),
      read: (m) => {
        let h = Number(m[1]);
        if (h < 1 || h > 12) return null;
        const pm = m[3].toLowerCase() === "pm";
        if (h === 12) h = pm ? 12 : 0;
        else if (pm) h += 12;
        return normalizeClockTime(`${h}:${m[2] ?? "00"}`);
      },
    },
    {
      re: new RegExp(
        `${NUM_BEFORE}(?:at\\s+)?(\\d{1,2}:\\d{2})${NUM_AFTER}`,
        "giu",
      ),
      read: (m) => normalizeClockTime(m[1]),
    },
  ];

/** The earliest valid match over all rules (every match of a rule is tried). */
function earliest<T>(
  masked: string,
  rules: readonly {
    re: RegExp;
    read(m: RegExpExecArray, today: IsoDate): T | null;
  }[],
  today: IsoDate,
): { start: number; end: number; text: string; value: T } | null {
  let best: { start: number; end: number; text: string; value: T } | null =
    null;
  for (const rule of rules) {
    for (const m of masked.matchAll(rule.re)) {
      const value = rule.read(m, today);
      if (value === null) continue;
      if (!best || m.index < best.start) {
        best = {
          start: m.index,
          end: m.index + m[0].length,
          text: m[0],
          value,
        };
      }
      break;
    }
  }
  return best;
}

/**
 * `text` with every `@mention` (and email) blanked out, same length, so a
 * handle such as `@mon` or `@jutro` is never read as a date or time.
 */
function maskMentions(text: string): string {
  return text.replace(/@[\p{L}\p{N}._-]*/gu, (m) => "\u0000".repeat(m.length));
}

const PROJECT_TOKEN = new RegExp(`(?<=^|\\s)#([${L}][${L}._-]*)`, "gu");
const STAGE_TOKEN = new RegExp(`(?<=^|\\s)/([${L}][${L}._-]*)`, "gu");

/** Remove `[start, end)` from `text`, leaving a space so words don't join. */
function cut(text: string, start: number, end: number): string {
  return `${text.slice(0, start)} ${text.slice(end)}`;
}

function bestProject(query: string, ctx: QuickAddContext) {
  let best: (typeof ctx.projects)[number] | null = null;
  let bestScore = 0;
  for (const p of ctx.projects) {
    let s = fuzzyScore(query, p.name);
    // An archived project only matches when named exactly.
    if (p.status === "archived" && s < 100) s = 0;
    if (s > bestScore) {
      best = p;
      bestScore = s;
    }
  }
  return best;
}

export function parseQuickAdd(
  line: string,
  ctx: QuickAddContext,
): QuickAddResult {
  let text = ` ${line} `;
  const tokens: QuickAddToken[] = [];
  const attachments: AttachmentData[] = [];

  // URLs first: they contain `/`, `#`, digits and dots that look like tokens.
  for (const found of findUrls(text).reverse()) {
    const att = detectAttachment(found.url);
    if (!att) continue;
    attachments.unshift(att);
    text = cut(text, found.start, found.end);
  }
  for (const a of attachments) {
    tokens.push({ kind: "attachment", text: a.url, label: a.kind });
  }

  // Project.
  let projectId: ID | null = null;
  for (const m of text.matchAll(PROJECT_TOKEN)) {
    const project = bestProject(m[1], ctx);
    if (!project) continue;
    projectId = project.id;
    tokens.push({ kind: "project", text: m[0], label: project.name });
    text = cut(text, m.index, m.index + m[0].length);
    break;
  }

  // Stage, within the chosen project (or the list's project).
  let stageId: ID | null = null;
  const stageProject = projectId ?? ctx.defaultProjectId ?? null;
  if (stageProject) {
    const stages = ctx.stages.filter((s) => s.projectId === stageProject);
    for (const m of text.matchAll(STAGE_TOKEN)) {
      let best: (typeof stages)[number] | null = null;
      let bestScore = 0;
      for (const s of stages) {
        const score = fuzzyScore(m[1], s.name);
        if (score > bestScore) {
          best = s;
          bestScore = score;
        }
      }
      if (!best) continue;
      stageId = best.id;
      tokens.push({ kind: "stage", text: m[0], label: best.name });
      text = cut(text, m.index, m.index + m[0].length);
      break;
    }
  }

  // Time first (so a short weekday before it counts as the last word),
  // then the date; mentions are masked so they are never read as either.
  let dueTime: ClockTime | null = null;
  const time = earliest(maskMentions(text), TIME_RULES, ctx.today);
  if (time) {
    dueTime = time.value;
    tokens.push({ kind: "time", text: time.text.trim(), label: dueTime });
    text = cut(text, time.start, time.end);
  }

  let dueDate: IsoDate | null = null;
  const date = earliest(maskMentions(text), DATE_RULES, ctx.today);
  if (date) {
    dueDate = date.value;
    let start = date.start;
    // "on 13.12", "on friday": the "on" goes with the date.
    const on = new RegExp(`${BEFORE}on\\s+$`, "iu").exec(text.slice(0, start));
    if (on) start = on.index;
    tokens.push({
      kind: "date",
      text: text.slice(start, date.end).trim(),
      label: dueDate,
    });
    text = cut(text, start, date.end);
  }

  // A time alone means today, or tomorrow when that time has passed.
  if (dueTime && !dueDate) {
    const nowTime =
      ctx.nowTime ??
      (ctx.today === warsawToday(new Date())
        ? warsawParts(new Date()).time
        : "00:00");
    dueDate = dueTime > nowTime ? ctx.today : addDays(ctx.today, 1);
    tokens.push({ kind: "date", text: "", label: dueDate });
  }

  const title = text.replace(/\s+/g, " ").trim();

  // People: mentions stay in the title.
  const people: QuickAddPerson[] = extractMentions(title).map((handle) => {
    const known =
      ctx.people.find((p) => p.handle === handle) ??
      ctx.people.find((p) => fold(p.name).replace(/\s+/g, "") === handle);
    return known
      ? { handle: known.handle, personId: known.id, name: known.name }
      : { handle, personId: null, name: nameFromHandle(handle) };
  });
  for (const p of people) {
    tokens.push({
      kind: "person",
      text: `@${p.handle}`,
      label: p.personId ? p.name : `${p.name} (new)`,
    });
  }

  return {
    title,
    projectId,
    stageId,
    dueDate,
    dueTime,
    people,
    attachments,
    tokens,
  };
}

/**
 * `DD.MM` as a date: this year's if it is today or later, else next year's.
 * Null for an impossible day (31.02); 29.02 waits for the next leap year
 * only if it is this or next year.
 */
export function dayMonthToDate(
  day: number,
  month: number,
  today: IsoDate,
): IsoDate | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const { year } = dateParts(today);
  for (const y of [year, year + 1]) {
    const d = makeDate(y, month, day);
    const p = dateParts(d);
    if (p.day === day && p.month === month && d >= today) return d;
  }
  return null;
}
