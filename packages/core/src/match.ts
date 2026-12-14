/**
 * Fuzzy name matching for `#project` and `/stage` in quick add, and exact
 * (case-insensitive) matching for MCP arguments.
 */
import { fold } from "./mentions";

/** Folded, with everything but letters and digits removed: "Third Party (3PS)" -> "thirdparty3ps". */
export function compact(text: string): string {
  return fold(text).replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Folded words: "Third Party Slots (3PS)" -> ["third", "party", "slots", "3ps"]. */
export function words(text: string): string[] {
  return fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Trimmed, lowercase, single-spaced: how exact-name lookups compare. */
export function normName(text: string): string {
  return String(text ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * How well `query` names `name`, 0 = not at all. Exact (ignoring case,
 * accents and punctuation) beats a whole word, which beats a prefix, which
 * beats initials, which beats a substring.
 */
export function fuzzyScore(query: string, name: string): number {
  const q = compact(query);
  const n = compact(name);
  if (!q || !n) return 0;
  if (q === n) return 100;
  const ws = words(name);
  if (ws.includes(q)) return 80;
  if (n.startsWith(q) && q.length >= 2) return 70;
  if (ws.some((w) => w.startsWith(q)) && q.length >= 2) return 60;
  const initials = ws.map((w) => w[0]).join("");
  if (initials.length >= 2 && initials.startsWith(q) && q.length >= 2)
    return 50;
  if (n.includes(q) && q.length >= 3) return 40;
  return 0;
}

/** The best fuzzy match, or null. Earlier items win ties. */
export function bestMatch<T>(
  query: string,
  items: readonly T[],
  nameOf: (item: T) => string,
): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const item of items) {
    const s = fuzzyScore(query, nameOf(item));
    if (s > bestScore) {
      best = item;
      bestScore = s;
    }
  }
  return best;
}
