/**
 * Duplicate warnings: is a task about to be added already there, open?
 *
 * Two tasks look like the same work when any of these holds:
 *
 *  - `jira`:  they share a Jira key: on a Jira attachment of both, or on
 *             one's attachment and written in the other's title
 *             (`Review ABC-123`). A key written in both titles counts only
 *             when its project (`ABC`) is one a stored Jira link uses, so
 *             `UTF-8` or `COVID-19` in two titles is no ticket; otherwise
 *             it is an ordinary title word;
 *  - `link`:  they share a link (a URL or Slack message attachment; the
 *             URL compared with its scheme and host lowercased and a
 *             trailing `/` dropped). Slack channels do not count: many
 *             tasks live in one channel;
 *  - `title`: their titles are alike. A title is folded (case and accents),
 *             and URLs, `@mentions`, `#tags`, `/stage` words, times and
 *             punctuation are taken out; what is left is a set of words.
 *             Dates stay: a typed line's date is already read out by the
 *             quick-add parser, and a stored "Monday standup" is not a
 *             "Tuesday standup". Small words (the, to, for, w, na, do...)
 *             are left out of the comparison unless nothing else is left.
 *             Two sets are alike when their Dice coefficient
 *             (2 * shared / (|a| + |b|)) is at least 0.8, or when the
 *             smaller one has 3 words or more and every one of them is in
 *             the other; never when the only words that differ are
 *             numbers ("Read chapter 5" / "Read chapter 6").
 *
 * Pure: callers build a {@link DuplicateProbe} for each task (the new one
 * and the open ones) and compare them.
 */
import { findUrls, isJiraKey } from "./links";
import { fold } from "./mentions";
import type { AttachmentData } from "./types";

export type SimilarReason = "jira" | "link" | "title";

/** Strongest first: a shared Jira key, a shared link, then a title. */
export const SIMILAR_REASONS: readonly SimilarReason[] = [
  "jira",
  "link",
  "title",
];

/** The most matches shown per task, by default. */
export const SIMILAR_LIMIT = 3;

/** Dice coefficient at or above which two titles are alike. */
export const SIMILAR_TITLE_THRESHOLD = 0.8;

/** What a task is compared by. */
export interface DuplicateProbe {
  /** Distinct normalized title words. */
  words: string[];
  /** Its attachments' `jira:ABC-1` and `url:https://...` keys. */
  keys: string[];
  /** Jira-shaped words in its title, as `jira:ABC-1` (see the file comment). */
  titleKeys: string[];
}

export interface SimilarOptions {
  /**
   * Jira projects (`ABC`) stored Jira links use: a key of one of them
   * written in two titles is the same ticket.
   */
  jiraProjects?: ReadonlySet<string>;
}

/** English and Polish small words, left out when comparing titles (folded). */
export const SIMILAR_STOP_WORDS: ReadonlySet<string> = new Set([
  "the",
  "a",
  "an",
  "to",
  "for",
  "about",
  "of",
  "in",
  "on",
  "at",
  "and",
  "with",
  "i",
  "w",
  "z",
  "na",
  "do",
  "o",
  "za",
  "dla",
  "sie",
]);

export interface SimilarMatch {
  reason: SimilarReason;
  /** 1 for a shared key; the titles' Dice coefficient for a title. */
  score: number;
}

const JIRA_IN_TEXT =
  /(?<![\p{L}\p{N}-])[A-Z][A-Z0-9]{1,9}-\d{1,7}(?![\p{L}\p{N}])/gu;
const MENTION = /@[\p{L}\p{N}._-]*/gu;
const TAG = /(?<=^|\s)[#/][\p{L}\p{N}][\p{L}\p{N}._-]*/gu;
const TIME =
  /(?<![\p{L}\p{N}])(?:(?:at|o)\s+)?\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}.,:])(?:(?:at|o)\s+)?\d{1,2}:\d{2}(?![\p{L}\p{N}])/giu;

/** Blank out `[start, end)`, so the words either side stay apart. */
function blank(text: string, start: number, end: number): string {
  return `${text.slice(0, start)} ${text.slice(end)}`;
}

/**
 * A title's words for comparison: folded, with URLs, `@mentions`, `#tags`,
 * `/stage` words, times and punctuation removed. A Jira-shaped word stays
 * one word (`abc-12`), so ABC-12 and ABC-13 differ.
 */
export function titleWords(title: string): string[] {
  let text = ` ${title} `;
  for (const found of findUrls(text).reverse())
    text = blank(text, found.start, found.end);
  const keys: string[] = [];
  text = text.replace(JIRA_IN_TEXT, (k) => {
    keys.push(k.toLowerCase());
    return " ";
  });
  text = text.replace(MENTION, " ").replace(TAG, " ").replace(TIME, " ");
  const words = fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return [...new Set([...words, ...keys])];
}

/** Uppercase scheme and host do not make another link; a trailing `/` neither. */
function normalizeUrl(url: string): string {
  const v = url.trim();
  try {
    const u = new URL(v);
    if (u.protocol === "http:" || u.protocol === "https:") {
      const path = u.pathname.replace(/\/+$/, "");
      return `${u.protocol}//${u.host}${path}${u.search}${u.hash}`;
    }
    return v.toLowerCase();
  } catch {
    return v;
  }
}

/**
 * The key an attachment is compared by: `jira:<KEY>` for a Jira ticket,
 * `url:<url>` for a link or Slack message, null for a Slack channel (or
 * nothing to compare).
 */
