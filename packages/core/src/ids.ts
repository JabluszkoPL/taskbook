/**
 * Short task ids: the first characters of a task's id, shown in the task
 * panel so a person can name a task (to the MCP, in search) without its
 * whole UUID or its title. Lookups accept any unique prefix of at least
 * SHORT_ID_MIN characters, with or without a leading `#`.
 */

/** How many characters of an id the panel shows. */
export const SHORT_ID_LENGTH = 8;
/** The shortest prefix a lookup accepts, so a short word never matches by accident. */
export const SHORT_ID_MIN = 6;

/** "3f9c2a71-0b4e-..." -> "3f9c2a71". */
export function shortId(id: string): string {
  return id.replace(/-/g, "").slice(0, SHORT_ID_LENGTH).toLowerCase();
}

/**
 * The id prefix `ref` names, or null when it doesn't look like one: `#`
 * optional, then at least SHORT_ID_MIN letters, digits or dashes and at
 * least one digit (so a plain word like "review" is never taken for an id).
 */
export function idPrefix(ref: string): string | null {
  const s = String(ref ?? "")
    .trim()
    .replace(/^#/, "")
    .replace(/-/g, "")
    .toLowerCase();
  if (s.length < SHORT_ID_MIN || !/^[a-z0-9]+$/.test(s) || !/\d/.test(s))
    return null;
  return s;
}

/** Whether `id` starts with the prefix from idPrefix. */
export function idStartsWith(id: string, prefix: string): boolean {
  return id.replace(/-/g, "").toLowerCase().startsWith(prefix);
}
