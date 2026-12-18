import { useLayoutEffect, useState, type RefObject } from "react";

export interface PopupBox {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  /** The room left on the chosen side, so the popup scrolls, not spills. */
  maxHeight: number;
}

/** A popup's tallest size (the `.menu` max-height in ui.css). */
export const MAX_POPUP_HEIGHT = 320;
/** The least room a popup keeps from the window's edges. */
const EDGE_GAP = 8;
/** The space between the anchor and its popup. */
const ANCHOR_GAP = 2;

/**
 * Fixed-position box for a list popup anchored to `anchor`, kept inside the
 * window: below it, or above when a full popup doesn't fit below and there
 * is more room above; left-aligned with it, or right-aligned when that would
 * run past the window's right edge. Its height is capped by the room on its
 * side. Tracks page scroll, scroll-container scroll and resize while `open`.
 *
 * Popups are portalled to `<body>` so the tables' `overflow-x: auto` scroll
 * containers can't clip them; this is what keeps them next to their input.
 */
export function usePopupBox(
  anchor: RefObject<HTMLElement>,
  open: boolean,
  minWidth = 160,
): PopupBox | null {
  const [box, setBox] = useState<PopupBox | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(Math.max(r.width, minWidth), vw - 2 * EDGE_GAP);
      const left =
        r.left + width > vw - EDGE_GAP
          ? Math.max(EDGE_GAP, r.right - width)
          : Math.max(EDGE_GAP, r.left);
      const below = vh - r.bottom - ANCHOR_GAP - EDGE_GAP;
      const above = r.top - ANCHOR_GAP - EDGE_GAP;
      const up = below < MAX_POPUP_HEIGHT && above > below;
      const maxHeight = Math.min(
        MAX_POPUP_HEIGHT,
        Math.max(up ? above : below, 0),
      );
      setBox(
        up
          ? { left, width, maxHeight, bottom: vh - r.top + ANCHOR_GAP }
          : { left, width, maxHeight, top: r.bottom + ANCHOR_GAP },
      );
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [anchor, open, minWidth]);
  return box;
}
