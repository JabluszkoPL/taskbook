/**
 * Finding a repeat rule in free text, in English and Polish, for quick add.
 * Case and Polish diacritics are ignored, as in dateText.ts.
 *
 *  - days      every day, every other day, every 3 days; codziennie, co
 *              dzień, każdego dnia, co drugi dzień, co 3 dni
 *  - workdays  every weekday / workday / working day / business day; w dni
 *              robocze, w dni powszednie, co dzień roboczy (Mon-Fri)
 *  - weekdays  every monday, every mon and thu, every mon, wed, fri, weekly
 *              on fri; co poniedziałek, w każdy poniedziałek, w każdą środę,
 *              co pon i czw, co tydzień w piątek
 *  - weeks     every week, every other week, every 2 weeks; co tydzień, co
 *              drugi tydzień, co 2 tygodnie (on the due date's weekday; more
 *              than one week is "every 7N days", which keeps the weekday)
 *  - months    every month, every other month, every 3 months, every
 *              quarter, monthly on the 1st, every month on the 5th / on day
 *              5; co miesiąc, co 3 miesiące, co kwartał, co miesiąc dnia 5
 *              (on the due date's day unless a day is named)
 *
 * The adjectives daily, weekly, biweekly, fortnightly, monthly and quarterly
 * also name a rule, but only at the end of what is left of the line (or
 * right before its date), so "Prepare daily report" keeps its title while
 * "Water plants daily" repeats. See {@link findTrailingRepeat}.
 *
 * Pure: the rules found here are completed with the task's due date by
 * {@link repeatRule}; {@link firstRepeatDate} picks that date when the line
 * names none.
 */
import { foldSameLength, NUMBER_WORDS, WEEKDAY_WORDS } from "./dateText";
import { addDays, dateParts, isoWeekday } from "./dates";
import { nextOccurrence } from "./recurrence";
import type { IsoDate, Recurrence } from "./types";

/** A repeat rule as typed, before the due date fills in what it leaves out. */
export type RepeatSpec =
  /** Every n days (n = 1: daily). */
  | { kind: "days"; n: number }
  /** On these weekdays, 1 = Monday. */
  | { kind: "weekdays"; days: number[] }
  /** Every n weeks on the due date's weekday. */
  | { kind: "weeks"; n: number }
  /** Every n months on `day`, or on the due date's day. */
  | { kind: "months"; n: number; day?: number };

export interface FoundRepeat {
  /** Offsets in the text searched. */
  start: number;
  end: number;
  spec: RepeatSpec;
}

const L = "\\p{L}\\p{N}";
const B = `(?<![${L}])`;
/** Not glued to more of a word: "every day's" or "every day-long" are not rules. */
const A = `(?![${L}'’-])`;
/** A weekday is a word on its own, as in dateText.ts. */
const W = `(?![${L}'’-]|\\.[${L}])`;

const alt = (keys: Iterable<string>) =>
  [...keys].sort((a, b) => b.length - a.length).join("|");

const EN_DAY_ALT = alt(Object.keys(WEEKDAY_WORDS.en));
const PL_DAY_ALT = alt(Object.keys(WEEKDAY_WORDS.pl));
/** "mondays" counts too in English. */
const EN_DAY = `(?:${EN_DAY_ALT})s?${W}`;
/** Short Polish forms may carry a dot: "pon.". */
const PL_DAY = `(?:${PL_DAY_ALT})\\.?${W}`;
const SEP =
  "(?:\\s*,\\s*(?:(?:and|i|oraz)\\s+)?|\\s*[&+/]\\s*|\\s+(?:and|i|oraz)\\s+)";
const list = (day: string) => `(?<days>${day}(?:${SEP}${day})*)`;

/** "a" / "an" are left out: "every a day" is not a phrase. */
const NUM = `(?<n>\\d{1,3}(?:st|nd|rd|th)?|${alt(
  Object.keys(NUMBER_WORDS).filter((w) => w !== "a" && w !== "an"),
)})`;
const OTHER = "(?:other|second|2nd)";
const EVERY = "(?:every|each)";

/** "on the 5th", "on the 5", "on 5th", "on day 5". */
const EN_ON_DAY = `\\s+on\\s+(?:the\\s+(?<d1>\\d{1,2})(?:st|nd|rd|th)?|(?<d2>\\d{1,2})(?:st|nd|rd|th)|day\\s+(?<d3>\\d{1,2}))${A}`;
/** "dnia 5", "w dniu 5.", "dnia 5-go". */
const PL_ON_DAY = `\\s+(?:dnia|w\\s+dniu)\\s+(?<d1>\\d{1,2})(?:-go|\\.(?!\\d))?${A}`;

interface Groups {
  n?: string;
  days?: string;
  d1?: string;
  d2?: string;
  d3?: string;
}

