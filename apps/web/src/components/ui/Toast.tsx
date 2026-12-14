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
  action?: { label: string; onClick: () => void };
}

interface ToastItem {
  id: number;
  message: string;
  isError: boolean;
  action?: ToastOptions["action"];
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
      setToasts((current) => [
        ...current.slice(-3),
        { id, message, isError: !!opts.isError, action: opts.action },
      ]);
      setTimeout(
        () => dismiss(id),
        opts.isError || opts.action
          ? LONG_TOAST_DURATION_MS
          : TOAST_DURATION_MS,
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
          <span>{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="toast-action"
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
