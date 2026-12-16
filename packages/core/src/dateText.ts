/**
 * Finding a due date in free text, in English and Polish.
 *
 * Used by the quick-add parser (the first date in a line) and by MCP tools
 * (a whole value such as "jutro" or "20 grudnia"). Recognised, case and
 * Polish diacritics ignored ("Jutro", "dzis", "środę" = "srode"):
 *
 *  - relative     today, tdy, tonight, tomorrow, tmr, tmrw, day after
 *                 tomorrow; dziś, dzis, dzisiaj, jutro, jutra, pojutrze
 *  - weekdays     monday..sunday anywhere; mon..sun only after on / next /
 *                 this or as the last word; Polish poniedziałek..niedziela in
 *                 their usual forms (piątek, piątku, środę, środy...), short
 *                 pon / wt / śr / czw / pt / sob / nd only after w / we or
 *                 as the last word. "next fri", "w przyszły piątek",
 *                 "następna środa" = that day next week; "this fri",
 *                 "w ten piątek", "najbliższy piątek" = today if it is one.
 *  - periods      next week, przyszły tydzień, w przyszłym tygodniu (next
 *                 Monday); next month, w przyszłym miesiącu (the 1st); end
 *                 of week / eow, koniec tygodnia (Friday); end of month /
 *                 eom, koniec miesiąca; weekend, this weekend, w weekend
 *                 (Saturday; a bare "weekend" stays text)
 *  - offsets      +3d, +2w, in 3 days, in two weeks, in a month, 3 days from
 *                 now; za 3 dni, za tydzień, za dwa tygodnie, za miesiąc
 *  - numeric      2026-12-20, 2026/12/20, 20.12.2026, 20/12/2026,
 *                 20-12-2026, 20.12 and 20/12 (two digits each, so "2.5" or
 *                 "build 3.12" stay text); a slash date that cannot be day
 *                 first is read month first (12/20); `📅 2026-12-20`
 *  - month names  20 December, Dec 20, December 20th, 20th of December,
 *                 20 grudnia, 1 maja 2027, 20 gru; a year is optional
 *  - day of month the 5th, on the 20th (next time that day comes)
 *
 * A date with no year is the next time it comes (today counts). A
 * connecting word before the date goes with it: on, by, due, until, till,
 * for; Polish w, we, do, na, od, dnia. Numbers glued to dots (1.2.3) and
 * `@mentions` are never dates. Pure: the caller passes today.
 */
import {
  addDays,
  addMonths,
  dateParts,
  daysInMonth,
  isIsoDate,
  isoWeekday,
  makeDate,
  nextMonday,
  nextWeekday,
} from "./dates";
import type { IsoDate } from "./types";

const POLISH: Record<string, string> = {
  ą: "a",
  ć: "c",
  ę: "e",
  ł: "l",
  ń: "n",
  ó: "o",
  ś: "s",
  ź: "z",
  ż: "z",
};

/**
 * Lower case without Polish diacritics, one UTF-16 unit for one, so a match
 * in the folded text has the same offsets in the original.
 */
export function foldSameLength(text: string): string {
  let out = "";
  for (const ch of text) {
    // Iterating by code point; surrogate pairs stay as they are.
    if (ch.length !== 1) {
      out += ch;
      continue;
    }
    const lower = ch.toLowerCase();
    const one = lower.length === 1 ? lower : ch;
    out += POLISH[one] ?? one;
  }
  return out;
}

const L = "\\p{L}\\p{N}";
const B = `(?<![${L}])`;
const A = `(?![${L}])`;
/** A weekday or month name is a word on its own (not "Monday-ish", "Monday.com"). */
const W = `(?![${L}-]|\\.[${L}])`;
/** Not glued to a number like 1.2.3 or 2,5. */
const NB = `(?<![${L}.,:/-])`;
const NA = `(?![${L}]|[.,:/-]\\d)`;

type Lang = "en" | "pl" | "any";

interface DateRule {
  re: RegExp;
  lang: Lang;
  read(m: RegExpExecArray, today: IsoDate): IsoDate | null;
}

const alt = (keys: Iterable<string>) =>
  [...keys].sort((a, b) => b.length - a.length).join("|");

/* -------------------------------- weekdays -------------------------------- */

