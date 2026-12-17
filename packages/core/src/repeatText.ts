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
 *  - nth weekday every 2nd tuesday, every first monday of the month, every
 *              last friday, last friday of every month, every 3 months on
 *              the last friday, monthly on the 2nd tue; w każdy drugi
 *              wtorek miesiąca, co ostatni piątek miesiąca, ostatni piątek
 *              każdego miesiąca, co kwartał w pierwszy poniedziałek
 *  - last day  every month on the last day, end of every month, monthly on
 *              the last day, last day of every month; ostatniego dnia
 *              miesiąca, co miesiąc ostatniego dnia, na koniec każdego
 *              miesiąca
 *  - after done  any days / weeks / months rule followed by "after done",
 *              "after completion", "from completion"; "od wykonania", "po
 *              wykonaniu": every 2 weeks after done, co 3 dni po wykonaniu,
 *              weekly after done (the next date counts from the day it is
 *              completed)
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
import type { IsoDate, MonthWeek, Recurrence, RepeatUnit } from "./types";

/** A repeat rule as typed, before the due date fills in what it leaves out. */
export type RepeatSpec =
  /** Every n days (n = 1: daily). */
  | { kind: "days"; n: number }
  /** On these weekdays, 1 = Monday. */
  | { kind: "weekdays"; days: number[] }
  /** Every n weeks on the due date's weekday. */
  | { kind: "weeks"; n: number }
  /** Every n months on `day`, or on the due date's day. */
  | { kind: "months"; n: number; day?: number }
  /** Every n months on the nth (-1 = last) `weekday`, 1 = Monday. */
  | { kind: "monthWeekday"; n: number; nth: MonthWeek; weekday: number }
  /** Every n months on the month's last day. */
  | { kind: "lastDay"; n: number }
  /** n days / weeks / months after the day it is completed. */
  | { kind: "afterDone"; n: number; unit: RepeatUnit };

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

/** Which week of the month, by its ordinal (folded). */
const ORDINALS: Readonly<Record<string, MonthWeek>> = {
  first: 1,
  "1st": 1,
  second: 2,
  "2nd": 2,
  third: 3,
  "3rd": 3,
  fourth: 4,
  "4th": 4,
  last: -1,
  pierwszy: 1,
  pierwsza: 1,
  drugi: 2,
  druga: 2,
  trzeci: 3,
  trzecia: 3,
  czwarty: 4,
  czwarta: 4,
  ostatni: -1,
  ostatnia: -1,
};
const EN_ORD = `(?<ord>first|1st|second|2nd|third|3rd|fourth|4th|last)`;
const PL_ORD = `(?<ord>pierwsz[ya]|drug[ia]|trzecia?|czwart[ya]|ostatnia?)`;
/** One weekday, as in a list. */
const EN_WD = `(?<wd>${EN_DAY_ALT})s?${W}`;
const PL_WD = `(?<wd>${PL_DAY_ALT})\\.?${W}`;
const OF_MONTH = `\\s+of\\s+(?:the|each|every)\\s+month${A}`;
/** "on the 2nd tuesday", "on the last friday (of the month)". */
const EN_ON_NTH = `\\s+on\\s+(?:the\\s+)?${EN_ORD}\\s+${EN_WD}(?:${OF_MONTH})?`;
/** "on the last day (of the month)". */
const EN_ON_LAST = `\\s+on\\s+(?:the\\s+)?(?<last>last)\\s+day${A}(?:${OF_MONTH})?`;
/** What may follow "every month", "monthly with a day": the last two first. */
const EN_MONTH_ON = `(?:${EN_ON_NTH}|${EN_ON_LAST}|${EN_ON_DAY})`;
/** "w drugi wtorek", "we wtorek" never (no ordinal), "w ostatnią środę". */
const PL_ON_NTH = `\\s+we?\\s+${PL_ORD}\\s+${PL_WD}(?:\\s+miesiaca${A})?`;
/** "ostatniego dnia", "w ostatni dzień", "w ostatnim dniu" (miesiąca). */
const PL_ON_LAST = `\\s+(?<last>ostatniego\\s+dnia|w\\s+ostatni\\s+dzien|w\\s+ostatnim\\s+dniu)${A}(?:\\s+miesiaca${A})?`;
const PL_MONTH_ON = `(?:${PL_ON_NTH}|${PL_ON_LAST}|${PL_ON_DAY})`;
/** "every month", "every other month", "every 3 months", "every quarter". */
const EN_PER = `(?:(?<n>\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\s+months|(?<other>other|second|2nd)\\s+month|(?<q>quarter)|month)${A}`;
/**
 * A preposition before it makes a deadline or a reference, not a rule: "do
 * ostatniego dnia miesiąca", "Raport z ostatniego dnia miesiąca".
 */
const NOT_BY = `(?<!(?:^|[^${L}])(?:do|z|ze|od|przed|po|za|na)\\s+)`;

/**
 * What may follow an after-done phrase: the end of the line, punctuation, a
 * mention (blanked to \0) or the start of a date or time ("tomorrow", "on
 * fri", "15:00", "+3d", "jutro", "w piątek"). Anything else means the words
 * go on ("after finishing work"), so they are not a rule.
 */
