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
 * A checked box makes the task done (unless the line repeats); everything
 * else is an open task. Blank lines and Markdown rules (`---`) are skipped.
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

/**
 * `-`, `*`, `+`, `•`, en and em dashes and similar bullets, or `1.` / `1)`,
 * then a space.
 */
const BULLET = /^(?:[-*+•◦▪‣\u2013\u2014]|\d{1,3}[.)])(?:\s+|$)/u;
/** A Markdown rule or separator: `---`, `* * *`, `___`, `===`. */
const RULE = /^([-*_=])(?:\s*\1){2,}$/u;
/** `[ ]`, `[x]` (also right after a bullet). */
const BRACKET_BOX = /^\[([ xX])\](?:\s+|$)/u;
/** Ballot boxes and check marks. */
const GLYPH_BOX = /^([☐☑☒✅✔✓])\uFE0F?(?:\s+|$)/u;

/** One line read as a batch row: its marker stripped, its tick read. */
export function readQuickAddLine(line: string, index = 0): QuickAddLine {
  let text = line.trim();
  if (RULE.test(text)) return { text: "", done: false, index };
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
 * Whether quick add text is a batch: it has a line break and at least one
 * line to add. One line (even with a list marker) stays a single task, as
 * typed.
 */
export function isQuickAddBatch(text: string): boolean {
  return /[\r\n]/.test(text) && splitQuickAddLines(text).length > 0;
}

/**
 * Whether a batch line creates a done task: a ticked line does, unless it
 * repeats - then the tick is dropped and the series starts open, so the
 * rule is not lost on a closed task.
 */
export function quickAddLineDone(
  line: Pick<QuickAddLine, "done">,
  parsed: { recurrence: unknown },
): boolean {
  return line.done && !parsed.recurrence;
}