const EN_FULL: Record<string, number> = {
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sunday: 7,
};
const EN_SHORT: Record<string, number> = {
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
/** Folded Polish forms: nominative, accusative (w środę), genitive (do piątku). */
const PL_FULL: Record<string, number> = {
  poniedzialek: 1,
  poniedzialku: 1,
  wtorek: 2,
  wtorku: 2,
  sroda: 3,
  srode: 3,
  srody: 3,
  czwartek: 4,
  czwartku: 4,
  piatek: 5,
  piatku: 5,
  sobota: 6,
  sobote: 6,
  soboty: 6,
  niedziela: 7,
  niedziele: 7,
  niedzieli: 7,
};
const PL_SHORT: Record<string, number> = {
  pon: 1,
  pn: 1,
  wt: 2,
  sr: 3,
  czw: 4,
  pt: 5,
  sob: 6,
  nd: 7,
  niedz: 7,
};
const WEEKDAY: Record<string, number> = {
  ...EN_FULL,
  ...EN_SHORT,
  ...PL_FULL,
  ...PL_SHORT,
};
/** Folded weekday words (1 = Monday) by language, for repeat rules. */
export const WEEKDAY_WORDS: Readonly<
  Record<"en" | "pl", Readonly<Record<string, number>>>
> = {
  en: { ...EN_FULL, ...EN_SHORT },
  pl: { ...PL_FULL, ...PL_SHORT },
};
const EN_ANY = alt([...Object.keys(EN_FULL), ...Object.keys(EN_SHORT)]);
const PL_ANY = alt([...Object.keys(PL_FULL), ...Object.keys(PL_SHORT)]);
const weekday = (name: string) => WEEKDAY[name];

/** The named day in next calendar week (Monday to Sunday). */
const inNextWeek = (today: IsoDate, day: number) =>
  addDays(nextMonday(today), day - 1);
/** Today if it is that day, else the next one. */
const thisOrNext = (today: IsoDate, day: number) =>
  isoWeekday(today) === day ? today : nextWeekday(today, day);

/* --------------------------------- months --------------------------------- */

const MONTH: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
  // Polish, genitive (20 grudnia) and nominative (grudzień 20), folded.
  stycznia: 1,
  styczen: 1,
  lutego: 2,
  luty: 2,
  marca: 3,
  marzec: 3,
  kwietnia: 4,
  kwiecien: 4,
  maja: 5,
  maj: 5,
  czerwca: 6,
  czerwiec: 6,
  lipca: 7,
  lipiec: 7,
  sierpnia: 8,
  sierpien: 8,
  wrzesnia: 9,
  wrzesien: 9,
  pazdziernika: 10,
  pazdziernik: 10,
  listopada: 11,
  listopad: 11,
  grudnia: 12,
  grudzien: 12,
  sty: 1,
  lut: 2,
  kwi: 4,
  cze: 6,
  lip: 7,
  wrz: 9,
  paz: 10,
  lis: 11,
  gru: 12,
};
const MONTH_ALT = alt(Object.keys(MONTH));
/** "Dec." or "gru." may carry a dot. */
const MON = `(${MONTH_ALT})\\.?${W}`;
const ORD = "(?:st|nd|rd|th)?";
const YEAR = `(?:,?\\s+(\\d{4})(?:\\s*r\\.?)?${A})?`;

/** Day and month, with or without a year: null when impossible. */
function dayMonth(
  day: number,
  month: number,
  year: string | undefined,
  today: IsoDate,
): IsoDate | null {
  if (year !== undefined) {
    const d = makeDate(Number(year), month, day);
    const p = dateParts(d);
    return p.day === day && p.month === month && isIsoDate(d) ? d : null;
  }
  return dayMonthToDate(day, month, today);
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

/** The next date on or after today that is that day of a month. */
function nextDayOfMonth(day: number, today: IsoDate): IsoDate | null {
  if (day < 1 || day > 31) return null;
  const { year, month } = dateParts(today);
  for (let i = 0; i < 12; i++) {
    const y = year + Math.floor((month - 1 + i) / 12);
    const m = ((month - 1 + i) % 12) + 1;
    if (day > daysInMonth(y, m)) continue;
    const d = makeDate(y, m, day);
    if (d >= today) return d;
  }
  return null;
}

/* --------------------------------- numbers -------------------------------- */

/** Folded number words, English and Polish ("a" / "an" = 1). */
export const NUMBER_WORDS: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  jeden: 1,
  jedna: 1,
  dwa: 2,
  dwie: 2,
  trzy: 3,
  cztery: 4,
  piec: 5,
  szesc: 6,
  siedem: 7,
  osiem: 8,
  dziewiec: 9,
  dziesiec: 10,
};
const NUM = `(\\d{1,3}|${alt(Object.keys(NUMBER_WORDS))})`;
const count = (s: string | undefined) =>
  s === undefined ? 1 : /^\d+$/.test(s) ? Number(s) : (NUMBER_WORDS[s] ?? 1);