const AFTER_END = `(?=\\s*(?:$|[.,;:!?)\\u0000]|(?:(?:on|by|due|at|in|until|w|we|do|na|za|o)\\s+)?(?:\\d|\\+|(?:today|tomorrow|tonight|next|this|dzis|dzisiaj|jutro|pojutrze|${EN_DAY_ALT}|${PL_DAY_ALT})(?![${L}]))))`;

/**
 * After a days / weeks / months rule: count from the completion instead.
 * "after done", "after completion" (not "completion of ..."), "after
 * finishing / completing (it)"; "od wykonania", "po wykonaniu", "po
 * zrobieniu"; each only where the phrase ends ({@link AFTER_END}).
 */
const AFTER_DONE = new RegExp(
  `\\s+(?:(?:after|from)\\s+(?:(?:(?:it\\s+is|it[’']s|being)\\s+)?done|(?:the\\s+)?(?:last\\s+)?completion(?!\\s+of${A})|(?:completing|finishing|completed|finished)(?:\\s+it)?)|(?:od|po)\\s+(?:ostatniego\\s+|ostatnim\\s+)?(?:wykonani[ua]|zrobieni[ua]|ukonczeni[ua]|zakonczeni[ua]))${A}${AFTER_END}`,
  "uy",
);

interface Groups {
  n?: string;
  days?: string;
  d1?: string;
  d2?: string;
  d3?: string;
  ord?: string;
  wd?: string;
  last?: string;
  other?: string;
  q?: string;
  adj?: string;
}

const number = (s: string | undefined): number =>
  s === undefined
    ? 1
    : /^\d/.test(s)
      ? parseInt(s, 10)
      : (NUMBER_WORDS[s] ?? { eleven: 11, twelve: 12 }[s] ?? NaN);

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
/**
 * Every n months: on the nth weekday or the last day when the text named
 * one, else on the day typed or (left out) the due date's.
 */
function months(n: number, g: Groups): RepeatSpec | null {
  if (!Number.isInteger(n) || n < 1 || n > 12) return null;
  if (g.wd !== undefined) {
    const nth = ORDINALS[g.ord ?? ""];
    const weekday = weekdaysIn(g.wd)[0];
    return nth && weekday ? { kind: "monthWeekday", n, nth, weekday } : null;
  }
  if (g.last !== undefined) return { kind: "lastDay", n };
  const typed = g.d1 ?? g.d2 ?? g.d3;
  if (typed === undefined) return { kind: "months", n };
  const day = Number(typed);
  return day >= 1 && day <= 31 ? { kind: "months", n, day } : null;
}
/** How many months "of every ..." names ({@link EN_PER}). */
const per = (g: Groups): number =>
  g.n !== undefined ? number(g.n) : g.other ? 2 : g.q ? 3 : 1;

function weekdays(g: Groups): RepeatSpec | null {
  const found = weekdaysIn(g.days ?? "");
  return found.length ? { kind: "weekdays", days: found } : null;
}