const number = (s: string | undefined): number =>
  s === undefined
    ? 1
    : /^\d/.test(s)
      ? parseInt(s, 10)
      : (NUMBER_WORDS[s] ?? NaN);

const WORKDAYS = [1, 2, 3, 4, 5];

/** The weekdays named in a matched list, in English and Polish. */
function weekdaysIn(list: string): number[] {
  const days = new Set<number>();
  for (const word of list.split(/[^\p{L}]+/u)) {
    const day =
      WEEKDAY_WORDS.en[word] ??
      WEEKDAY_WORDS.pl[word] ??
      (word.endsWith("s") ? WEEKDAY_WORDS.en[word.slice(0, -1)] : undefined);
    if (day) days.add(day);
  }
  return [...days].sort((a, b) => a - b);
}

function days(n: number): RepeatSpec | null {
  return Number.isInteger(n) && n >= 1 && n <= 366 ? { kind: "days", n } : null;
}
function weeks(n: number): RepeatSpec | null {
  return Number.isInteger(n) && n >= 1 && n <= 52 ? { kind: "weeks", n } : null;
}
function months(n: number, g: Groups): RepeatSpec | null {
  if (!Number.isInteger(n) || n < 1 || n > 12) return null;
  const typed = g.d1 ?? g.d2 ?? g.d3;
  if (typed === undefined) return { kind: "months", n };
  const day = Number(typed);
  return day >= 1 && day <= 31 ? { kind: "months", n, day } : null;
}
function weekdays(g: Groups): RepeatSpec | null {
  const found = weekdaysIn(g.days ?? "");
  return found.length ? { kind: "weekdays", days: found } : null;
}

interface RepeatRuleText {
  re: RegExp;
  read(g: Groups): RepeatSpec | null;
}

const rule = (
  source: string,
  read: (g: Groups) => RepeatSpec | null,
): RepeatRuleText => ({ re: new RegExp(`${B}${source}`, "gu"), read });

const RULES: readonly RepeatRuleText[] = [
  /* -------------------------------- English ------------------------------- */
  rule(`${EVERY}\\s+(?:week|work(?:ing)?|business)\\s*days?${A}`, () => ({
    kind: "weekdays",
    days: WORKDAYS,
  })),
  rule(`${EVERY}\\s+${OTHER}\\s+day${A}`, () => days(2)),
  rule(`${EVERY}\\s+${NUM}\\s+days?${A}`, (g) => days(number(g.n))),
  rule(`${EVERY}\\s+day${A}`, () => days(1)),
  rule(`(?:${EVERY}\\s+week|weekly)\\s+on\\s+${list(EN_DAY)}`, weekdays),
  rule(`${EVERY}\\s+${list(EN_DAY)}`, weekdays),
  rule(`${EVERY}\\s+week${A}`, () => weeks(1)),
  rule(`${EVERY}\\s+${OTHER}\\s+week${A}`, () => weeks(2)),
  rule(`${EVERY}\\s+${NUM}\\s+weeks?${A}`, (g) => weeks(number(g.n))),
  rule(`${EVERY}\\s+month${A}(?:${EN_ON_DAY})?`, (g) => months(1, g)),
  rule(`${EVERY}\\s+${OTHER}\\s+month${A}(?:${EN_ON_DAY})?`, (g) =>
    months(2, g),
  ),
  rule(`${EVERY}\\s+${NUM}\\s+months?${A}(?:${EN_ON_DAY})?`, (g) =>
    months(number(g.n), g),
  ),
  rule(`${EVERY}\\s+quarter${A}(?:${EN_ON_DAY})?`, (g) => months(3, g)),
  // The adjectives with a day named are rules anywhere in the line.
  rule(`monthly${EN_ON_DAY}`, (g) => months(1, g)),
  rule(`quarterly${EN_ON_DAY}`, (g) => months(3, g)),

  /* -------------------------------- Polish -------------------------------- */
  rule(
    `(?:w\\s+dni\\s+(?:robocze|powszednie)|(?:co|w\\s+kazdy)\\s+dzien\\s+(?:roboczy|powszedni))${A}`,
    () => ({ kind: "weekdays", days: WORKDAYS }),
  ),
  rule(`(?:codziennie|co\\s+dzien|kazdego\\s+dnia)${A}`, () => days(1)),
  rule(`co\\s+drugi\\s+dzien${A}`, () => days(2)),
  rule(`co\\s+${NUM}\\s+(?:dni|dzien|dnia)${A}`, (g) => days(number(g.n))),
  rule(`co\\s+tydzien\\s+we?\\s+${list(PL_DAY)}`, weekdays),
  rule(`(?:co|(?:w\\s+)?kazd[ya])\\s+${list(PL_DAY)}`, weekdays),
  rule(`co\\s+tydzien${A}`, () => weeks(1)),
  rule(`co\\s+drugi\\s+tydzien${A}`, () => weeks(2)),
  rule(`co\\s+${NUM}\\s+(?:tygodnie|tygodni|tydzien)${A}`, (g) =>
    weeks(number(g.n)),
  ),
  rule(`co\\s+miesiac${A}(?:${PL_ON_DAY})?`, (g) => months(1, g)),
  rule(`co\\s+drugi\\s+miesiac${A}(?:${PL_ON_DAY})?`, (g) => months(2, g)),
  rule(
    `co\\s+${NUM}\\s+(?:miesiace|miesiecy|miesiac)${A}(?:${PL_ON_DAY})?`,
    (g) => months(number(g.n), g),
  ),
  rule(`co\\s+kwartal${A}(?:${PL_ON_DAY})?`, (g) => months(3, g)),
];

