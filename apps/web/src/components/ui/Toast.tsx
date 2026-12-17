import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";

const TOAST_DURATION_MS = 2500;
/** Errors and toasts with an action stay up longer. */
const LONG_TOAST_DURATION_MS = 5000;

export interface ToastOptions {
  isError?: boolean;
  /** A button in the toast, e.g. "Open" for a task just added. */
  action?: { label: string; onClick: () => void; title?: string };
  /** How long it stays up, in ms (default: by kind, see above). */
  durationMs?: number;
  /**
   * A toast of the same group showing now gives way to this one (the undo
   * toasts: only the newest change offers Undo on screen).
   */
  group?: string;
}

interface ToastItem {
  id: number;
  message: string;
  isError: boolean;
  action?: ToastOptions["action"];
  group?: string;
}

type ShowToast = (message: string, opts?: ToastOptions) => void;

const ToastContext = createContext<{
  showToast: ShowToast;
  toasts: ToastItem[];
  dismiss: (id: number) => void;
} | null>(null);

/**
 * Holds toast state and provides showToast() (adapted from Planner). Mount
 * <ToastProvider> near the root and one <ToastHost/> inside it.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback<ShowToast>(
    (message, opts = {}) => {
      const id = nextId.current++;
      const { group } = opts;
      setToasts((current) => [
        ...current
          .filter((t) => group === undefined || t.group !== group)
          .slice(-3),
        { id, message, isError: !!opts.isError, action: opts.action, group },
      ]);
      setTimeout(
        () => dismiss(id),
        opts.durationMs ??
          (opts.isError || opts.action
            ? LONG_TOAST_DURATION_MS
            : TOAST_DURATION_MS),
      );
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ showToast, toasts, dismiss }}>
      {children}
    </ToastContext.Provider>
  );
}

export function ToastHost() {
  const ctx = useContext(ToastContext);
  if (!ctx) return null;
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {ctx.toasts.map((t) => (
        <div key={t.id} className={"toast" + (t.isError ? " toast-error" : "")}>
          <span className="toast-message" title={t.message}>
            {t.message}
          </span>
          {t.action && (
            <button
              type="button"
              className="toast-action"
              title={t.action.title}
              onClick={() => {
                t.action?.onClick();
                ctx.dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function useToast(): ShowToast {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a <ToastProvider>");
  return ctx.showToast;
}