function offset(
  today: IsoDate,
  n: number,
  unit: "d" | "w" | "m",
): IsoDate | null {
  if (n > 3650) return null;
  if (unit === "m") return addMonths(today, n);
  return addDays(today, n * (unit === "w" ? 7 : 1));
}
const EN_UNIT = (u: string): "d" | "w" | "m" =>
  u.startsWith("w") ? "w" : u.startsWith("m") ? "m" : "d";
/** dzień/dni/dnia, tydzień/tygodnie/tygodni, miesiąc/miesiące/miesięcy. */
const PL_UNIT = (u: string): "d" | "w" | "m" =>
  u.startsWith("t") ? "w" : u.startsWith("m") ? "m" : "d";

/* ---------------------------------- rules --------------------------------- */

/** przyszły / przyszła / przyszłą / następny / następną ..., folded. */
const NEXT_PL_RE = "(?:przyszl[yae]|nastepn[yae])";

const endOfWeek = (today: IsoDate) =>
  isoWeekday(today) <= 5 ? thisOrNext(today, 5) : nextWeekday(today, 5);
const endOfMonth = (today: IsoDate) => {
  const { year, month } = dateParts(today);
  return makeDate(year, month, daysInMonth(year, month));
};
const nextMonthFirst = (today: IsoDate) => {
  const { year, month } = dateParts(today);
  return makeDate(year, month + 1, 1);
};
const weekend = (today: IsoDate) =>
  isoWeekday(today) >= 6 ? today : nextWeekday(today, 6);

