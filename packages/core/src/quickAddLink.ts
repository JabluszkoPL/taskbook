/**
 * The quick-add line a link carries: `taskbook://add?text=...` in the Mac
 * app, `/?quickadd=1&text=...` in a browser. Either way it is one task: line
 * breaks and tabs become spaces, other control characters go, and a line
 * longer than QUICK_ADD_LINK_MAX characters is refused rather than cut, so a
 * link never saves half of what it was sent with.
 */

/** The longest quick-add line a link may carry. */
export const QUICK_ADD_LINK_MAX = 1000;

export type QuickAddLinkText =
  { ok: true; text: string } | { ok: false; reason: string };

// Every C0 and C1 control character, DEL included.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** One clean line from a link's `text`; an empty or missing one is "". */
export function quickAddLinkText(
  raw: string | null | undefined,
): QuickAddLinkText {
  const text = String(raw ?? "")
    .replace(/[\r\n\t\v\f]+/g, " ")
    .replace(CONTROL, "")
    .replace(/ {2,}/g, " ")
    .trim();
  if (text.length > QUICK_ADD_LINK_MAX)
    return {
      ok: false,
      reason: `The text is ${text.length} characters; a link may carry ${QUICK_ADD_LINK_MAX}.`,
    };
  return { ok: true, text };
}
