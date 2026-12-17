/**
 * Multi-line quick add: a pasted list (or lines typed with Shift+Enter)
 * becomes one task per non-empty line, each parsed by `parseQuickAdd` on its
 * own. A leading list marker is not part of the title:
 *
 *   - Send deck @jess tomorrow     ->  "Send deck @jess tomorrow"
 *   * Call the bank / • Call / + Call
 *   1. Book flights / 1) Book flights
 *   [ ] Pack / - [ ] Pack / ☐ Pack
 *   [x] Pay rent / - [x] Pay rent / ☑ Pay rent / ✅ Pay rent  ->  done
 *
 * A checked box makes the task done; everything else is an open task.
 */

/** The most lines one batch may create. */
export const QUICK_ADD_MAX_LINES = 100;

export interface QuickAddLine {
  /** The line without its list marker, trimmed. */
  text: string;
  /** A checked box (`[x]`, `☑`, `✅`...) marks a done task. */
  done: boolean;
  /** Where the line sits in the pasted text, counting from 0 (blank lines too). */
  index: number;
}

/** `-`, `*`, `+`, `•` and similar bullets, or `1.` / `1)`, then a space. */
const BULLET = /^(?:[-*+•◦▪‣–]|\d{1,3}[.)])(?:\s+|$)/u;
/** `[ ]`, `[x]` (also right after a bullet). */
const BRACKET_BOX = /^\[([ xX])\](?:\s+|$)/u;
/** Ballot boxes and check marks. */
const GLYPH_BOX = /^([☐☑☒✅✔✓])\uFE0F?(?:\s+|$)/u;

/** One line read as a batch row: its marker stripped, its tick read. */
export function readQuickAddLine(line: string, index = 0): QuickAddLine {
  let text = line.trim();
  const bullet = BULLET.exec(text);
  if (bullet) text = text.slice(bullet[0].length);
  let done = false;
  const bracket = BRACKET_BOX.exec(text);
  const glyph = bracket ? null : GLYPH_BOX.exec(text);
  if (bracket) {
    done = bracket[1] !== " ";
    text = text.slice(bracket[0].length);
  } else if (glyph) {
    done = glyph[1] !== "☐";
    text = text.slice(glyph[0].length);
  }
  return { text: text.trim(), done, index };
}

/** Split text on line breaks (`\n`, `\r\n`, `\r`). */
export function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

/** Every non-empty line of `text`, read by {@link readQuickAddLine}. */
export function splitQuickAddLines(text: string): QuickAddLine[] {
  return splitLines(text)
    .map((line, i) => readQuickAddLine(line, i))
    .filter((l) => l.text !== "");
}

/**
 * Whether quick add text is a batch: it has a line break and something to
 * add. One line (even with a list marker) stays a single task, as typed.
 */
export function isQuickAddBatch(text: string): boolean {
  return /[\r\n]/.test(text) && text.trim() !== "";
}