export function linkKey(
  a: Pick<AttachmentData, "kind" | "url" | "key">,
): string | null {
  if (a.kind === "jira") {
    const key = a.key.trim().toUpperCase();
    if (key) return `jira:${key}`;
  }
  if (a.kind === "slack_channel") return null;
  const url = a.url.trim();
  return url ? `url:${normalizeUrl(url)}` : null;
}

/** The Jira keys written in a title (`Review ABC-12` -> `jira:ABC-12`). */
export function titleKeys(title: string): string[] {
  return [...title.matchAll(JIRA_IN_TEXT)]
    .map((m) => m[0])
    .filter(isJiraKey)
    .map((k) => `jira:${k}`);
}

/** A task's probe: its title's words, its links' keys and the Jira-shaped words in its title. */
export function duplicateProbe(
  title: string,
  attachments: readonly Pick<AttachmentData, "kind" | "url" | "key">[] = [],
): DuplicateProbe {
  const keys = new Set<string>();
  for (const a of attachments) {
    const k = linkKey(a);
    if (k) keys.add(k);
  }
  return {
    words: titleWords(title),
    keys: [...keys],
    titleKeys: [...new Set(titleKeys(title))],
  };
}

/** The Jira project of a key: `ABC` for `ABC-12` (or `jira:ABC-12`). */
export function jiraProjectOf(key: string): string {
  return key.replace(/^jira:/, "").replace(/-\d+$/, "");
}

/** Words without the small ones, or all of them when nothing else is left. */
function contentWords(words: readonly string[]): string[] {
  const out = words.filter((w) => !SIMILAR_STOP_WORDS.has(w));
  return out.length ? out : [...words];
}

/** Dice coefficient of two word sets: 2 * shared / (|a| + |b|), 0 when either is empty. */
export function diceSimilarity(
  a: readonly string[],
  b: readonly string[],
): number {
  if (a.length === 0 || b.length === 0) return 0;
  const set = new Set(a);
  let shared = 0;
  for (const w of new Set(b)) if (set.has(w)) shared++;
  return (2 * shared) / (set.size + new Set(b).size);
}

/**
 * Whether two titles' word sets are alike (see the file comment): the Dice
 * coefficient of their words without small ones when they are (below 0.8
 * for a title that only contains the other), else 0.
 */
export function titleSimilarity(
  words1: readonly string[],
  words2: readonly string[],
): number {
  const a = contentWords(words1);
  const b = contentWords(words2);
  const setA = new Set(a);
  const setB = new Set(b);
  const differ = [
    ...a.filter((w) => !setB.has(w)),
    ...b.filter((w) => !setA.has(w)),
  ];
  if (differ.length > 0 && differ.every((w) => /^\d+$/.test(w))) return 0;
  const dice = diceSimilarity(a, b);
  if (dice >= SIMILAR_TITLE_THRESHOLD) return dice;
  const [small, large] = a.length <= b.length ? [a, b] : [b, a];
  if (small.length >= 3) {
    const set = new Set(large);
    // Matched, but ranked by its Dice score (below an exact title).
    if (small.every((w) => set.has(w))) return dice;
  }
  return 0;
}

/** Why two probes look like the same task, or null when they do not. */
export function compareProbes(
  a: DuplicateProbe,
  b: DuplicateProbe,
  options: SimilarOptions = {},
): SimilarMatch | null {
  const aKeys = new Set(a.keys);
  const bKeys = new Set(b.keys);
  const shared = b.keys.filter((k) => aKeys.has(k));
  const aTitle = new Set(a.titleKeys);
  const jira =
    shared.some((k) => k.startsWith("jira:")) ||
    a.titleKeys.some((k) => bKeys.has(k)) ||
    b.titleKeys.some(
      (k) =>
        aKeys.has(k) ||
        (aTitle.has(k) &&
          (options.jiraProjects?.has(jiraProjectOf(k)) ?? false)),
    );
  if (jira) return { reason: "jira", score: 1 };
  if (shared.length > 0) return { reason: "link", score: 1 };
  const score = titleSimilarity(a.words, b.words);
  return score > 0 ? { reason: "title", score } : null;
}

/**
 * The candidates most like `probe`, strongest first (a shared Jira key,
 * then a shared link, then by title score; ties keep the candidates'
 * order), at most `limit`.
 */
export function findSimilar<T>(
  probe: DuplicateProbe,
  candidates: readonly { probe: DuplicateProbe; item: T }[],
  limit = SIMILAR_LIMIT,
  options: SimilarOptions = {},
): (SimilarMatch & { item: T })[] {
  const out: (SimilarMatch & { item: T; order: number })[] = [];
  candidates.forEach((c, order) => {
    const m = compareProbes(probe, c.probe, options);
    if (m) out.push({ ...m, item: c.item, order });
  });
  const rank = (r: SimilarReason) => SIMILAR_REASONS.indexOf(r);
  return out
    .sort(
      (x, y) =>
        rank(x.reason) - rank(y.reason) ||
        y.score - x.score ||
        x.order - y.order,
    )
    .slice(0, Math.max(0, limit))
    .map(({ order: _order, ...rest }) => rest);
}

/**
 * Rows of one batch that repeat an earlier row: for each row, the indexes
 * of the earlier rows it looks like (empty when none). Only earlier rows,
 * so taking out the later line clears the warning.
 */
export function similarWithin(
  probes: readonly DuplicateProbe[],
  options: SimilarOptions = {},
): number[][] {
  return probes.map((p, i) => {
    const same: number[] = [];
    for (let j = 0; j < i; j++)
      if (compareProbes(p, probes[j]!, options)) same.push(j);
    return same;
  });
}