/**
 * The earliest repeat phrase in `text` (the longest one when two start at
 * the same place). Pass text with mentions blanked out; offsets are the
 * same as in `text`. The bare adjectives are not read here.
 */
export function findRepeat(text: string): FoundRepeat | null {
  const folded = foldSameLength(text);
  let best: FoundRepeat | null = null;
  for (const r of RULES) {
    for (const m of folded.matchAll(r.re)) {
      const spec = r.read((m.groups ?? {}) as Groups);
      if (!spec) continue;
      const end = m.index + m[0].length;
      if (
        !best ||
        m.index < best.start ||
        (m.index === best.start && end > best.end)
      ) {
        best = { start: m.index, end, spec };
      }
      break;
    }
  }
  return best;
}

/** Marks where the line's date was taken out, for {@link findTrailingRepeat}. */
export const DATE_MARK = "\u0001";

const ADJECTIVE: Record<string, RepeatSpec> = {
  daily: { kind: "days", n: 1 },
  weekly: { kind: "weeks", n: 1 },
  biweekly: { kind: "weeks", n: 2 },
  "bi-weekly": { kind: "weeks", n: 2 },
  fortnightly: { kind: "weeks", n: 2 },
  monthly: { kind: "months", n: 1 },
  quarterly: { kind: "months", n: 3 },
};
/**
 * The adjective is last, or followed only by mentions (blanked to \0) and
 * punctuation, or comes right before the date's mark.
 */
const TRAILING = new RegExp(
  `${B}(${alt(Object.keys(ADJECTIVE))})(?=[\\s.,;!\\u0000]*${DATE_MARK}|[\\s.,;!\\u0000${DATE_MARK}]*$)`,
  "gu",
);

/**
 * A bare "daily", "weekly", "biweekly", "fortnightly", "monthly" or
 * "quarterly" at the end of `text` (mentions blanked out, as for
 * {@link findRepeat}) or right before {@link DATE_MARK}. Run on what is left
 * once the date and time are taken, so "Pay rent monthly on the 1st" and
 * "Standup daily 9:30" repeat but "Daily standup notes" does not.
 */
export function findTrailingRepeat(text: string): FoundRepeat | null {
  const folded = foldSameLength(text);
  for (const m of folded.matchAll(TRAILING)) {
    return {
      start: m.index,
      end: m.index + m[0].length,
      spec: ADJECTIVE[m[1]],
    };
  }
  return null;
}

/** The rule a spec names, with what it leaves out taken from the due date. */
export function repeatRule(spec: RepeatSpec, due: IsoDate): Recurrence {
  switch (spec.kind) {
    case "days":
      return spec.n === 1
        ? { kind: "daily" }
        : { kind: "every_n_days", n: spec.n };
    case "weekdays":
      return { kind: "weekly", weekdays: [...spec.days] };
    case "weeks":
      return spec.n === 1
        ? { kind: "weekly", weekdays: [isoWeekday(due)] }
        : { kind: "every_n_days", n: spec.n * 7 };
    case "months": {
      const day = spec.day ?? dateParts(due).day;
      return spec.n > 1
        ? { kind: "monthly", day, months: spec.n }
        : { kind: "monthly", day };
    }
  }
}

/**
 * The first date on or after `from` that the rule falls on, for a line with
 * no date: the next of its weekdays, or the next time its day of the month
 * comes; `from` itself for a rule that takes its anchor from the due date.
 */
export function firstRepeatDate(spec: RepeatSpec, from: IsoDate): IsoDate {
  const before = addDays(from, -1);
  if (spec.kind === "weekdays") {
    return nextOccurrence({ kind: "weekly", weekdays: spec.days }, before);
  }
  if (spec.kind === "months" && spec.day !== undefined) {
    return nextOccurrence({ kind: "monthly", day: spec.day }, before);
  }
  return from;
}
