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
 *  - dates         -> anything `findDate` reads (dateText.ts): today,
 *                     tomorrow, weekdays, next week, +3d, in 2 weeks,
 *                     2026-12-20, 20.12, 20/12, Dec 20, 20 grudnia, jutro,
 *                     w piątek, za tydzień...; a connecting word before it
 *                     (on, by, w, do...) goes with the date. No date typed
 *                     means today: every task has a due date.
 *  - time          -> `HH:MM` (optionally after "at" / "o"), `3pm`, `9:30am`,
 *                     `o 15.30`; a
 *                     time alone means today, or tomorrow once it has passed
 *  - repeats       -> a repeat rule (repeatText.ts): every day, daily,
 *                     every weekday, every mon and thu, every 2 weeks,
 *                     every 3 days, monthly on the 1st, quarterly;
 *                     codziennie, w dni robocze, co poniedziałek, w każdy
 *                     piątek, co 2 tygodnie, co miesiąc, co kwartał. A rule
 *                     without a day of its own takes the due date's weekday
 *                     or day of the month. With no date typed, the first
 *                     occurrence is the first day the rule falls on from
 *                     today (from tomorrow when a time alone has passed).
 *  - `someday`     -> parks the task in Someday (someday.ts); also Polish
 *                     `kiedyś` / `kiedys`. Only as the last word of what is
 *                     left once the other tokens are taken out, so
 *                     "Someday report" keeps its title. The due date is
 *                     still read (or today).
 *  - `@mentions` are never read as dates, times or repeats
 *  - URLs          -> attachments (kind detected), removed from the title
 *  - `!`           -> starred, when it stands alone (`Fix crash ! tomorrow`);
 *                     a `!` inside a word or a URL stays
 *
 * The first date, time and repeat win; later ones stay in the title.
 * Pure: the caller passes today's date and the known projects, stages and
 * people. {@link QuickAddResult.tokens} is what a live preview shows.
 */
import { findDate } from "./dateText";
import { addDays, normalizeClockTime, warsawParts, warsawToday } from "./dates";
import { detectAttachment, findUrls } from "./links";
import { fuzzyScore } from "./match";
import { extractMentions, fold, nameFromHandle } from "./mentions";
import { describeRecurrence, normalizeRecurrence } from "./recurrence";
import { SOMEDAY_LABEL, findSomedayWord } from "./someday";
import {
  DATE_MARK,
  findRepeat,
  findTrailingRepeat,
  firstRepeatDate,
  repeatRule,
  type FoundRepeat,
} from "./repeatText";
import type {
  AttachmentData,
  ClockTime,
  ID,
  IsoDate,
  Recurrence,
} from "./types";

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
  | "project"
  | "stage"
  | "date"
  | "time"
  | "repeat"
  | "someday"
  | "person"
  | "attachment"
  | "star";

export interface QuickAddToken {
  kind: QuickAddTokenKind;
  /** The text as typed. */
  text: string;
  /**
   * What it was read as: a project name, `2026-12-14`, `@jess (new)`,
   * `Weekly on Mon` (describeRecurrence)...
   */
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
  /** Today when the line names no date. */
  dueDate: IsoDate;
  dueTime: ClockTime | null;
  /** The repeat rule typed (`every monday`, `co 2 tygodnie`), else null. */
  recurrence: Recurrence | null;
  /** `someday` / `kiedyś` ended the line: park the task in Someday. */
  someday: boolean;
  people: QuickAddPerson[];
  attachments: AttachmentData[];
  /** A standalone `!` was typed. */
  starred: boolean;
  tokens: QuickAddToken[];
}

const L = "\\p{L}\\p{N}";
const BEFORE = `(?<![${L}])`;
const AFTER = `(?![${L}])`;
/** Not glued to a number like 1.2.3 or 2,5: no digit-dot before or dot-digit after. */
const NUM_BEFORE = `(?<![${L}.,:])`;
const NUM_AFTER = `(?![${L}]|[.,:]\\d)`;

const TIME_RULES: { re: RegExp; read(m: RegExpExecArray): ClockTime | null }[] =
  [
    {
      re: new RegExp(
        `${NUM_BEFORE}(?:(?:at|o)\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)${AFTER}`,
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
        `${NUM_BEFORE}(?:(?:at|o)\\s+)?(\\d{1,2}:\\d{2})${NUM_AFTER}`,
        "giu",
      ),
      read: (m) => normalizeClockTime(m[1]),
    },
    {
      // "o 15.30" / "at 9.30": a dot only after a word, so 15.12 stays a date.
      re: new RegExp(
        `${BEFORE}(?:at|o)\\s+(\\d{1,2}\\.\\d{2})${NUM_AFTER}`,
        "giu",
      ),
      read: (m) => normalizeClockTime(m[1]),
    },
  ];

