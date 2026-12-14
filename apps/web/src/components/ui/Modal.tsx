import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Extra class on the panel, e.g. to widen it. */
  className?: string;
  /** The dialog's accessible name, when it should differ from the title. */
  ariaLabel?: string;
  /** A muted line under the title. */
  subtitle?: ReactNode;
  children: ReactNode;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keep React-tree events inside the dialog from reaching its owner (a row, a card). */
const stop = (e: SyntheticEvent) => e.stopPropagation();

/**
 * Accessible modal (adapted from Planner).
 *
 * - Portalled to <body>, so a transformed or stacked parent (the bulk bar, a
 *   draggable row, the task panel) can neither squeeze nor clip it, and
 *   events inside it never reach that parent's handlers.
 * - A genuine click on the backdrop closes it (`target === currentTarget`).
 * - Escape closes it; Tab and Shift-Tab stay inside it (focus trap).
 * - Opening focuses the first control; closing returns focus to whatever had
 *   it before (the opener), when that is still on the page.
 */
export function Modal({
  open,
  onClose,
  title,
  className,
  subtitle,
  ariaLabel,
  children,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  // The latest onClose, so the effect below depends on `open` alone (an
  // inline onClose would otherwise re-run it and steal focus on re-render).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      const first = panel.querySelector<HTMLElement>(FOCUSABLE);
      (first ?? panel).focus();
    }
    return () => {
      const prev = previouslyFocused.current;
      if (prev?.isConnected) prev.focus();
    };
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onCloseRef.current();
      return;
    }
    if (e.key !== "Tab") return;
    const panel = panelRef.current;
    if (!panel) return;
    const list = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!list.length) {
      e.preventDefault();
      panel.focus();
      return;
    }
    const first = list[0]!;
    const last = list[list.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panel)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      className="modal-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      onMouseDown={stop}
      onPointerDown={stop}
      onDoubleClick={stop}
      onDragStart={stop}
      onDragOver={stop}
      onDrop={stop}
      onPaste={stop}
      onKeyDown={onKeyDown}
    >
      <div
        className={className ? `modal ${className}` : "modal"}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? title}
        tabIndex={-1}
        ref={panelRef}
      >
        {title && <h3>{title}</h3>}
        {subtitle && <div className="modal-subtitle">{subtitle}</div>}
        {children}
        {/* Last in the DOM so opening still focuses the first real control;
            positioned into the corner by CSS. */}
        <button
          type="button"
          className="modal-close"
          aria-label="Close dialog"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="x" size={16} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
