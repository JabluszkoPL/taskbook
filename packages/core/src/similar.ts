/**
 * Duplicate warnings: is a task about to be added already there, open?
 *
 * Two tasks look like the same work when any of these holds:
 *
 *  - `jira`:  they share a Jira key (a Jira attachment, or a bare `ABC-123`
 *             in the title);
 *  - `link`:  they share a link (a URL or Slack message attachment; the
 *             URL compared with its scheme and host lowercased and a
 *             trailing `/` dropped). Slack channels do not count: many
 *             tasks live in one channel;
 *  - `title`: their titles are alike. A title is folded (case and accents),
 *             and URLs, `@mentions`, `#tags`, `/stage` words, dates, times
 *             and punctuation are taken out; what is left is a set of words.
 *             Two sets are alike when their Dice coefficient
 *             (2 * shared / (|a| + |b|)) is at least 0.8, or when the
 *             smaller one has 3 words or more and every one of them is in
 *             the other.
 *
 * Pure: callers build a {@link DuplicateProbe} for each task (the new one
 * and the open ones) and compare them.
 */
import { findDate } from "./dateText";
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
  /** `jira:ABC-1` and `url:https://...` keys. */
  keys: string[];
}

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
/** Any fixed day works: only where a date sits matters, not what it is. */
const ANY_DAY = "2026-01-01";

/** Blank out `[start, end)`, so the words either side stay apart. */
function blank(text: string, start: number, end: number): string {
  return `${text.slice(0, start)} ${text.slice(end)}`;
}

/**
 * A title's words for comparison: folded, with URLs, `@mentions`, `#tags`,
 * `/stage` words, dates, times and punctuation removed. A Jira key stays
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
  // Every date, not only the first (a bounded loop: each pass removes one).
  for (let i = 0; i < 5; i++) {
    const date = findDate(text, ANY_DAY);
    if (!date) break;
    text = blank(text, date.start, date.end);
  }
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

/** A task's probe: its title's words, its links' keys and the Jira keys in its title. */
export function duplicateProbe(
  title: string,
  attachments: readonly Pick<AttachmentData, "kind" | "url" | "key">[] = [],
): DuplicateProbe {
  const keys = new Set(titleKeys(title));
  for (const a of attachments) {
    const k = linkKey(a);
    if (k) keys.add(k);
  }
  return { words: titleWords(title), keys: [...keys] };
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
 * Whether two word sets are alike (see the file comment): their Dice
 * coefficient when they are (below 0.8 for a title that only contains the
 * other), else 0.
 */
export function titleSimilarity(
  a: readonly string[],
  b: readonly string[],
): number {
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
): SimilarMatch | null {
  const keys = new Set(a.keys);
  const shared = b.keys.filter((k) => keys.has(k));
  if (shared.some((k) => k.startsWith("jira:")))
    return { reason: "jira", score: 1 };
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
): (SimilarMatch & { item: T })[] {
  const out: (SimilarMatch & { item: T; order: number })[] = [];
  candidates.forEach((c, order) => {
    const m = compareProbes(probe, c.probe);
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
export function similarWithin(probes: readonly DuplicateProbe[]): number[][] {
  return probes.map((p, i) => {
    const same: number[] = [];
    for (let j = 0; j < i; j++) if (compareProbes(p, probes[j]!)) same.push(j);
    return same;
  });
}