/** The earliest valid time over all rules (every match of a rule is tried). */
function earliestTime(
  masked: string,
): { start: number; end: number; text: string; value: ClockTime } | null {
  let best: {
    start: number;
    end: number;
    text: string;
    value: ClockTime;
  } | null = null;
  for (const rule of TIME_RULES) {
    for (const m of masked.matchAll(rule.re)) {
      const value = rule.read(m);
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

/** A `!` on its own, between spaces: the priority star. */
const STAR_TOKEN = /(?<=\s)!(?=\s)/u;

/** `text` with every URL blanked out, same length, no spaces. */
function maskUrls(text: string): string {
  let out = text;
  for (const u of findUrls(text)) {
    out =
      out.slice(0, u.start) +
      "\u0000".repeat(u.end - u.start) +
      out.slice(u.end);
  }
  return out;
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

  // The star: a `!` standing alone. Looked for with every URL blanked out
  // (same length, no spaces), so a `!` glued to a URL, which the URL pass
  // drops as punctuation, never becomes one. Replaced by a space: the
  // length stays, so the URLs found next keep their places.
  let starred = false;
  const star = STAR_TOKEN.exec(maskUrls(text));
  if (star) {
    starred = true;
    text = cut(text, star.index, star.index + 1);
  }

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
  if (starred) tokens.push({ kind: "star", text: "!", label: "Starred" });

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

  // A repeat phrase before the date, so "every monday" is not also the
  // date "monday"; mentions are masked so they are never read as one.
  let repeat: (FoundRepeat & { text: string }) | null = null;
  const phrase = findRepeat(maskMentions(text));
  if (phrase) {
    repeat = { ...phrase, text: text.slice(phrase.start, phrase.end).trim() };
    text = cut(text, phrase.start, phrase.end);
  }

  // Time first (so a short weekday before it counts as the last word),
  // then the date; mentions are masked so they are never read as either.
  let dueTime: ClockTime | null = null;
  const time = earliestTime(maskMentions(text));
  if (time) {
    dueTime = time.value;
    tokens.push({ kind: "time", text: time.text.trim(), label: dueTime });
    text = cut(text, time.start, time.end);
  }

  let dueDate: IsoDate | null = null;
  const date = findDate(maskMentions(text), ctx.today);
  if (date) {
    dueDate = date.value;
    tokens.push({
      kind: "date",
      text: text.slice(date.start, date.end).trim(),
      label: dueDate,
    });
    // Marked, so a bare "monthly" right before it reads as a repeat.
    text = `${text.slice(0, date.start)} ${DATE_MARK} ${text.slice(date.end)}`;
  }

  // "someday" / "kiedyś" only as the last word of what is left (the date
  // mark counts as nothing), and never as the whole title.
  let someday = false;
  const parked = findSomedayWord(maskMentions(text), DATE_MARK);
  if (parked) {
    const rest = cut(text, parked.start, parked.end);
    if (rest.replaceAll(DATE_MARK, " ").trim()) {
      someday = true;
      tokens.push({
        kind: "someday",
        text: text.slice(parked.start, parked.end),
        label: SOMEDAY_LABEL,
      });
      text = rest;
    }
  }

  // "daily", "weekly", "monthly"... only at the end of what is left (or
  // right before the date), so "Prepare daily report" keeps its title.
  if (!repeat) {
    const trailing = findTrailingRepeat(maskMentions(text));
    if (trailing) {
      repeat = {
        ...trailing,
        text: text.slice(trailing.start, trailing.end).trim(),
      };
      text = cut(text, trailing.start, trailing.end);
    }
  }
  text = text.replaceAll(DATE_MARK, " ");

  // A time alone means today, or tomorrow when that time has passed; no
  // date at all means today. A repeat then starts on the first day it falls
  // on from there. The token's empty text marks the date as implied.
  if (!dueDate) {
    const nowTime =
      ctx.nowTime ??
      (ctx.today === warsawToday(new Date())
        ? warsawParts(new Date()).time
        : "00:00");
    const from =
      !dueTime || dueTime > nowTime ? ctx.today : addDays(ctx.today, 1);
    dueDate = repeat ? firstRepeatDate(repeat.spec, from) : from;
    tokens.push({ kind: "date", text: "", label: dueDate });
  }

  let recurrence: Recurrence | null = null;
  if (repeat) {
    recurrence = normalizeRecurrence(repeatRule(repeat.spec, dueDate));
    tokens.push({
      kind: "repeat",
      text: repeat.text,
      label: describeRecurrence(recurrence),
    });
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
    recurrence,
    someday,
    people,
    attachments,
    starred,
    tokens,
  };
}
