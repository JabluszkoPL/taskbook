import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import { usePopupBox } from "./usePopupBox";

export interface MenuItem {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Draws a separator above this item. */
  separator?: boolean;
  /**
   * A small heading above this item, starting a group (not focusable). The
   * group's items are described by it (aria-describedby), so a screen
   * reader says why they are listed; a separator without a heading ends
   * the group.
   */
  heading?: string;
}

interface MenuProps {
  /** The trigger's accessible name. */
  label: string;
  /** Visible trigger content; default a "more" icon. */
  trigger?: ReactNode;
  items: MenuItem[];
  className?: string;
  /** A heading inside the popup. */
  title?: string;
  /** The popup's least width in pixels (default 190). */
  width?: number;
  /** An extra class on the popup. */
  menuClassName?: string;
}

/**
 * A button that opens a list of actions (the ARIA menu button pattern).
 * Arrow keys move, Enter/Space run, Escape closes and returns focus. The list
 * is portalled to <body> so scroll containers can't clip it.
 */
export function Menu({
  label,
  trigger,
  items,
  className,
  title,
  width = 190,
  menuClassName,
}: MenuProps) {
  const id = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = usePopupBox(btnRef, open, width);
  const enabled = items
    .map((it, i) => (it.disabled ? -1 : i))
    .filter((i) => i >= 0);
  // Each item's group heading id, if it is in a headed group.
  const headingId = (i: number) => `${id}-heading-${i}`;
  let group: string | undefined;
  const describedBy = items.map((it, i) => {
    if (it.heading) group = headingId(i);
    else if (it.separator) group = undefined;
    return group;
  });

  // The list renders once its box is measured (on the first open, a render
  // after `open`), so focus it when both are there.
  const placed = box !== null;
  useEffect(() => {
    if (open && placed) listRef.current?.focus();
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !btnRef.current?.contains(t))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  };

  const run = (item: MenuItem) => {
    if (item.disabled) return;
    close();
    item.onSelect();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!enabled.length) return;
      const at = enabled.indexOf(active);
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive(enabled[(at + step + enabled.length) % enabled.length]!);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const item = items[active];
      if (item) run(item);
    } else if (e.key === "Tab") {
      close(false);
    }
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={className ?? "icon-btn"}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setActive(enabled[0] ?? 0);
          setOpen((o) => !o);
        }}
      >
        {trigger ?? <Icon name="more" size={16} />}
      </button>
      {open &&
        box &&
        createPortal(
          <div
            ref={listRef}
            id={id}
            role="menu"
            aria-label={label}
            tabIndex={-1}
            className={"menu" + (menuClassName ? " " + menuClassName : "")}
            style={box}
            onKeyDown={onKeyDown}
            onClick={(e) => e.stopPropagation()}
          >
            {title && <div className="menu-title">{title}</div>}
            {items.map((item, i) => (
              <div key={`${item.label}-${i}`}>
                {item.separator && (
                  <div className="menu-sep" role="separator" />
                )}
                {item.heading && (
                  <div
                    id={headingId(i)}
                    className="menu-heading"
                    role="presentation"
                  >
                    {item.heading}
                  </div>
                )}
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-describedby={describedBy[i]}
                  disabled={item.disabled}
                  className={
                    "menu-item" +
                    (i === active ? " active" : "") +
                    (item.danger ? " danger" : "")
                  }
                  onMouseEnter={() => setActive(i)}
                  onClick={() => run(item)}
                >
                  {item.icon && <Icon name={item.icon} size={15} />}
                  <span>{item.label}</span>
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