/** The bare adjectives (see {@link findTrailingRepeat}). */
const ADJECTIVE: Record<string, RepeatSpec> = {
  daily: { kind: "days", n: 1 },
  weekly: { kind: "weeks", n: 1 },
  biweekly: { kind: "weeks", n: 2 },
  "bi-weekly": { kind: "weeks", n: 2 },
  fortnightly: { kind: "weeks", n: 2 },
  monthly: { kind: "months", n: 1 },
  quarterly: { kind: "months", n: 3 },
};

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
  rule(`${EVERY}\\s+month${A}(?:${EN_MONTH_ON})?`, (g) => months(1, g)),
  rule(`${EVERY}\\s+${OTHER}\\s+month${A}(?:${EN_MONTH_ON})?`, (g) =>
    months(2, g),
  ),
  rule(`${EVERY}\\s+${NUM}\\s+months?${A}(?:${EN_MONTH_ON})?`, (g) =>
    months(number(g.n), g),
  ),
  rule(`${EVERY}\\s+quarter${A}(?:${EN_MONTH_ON})?`, (g) => months(3, g)),
  // The adjectives with a day named are rules anywhere in the line.
  rule(`monthly${EN_MONTH_ON}`, (g) => months(1, g)),
  rule(`quarterly${EN_MONTH_ON}`, (g) => months(3, g)),
  // "every 2nd tuesday", "every last friday (of the month)": monthly.
  // "every second tuesday" alone means every other one in plain English,
  // so the word "second" needs "of the month".
  rule(
    `${EVERY}\\s+(?<ord>first|1st|2nd|third|3rd|fourth|4th|last)\\s+${EN_WD}(?:${OF_MONTH})?`,
    (g) => months(1, g),
  ),
  rule(`${EVERY}\\s+(?<ord>second)\\s+${EN_WD}${OF_MONTH}`, (g) =>
    months(1, g),
  ),
  // "(the) last friday of every month", "first monday of every quarter".
  rule(
    `(?:the\\s+)?${EN_ORD}\\s+${EN_WD}\\s+of\\s+(?:every|each)\\s+${EN_PER}`,
    (g) => months(per(g), g),
  ),
  // "(the) last day of every month", "end of every quarter".
  rule(
    `(?<last>(?:the\\s+)?(?:last\\s+day|end))\\s+of\\s+(?:every|each)\\s+${EN_PER}`,
    (g) => months(per(g), g),
  ),
  rule(
    `${EVERY}\\s+(?<last>last\\s+day|end)\\s+of\\s+(?:the\\s+)?month${A}`,
    (g) => months(1, g),
  ),
  // A bare adjective followed by "after done" is a rule anywhere too.
  rule(
    `(?<adj>daily|weekly|bi-?weekly|fortnightly|monthly|quarterly)${A}(?=${AFTER_DONE.source})`,
    (g) => ADJECTIVE[g.adj ?? ""] ?? null,
  ),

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
  rule(`co\\s+miesiac${A}(?:${PL_MONTH_ON})?`, (g) => months(1, g)),
  rule(`co\\s+drugi\\s+miesiac${A}(?:${PL_MONTH_ON})?`, (g) => months(2, g)),
  rule(
    `co\\s+${NUM}\\s+(?:miesiace|miesiecy|miesiac)${A}(?:${PL_MONTH_ON})?`,
    (g) => months(number(g.n), g),
  ),
  rule(`co\\s+kwartal${A}(?:${PL_MONTH_ON})?`, (g) => months(3, g)),
  // "w każdy drugi wtorek miesiąca", "co ostatni piątek (każdego) miesiąca".
  rule(
    `(?:co|(?:w\\s+)?kazd[ya])\\s+${PL_ORD}\\s+${PL_WD}\\s+(?:kazdego\\s+)?miesiaca${A}`,
    (g) => months(1, g),
  ),
  // "(w) ostatni piątek każdego miesiąca".
  rule(`(?:we?\\s+)?${PL_ORD}\\s+${PL_WD}\\s+kazdego\\s+miesiaca${A}`, (g) =>
    months(1, g),
  ),
  // "ostatniego dnia każdego miesiąca", "(na) koniec każdego miesiąca".
  rule(
    `(?<last>ostatniego\\s+dnia|w\\s+ostatni\\s+dzien|w\\s+ostatnim\\s+dniu|(?:na\\s+|pod\\s+)?koniec)\\s+kazdego\\s+miesiaca${A}`,
    (g) => months(1, g),
  ),
  // "ostatniego dnia miesiąca", but "do ostatniego dnia miesiąca" is a
  // deadline, not a rule.
  rule(
    `${NOT_BY}(?<last>ostatniego\\s+dnia|w\\s+ostatni\\s+dzien|w\\s+ostatnim\\s+dniu)\\s+miesiaca${A}`,
    (g) => months(1, g),
  ),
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
  return best && withAfterDone(folded, best);
}

/**
 * A days / weeks / months rule followed by "after done" ("od wykonania")
 * counts from the completion: the phrase grows to take those words in.
 */
function withAfterDone(folded: string, found: FoundRepeat): FoundRepeat {
  const { spec } = found;
  let unit: RepeatUnit;
  if (spec.kind === "days") unit = "day";
  else if (spec.kind === "weeks") unit = "week";
  else if (spec.kind === "months" && spec.day === undefined) unit = "month";
  else return found;
  AFTER_DONE.lastIndex = found.end;
  const m = AFTER_DONE.exec(folded);
  if (!m) return found;
  return {
    start: found.start,
    end: found.end + m[0].length,
    spec: { kind: "afterDone", n: spec.n, unit },
  };
}

/** Marks where the line's date was taken out, for {@link findTrailingRepeat}. */
export const DATE_MARK = "\u0001";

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
    case "monthWeekday":
      return {
        kind: "monthly_weekday",
        weekday: spec.weekday,
        nth: spec.nth,
        ...(spec.n > 1 ? { months: spec.n } : {}),
      };
    case "lastDay":
      return spec.n > 1
        ? { kind: "monthly_last_day", months: spec.n }
        : { kind: "monthly_last_day" };
    case "afterDone":
      return { kind: "after_done", n: spec.n, unit: spec.unit };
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
  if (spec.kind === "monthWeekday") {
    const { nth, weekday } = spec;
    return nextOccurrence({ kind: "monthly_weekday", nth, weekday }, before);
  }
  if (spec.kind === "lastDay") {
    return nextOccurrence({ kind: "monthly_last_day" }, before);
  }
  return from;
}

/**
 * A repeat rule written out on its own ("every last friday", "co 2 tygodnie
 * od wykonania", "weekly"), as MCP's `repeat_text` takes it: null unless
 * the whole text, give or take punctuation, is one rule.
 */
export function parseRepeat(text: string): RepeatSpec | null {
  const whole = (found: FoundRepeat | null) =>
    found &&
    /^[\s.,;:!]*$/u.test(text.slice(0, found.start) + text.slice(found.end))
      ? found.spec
      : null;
  return whole(findRepeat(text)) ?? whole(findTrailingRepeat(text));
}
