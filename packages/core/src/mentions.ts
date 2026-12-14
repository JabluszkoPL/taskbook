/**
 * `@mentions` and person handles.
 *
 * A handle is lowercase letters, digits, `.`, `_` and `-`, starting with a
 * letter or digit. Mentions are found in titles and notes; an `@` inside a
 * word (an email address) is not a mention.
 */

const MENTION = /(^|[^\p{L}\p{N}_.@/-])@([\p{L}\p{N}][\p{L}\p{N}._-]*)/gu;

/** Slack-style broadcasts, never people. */
export const BROADCAST_HANDLES: ReadonlySet<string> = new Set([
  "here",
  "channel",
  "everyone",
]);

/** Polish (and a few other) letters that NFD does not split into ASCII. */
const FOLD: Record<string, string> = {
  ł: "l",
  Ł: "l",
  ø: "o",
  Ø: "o",
  ß: "ss",
  æ: "ae",
  đ: "d",
};

/** Lowercase ASCII-ish form of a name, for handles and fuzzy matching. */
export function fold(text: string): string {
  return text
    .replace(/[łŁøØßæđ]/g, (c) => FOLD[c] ?? c)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

/** Clean a handle: no leading `@`, folded, only allowed characters. */
export function normalizeHandle(raw: string): string {
  return fold(raw.trim().replace(/^@+/, ""))
    .replace(/[^a-z0-9._-]+/g, "")
    .replace(/^[._-]+|[._-]+$/g, "");
}

export function isValidHandle(handle: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*$/.test(handle) && !/[._-]$/.test(handle);
}

/**
 * The handles mentioned in `text`, lowercase, in order of first appearance,
 * without duplicates. Trailing punctuation (`@jess.` at the end of a
 * sentence) is not part of the handle; `@here`, `@channel` and `@everyone`
 * are not people.
 */
export function extractMentions(text: string): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(MENTION)) {
    const handle = normalizeHandle(m[2]);
    if (handle && !BROADCAST_HANDLES.has(handle)) seen.add(handle);
  }
  return [...seen];
}

/**
 * A display name for a person created from a mention: `@jess` -> "Jess",
 * `@anna.k` -> "Anna K".
 */
export function nameFromHandle(handle: string): string {
  return normalizeHandle(handle)
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * A unique handle for a new person called `name`: the first name if free,
 * then first name + last initial, then the full name joined by dots, then a
 * number. `taken` holds existing handles (lowercase).
 */
export function handleFromName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const words = fold(name)
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]+/g, ""))
    .filter(Boolean);
  if (words.length === 0) words.push("person");
  const candidates = [words[0]];
  if (words.length > 1) {
    candidates.push(words[0] + words[words.length - 1][0]);
    candidates.push(words.join("."));
  }
  for (const c of candidates) if (!used.has(c)) return c;
  const base = candidates[candidates.length - 1];
  for (let i = 2; ; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`;
}
