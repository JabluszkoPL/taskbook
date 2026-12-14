/**
 * `@` autocomplete: where the mention being typed starts, and which people
 * match it. Matching folds accents (core's `fold`), so `@lukasz` finds
 * "Łukasz".
 */
import type { PersonView } from "@taskbook/contracts";
import { fold, nameFromHandle, normalizeHandle, type ID } from "@taskbook/core";

const OPEN_MENTION = /(^|[^\p{L}\p{N}_.@/-])@([\p{L}\p{N}._-]*)$/u;

/** The `@partial` right before the caret, or null. */
export function mentionAt(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const m = OPEN_MENTION.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: m.index + m[1].length, query: m[2] };
}

export interface PersonSuggestion {
  /** Null for "create a new person with this handle". */
  person: PersonView | null;
  handle: string;
  label: string;
}

export function suggestPeople(
  query: string,
  people: readonly PersonView[],
  exclude: ReadonlySet<ID> = new Set(),
  limit = 6,
): PersonSuggestion[] {
  const q = fold(query.trim().replace(/^@/, ""));
  const scored: PersonSuggestion[] = people
    .filter((p) => !exclude.has(p.id))
    .map((p) => {
      const handle = p.handle;
      const name = fold(p.name);
      let score = 0;
      if (!q) score = 1;
      else if (handle === q) score = 100;
      else if (handle.startsWith(q)) score = 80;
      else if (name.startsWith(q)) score = 70;
      else if (name.split(/\s+/).some((w) => w.startsWith(q))) score = 60;
      else if (handle.includes(q) || name.includes(q)) score = 30;
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map(({ p }) => ({
      person: p,
      handle: p.handle,
      label: `${p.name} @${p.handle}`,
    }));
  const handle = normalizeHandle(query);
  if (handle && !people.some((p) => p.handle === handle)) {
    scored.push({
      person: null,
      handle,
      label: `Create ${nameFromHandle(handle)} (@${handle})`,
    });
  }
  return scored;
}
