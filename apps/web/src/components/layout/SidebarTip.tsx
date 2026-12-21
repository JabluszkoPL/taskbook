import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * The name bubble of the collapsed sidebar. Native `title` tooltips come
 * late or not at all (the Mac app), so while the sidebar shows icons only
 * its controls carry `data-tip` instead (`tipProps`) and this shows the
 * text beside the one under the pointer or keyboard focus, at once.
 *
 * The bubble is only for the eye (`aria-hidden`): every control keeps its
 * name for screen readers in a visually hidden label or `aria-label`.
 */

/** `data-tip` while collapsed (for the bubble), else a plain `title`. */
export function tipProps(
  collapsed: boolean,
  label: string | undefined,
): { title?: string; "data-tip"?: string } {
  if (!label) return {};
  return collapsed ? { "data-tip": label } : { title: label };
}

interface Tip {
  text: string;
  left: number;
  top: number;
}

/** Room between the sidebar's control and the bubble. */
const GAP = 8;

export function SidebarTip({
  root,
  enabled,
}: {
  root: RefObject<HTMLElement | null>;
  enabled: boolean;
}) {
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) {
      setTip(null);
      return;
    }
    let target: HTMLElement | null = null;

    const show = (from: EventTarget | null) => {
      const hit =
        from instanceof Element
          ? from.closest<HTMLElement>("[data-tip]")
          : null;
      if (!hit || !el.contains(hit)) return hide();
      if (hit === target) return;
      target = hit;
      const r = hit.getBoundingClientRect();
      setTip({
        text: hit.dataset.tip ?? "",
        left: r.right + GAP,
        top: r.top + r.height / 2,
      });
    };
    const hide = () => {
      target = null;
      setTip(null);
    };

    const onOver = (e: MouseEvent) => show(e.target);
    const onFocus = (e: FocusEvent) => {
      // A click focuses too: only keyboard focus shows the bubble.
      if (e.target instanceof Element && e.target.matches(":focus-visible"))
        show(e.target);
    };
    const onOut = (e: MouseEvent | FocusEvent) => {
      const to = e.relatedTarget;
      if (to instanceof Node && target?.contains(to)) return;
      hide();
    };

    el.addEventListener("mouseover", onOver);
    el.addEventListener("mouseout", onOut);
    el.addEventListener("focusin", onFocus);
    el.addEventListener("focusout", onOut);
    el.addEventListener("pointerdown", hide);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      el.removeEventListener("mouseover", onOver);
      el.removeEventListener("mouseout", onOut);
      el.removeEventListener("focusin", onFocus);
      el.removeEventListener("focusout", onOut);
      el.removeEventListener("pointerdown", hide);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
      setTip(null);
    };
  }, [root, enabled]);

  if (!tip) return null;
  return createPortal(
    <div
      className="sidebar-tip"
      role="presentation"
      aria-hidden="true"
      style={{ left: tip.left, top: tip.top }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}