export const DATE_RULES: readonly DateRule[] = [
  {
    re: new RegExp(`📅\\s*(\\d{4}-\\d{2}-\\d{2})${A}`, "gu"),
    lang: "any",
    read: (m) => (isIsoDate(m[1]) ? m[1] : null),
  },
  {
    // 2026-12-20, 2026/12/20; "2026-12-30-beta" is a version, not a date.
    re: new RegExp(
      `${NB}(\\d{4})([-/])(\\d{1,2})\\2(\\d{1,2})(?![${L}-]|[.,:/]\\d)`,
      "gu",
    ),
    lang: "any",
    read: (m) => dayMonth(Number(m[4]), Number(m[3]), m[1], ""),
  },
  {
    // 20.12.2026, 20/12/2026, 20-12-2026 (US 12/20/2026 when day first fails).
    re: new RegExp(`${NB}(\\d{1,2})([./-])(\\d{1,2})\\2(\\d{4})${NA}`, "gu"),
    lang: "any",
    read: (m) =>
      dayMonth(Number(m[1]), Number(m[3]), m[4], "") ??
      (m[2] === "/" ? dayMonth(Number(m[3]), Number(m[1]), m[4], "") : null),
  },
  {
    // 20.12 and 20/12, two digits each; a trailing "20.12." dot goes too.
    re: new RegExp(
      `${NB}(\\d{2})([./])(\\d{2})(?:(?<=\\.\\d{2})\\.(?=\\s|$))?${NA}`,
      "gu",
    ),
    lang: "any",
    read: (m, today) =>
      dayMonthToDate(Number(m[1]), Number(m[3]), today) ??
      (m[2] === "/" ? dayMonthToDate(Number(m[3]), Number(m[1]), today) : null),
  },
  {
    // 20 December, 20th of December, 20 grudnia 2027 r.
    re: new RegExp(
      `${NB}(\\d{1,2})${ORD}\\.?\\s*(?:of\\s+)?${MON}${YEAR}`,
      "gu",
    ),
    lang: "any",
    read: (m, today) => dayMonth(Number(m[1]), MONTH[m[2]], m[3], today),
  },
  {
    // December 20, Dec 20th, 2027
    re: new RegExp(
      `${B}${MON}\\s*(?:the\\s+)?(\\d{1,2})${ORD}${A}${YEAR}`,
      "gu",
    ),
    lang: "any",
    read: (m, today) => dayMonth(Number(m[2]), MONTH[m[1]], m[3], today),
  },
  {
    re: new RegExp(`${B}(?:on\\s+)?the\\s+(\\d{1,2})(?:st|nd|rd|th)${A}`, "gu"),
    lang: "en",
    read: (m, today) => nextDayOfMonth(Number(m[1]), today),
  },
  {
    re: new RegExp(`${B}day\\s+after\\s+tomorrow${A}`, "gu"),
    lang: "en",
    read: (_m, today) => addDays(today, 2),
  },
  {
    re: new RegExp(`${B}(?:today|tdy|tonight)${A}`, "gu"),
    lang: "en",
    read: (_m, today) => today,
  },
  {
    re: new RegExp(`${B}(?:tomorrow|tmrw|tmr)${A}`, "gu"),
    lang: "en",
    read: (_m, today) => addDays(today, 1),
  },
  {
    re: new RegExp(`${B}(?:dzisiaj|dzis)${A}`, "gu"),
    lang: "pl",
    read: (_m, today) => today,
  },
  {
    re: new RegExp(`${B}pojutrze${A}`, "gu"),
    lang: "pl",
    read: (_m, today) => addDays(today, 2),
  },
  {
    re: new RegExp(`${B}(?:jutro|jutra)${A}`, "gu"),
    lang: "pl",
    read: (_m, today) => addDays(today, 1),
  },
  {
    re: new RegExp(`${B}(?:next\\s+week|nxt\\s+week)${A}`, "gu"),
    lang: "en",
    read: (_m, today) => nextMonday(today),
  },
  {
    re: new RegExp(
      `${B}(?:${NEXT_PL_RE}\\s+tydzien|(?:w\\s+)?(?:przyszlym|nastepnym)\\s+tygodniu)${A}`,
      "gu",
    ),
    lang: "pl",
    read: (_m, today) => nextMonday(today),
  },
  {
    re: new RegExp(`${B}next\\s+month${A}`, "gu"),
    lang: "en",
    read: (_m, today) => nextMonthFirst(today),
  },
  {
    re: new RegExp(
      `${B}(?:${NEXT_PL_RE}\\s+miesiac|(?:w\\s+)?(?:przyszlym|nastepnym)\\s+miesiacu)${A}`,
      "gu",
    ),
    lang: "pl",
    read: (_m, today) => nextMonthFirst(today),
  },
  {
    re: new RegExp(
      `${B}(?:(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?week|eow)${A}`,
      "gu",
    ),
    lang: "en",
    read: (_m, today) => endOfWeek(today),
  },
  {
    re: new RegExp(
      `${B}(?:(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?month|eom)${A}`,
      "gu",
    ),
    lang: "en",
    read: (_m, today) => endOfMonth(today),
  },
  {
    re: new RegExp(
      `${B}(?:(?:na\\s+|do\\s+)?kon(?:iec|ca)\\s+tygodnia)${A}`,
      "gu",
    ),
    lang: "pl",
    read: (_m, today) => endOfWeek(today),
  },
  {
    re: new RegExp(
      `${B}(?:(?:na\\s+|do\\s+)?kon(?:iec|ca)\\s+miesiaca)${A}`,
      "gu",
    ),
    lang: "pl",
    read: (_m, today) => endOfMonth(today),
  },
  {
    // Not a bare "weekend", so "Plan weekend trip" keeps its title.
    re: new RegExp(
      `${B}(?:this|(?:on|over)\\s+the|(?:w|na)(?:\\s+ten)?|ten)\\s+weekend${A}`,
      "gu",
    ),
    lang: "any",
    read: (_m, today) => weekend(today),
  },
  {
    re: new RegExp(`${B}(?:next|nxt)\\s+(${EN_ANY})${W}`, "gu"),
    lang: "en",
    read: (m, today) => inNextWeek(today, weekday(m[1])),
  },
  {
    re: new RegExp(`${B}${NEXT_PL_RE}\\s+(${PL_ANY})${W}`, "gu"),
    lang: "pl",
    read: (m, today) => inNextWeek(today, weekday(m[1])),
  },
  {
    re: new RegExp(
      `${B}(?:this|coming|this\\s+coming)\\s+(${EN_ANY})${W}`,
      "gu",
    ),
    lang: "en",
    read: (m, today) => thisOrNext(today, weekday(m[1])),
  },
  {
    re: new RegExp(`${B}(?:ten|ta|te|najblizsz[yae])\\s+(${PL_ANY})${W}`, "gu"),
    lang: "pl",
    read: (m, today) => thisOrNext(today, weekday(m[1])),
  },
  {
    // Full names anywhere as a word; short ones only after "on" or as the
    // last word, so "Sun icon redesign" keeps its title.
    re: new RegExp(
      `${B}(?:(${alt(Object.keys(EN_FULL))})${W}|on\\s+(${alt(Object.keys(EN_SHORT))})${W}|(${alt(Object.keys(EN_SHORT))})(?=\\s*$))`,
      "gu",
    ),
    lang: "en",
    read: (m, today) => nextWeekday(today, weekday(m[1] ?? m[2] ?? m[3])),
  },
  {
    re: new RegExp(
      `${B}(?:(${alt(Object.keys(PL_FULL))})${W}|we?\\s+(${alt(Object.keys(PL_SHORT))})\\.?${W}|(${alt(Object.keys(PL_SHORT))})\\.?(?=\\s*$))`,
      "gu",
    ),
    lang: "pl",
    read: (m, today) => nextWeekday(today, weekday(m[1] ?? m[2] ?? m[3])),
  },
  {
    re: new RegExp(`(?<![${L}+])\\+(\\d{1,3})\\s*([dw])${A}`, "gu"),
    lang: "any",
    read: (m, today) => offset(today, Number(m[1]), m[2] === "w" ? "w" : "d"),
  },
  {
    re: new RegExp(`${B}in\\s+${NUM}\\s+(days?|weeks?|months?)${A}`, "gu"),
    lang: "en",
    read: (m, today) => offset(today, count(m[1]), EN_UNIT(m[2])),
  },
  {
    re: new RegExp(
      `${B}${NUM}\\s+(days?|weeks?|months?)\\s+from\\s+(?:now|today)${A}`,
      "gu",
    ),
    lang: "en",
    read: (m, today) => offset(today, count(m[1]), EN_UNIT(m[2])),
  },
  {
    // za tydzień, za 3 dni, za dwa tygodnie, za miesiąc
    re: new RegExp(
      `${B}za\\s+(?:${NUM}\\s+)?(dzien|dni|dnia|tydzien|tygodnie|tygodni|miesiac|miesiace|miesiecy)${A}`,
      "gu",
    ),
    lang: "pl",
    read: (m, today) => offset(today, count(m[1]), PL_UNIT(m[2])),
  },
];

const LEAD: Record<Lang, string> = {
  en: "(?:due\\s+)?(?:on|by|until|till|for)|due",
  pl: "we?|do|na|od|dnia",
  any: "(?:due\\s+)?(?:on|by|until|till|for)|due|we?|do|na|od|dnia",
};
const LEAD_RE: Record<Lang, RegExp> = {
  en: new RegExp(`${B}(?:${LEAD.en})\\s+$`, "u"),
  pl: new RegExp(`${B}(?:${LEAD.pl})\\s+$`, "u"),
  any: new RegExp(`${B}(?:${LEAD.any})\\s+$`, "u"),
};

export interface FoundDate {
  /** Offsets in the text searched, a leading "on" / "w" included. */
  start: number;
  end: number;
  value: IsoDate;
}

/**
 * The earliest date in `text` (every match of every rule is tried, so an
 * impossible 31.02 does not hide a later 20.12). Pass text with mentions
 * already blanked out; offsets are the same as in `text`.
 */
export function findDate(text: string, today: IsoDate): FoundDate | null {
  const folded = foldSameLength(text);
  let best: (FoundDate & { lang: Lang }) | null = null;
  for (const rule of DATE_RULES) {
    for (const m of folded.matchAll(rule.re)) {
      const value = rule.read(m, today);
      if (value === null || !isIsoDate(value)) continue;
      if (!best || m.index < best.start) {
        best = {
          start: m.index,
          end: m.index + m[0].length,
          value,
          lang: rule.lang,
        };
      }
      break;
    }
  }
  if (!best) return null;
  const lead = LEAD_RE[best.lang].exec(folded.slice(0, best.start));
  return {
    start: lead ? lead.index : best.start,
    end: best.end,
    value: best.value,
  };
}

/**
 * A whole value read as a date: `2026-12-20`, "jutro", "next friday",
 * "20 grudnia". Null when there is no date or other words are left over.
 */
export function parseDateText(text: string, today: IsoDate): IsoDate | null {
  const trimmed: string = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return isIsoDate(trimmed) ? trimmed : null;
  }
  const found = findDate(trimmed, today);
  if (!found) return null;
  const rest = `${trimmed.slice(0, found.start)} ${trimmed.slice(found.end)}`;
  return /^[\s.,]*$/.test(rest) ? found.value : null;
}
