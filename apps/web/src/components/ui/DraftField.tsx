import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type TextareaHTMLAttributes,
} from "react";

/**
 * A local draft of a value that lives on the server.
 *
 * - While the field has focus, nothing from the server overwrites it (a
 *   refetch after someone else's edit, our own save coming back).
 * - When it does not, it follows the server value; only a *changed* value
 *   resets it, so a refetch returning the same thing is a no-op.
 * - `commit()` reports the draft once, on blur or Enter, and only when it
 *   differs from the server value and passes `validate` (else it reverts).
 */
export function useDraftValue(
  value: string,
  onCommit: (value: string) => unknown,
  validate?: (value: string) => string | null,
  onReject?: (message: string) => void,
) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const latestValue = useRef(value);
  latestValue.current = value;
  const cancelled = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);

  const commit = (current: string, badInput = false) => {
    focused.current = false;
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(value);
      return;
    }
    if (badInput) {
      // A half-typed date or time reads as "" but is not a clear.
      setDraft(value);
      onReject?.("That date or time is not complete.");
      return;
    }
    if (current === value) return;
    const problem = validate?.(current) ?? null;
    if (problem) {
      setDraft(value);
      onReject?.(problem);
      return;
    }
    const result = onCommit(current);
    // A save that failed (the caller's promise gives null or false, e.g. a
    // handle already taken) puts the server's value back.
    if (result instanceof Promise) {
      void result.then(
        (ok) => {
          if ((ok === null || ok === false) && !focused.current)
            setDraft(latestValue.current);
        },
        () => {
          if (!focused.current) setDraft(latestValue.current);
        },
      );
    }
  };

  return {
    draft,
    setDraft,
    onFocus: () => {
      focused.current = true;
    },
    commit,
    /** Escape: forget the draft and leave the field. */
    cancel: () => {
      cancelled.current = true;
    },
  };
}

type Common = {
  /** The server value ("" for none). */
  value: string;
  /**
   * The new value, once it is final, changed and valid. Return the save's
   * promise to have the field revert when it resolves to null or false.
   */
  onCommit: (value: string) => unknown;
  /** A message when the value is not acceptable (the draft then reverts). */
  validate?: (value: string) => string | null;
  onReject?: (message: string) => void;
};

type DraftInputProps = Common &
  Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "value" | "onChange" | "onBlur" | "onFocus" | "defaultValue"
  >;

/**
 * An input that saves on blur or Enter, not on every keystroke (a date
 * field reports "0002-12-15" while the year is still being typed), and
 * reverts on Escape. Clearing it commits "".
 */
export function DraftInput({
  value,
  onCommit,
  validate,
  onReject,
  onKeyDown,
  ...rest
}: DraftInputProps) {
  const d = useDraftValue(value, onCommit, validate, onReject);
  return (
    <input
      {...rest}
      value={d.draft}
      aria-invalid={
        validate && d.draft !== value && validate(d.draft) ? true : undefined
      }
      onFocus={d.onFocus}
      onChange={(e) => d.setDraft(e.target.value)}
      onBlur={(e) =>
        d.commit(e.target.value, e.target.validity?.badInput === true)
      }
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape" && d.draft !== value) {
          e.preventDefault();
          e.stopPropagation();
          d.cancel();
          e.currentTarget.blur();
        }
        onKeyDown?.(e);
      }}
    />
  );
}

type DraftTextareaProps = Common &
  Omit<
    TextareaHTMLAttributes<HTMLTextAreaElement>,
    "value" | "onChange" | "onBlur" | "onFocus" | "defaultValue"
  >;

/**
 * A textarea that saves on blur and reverts on Escape. `autoGrow` makes it
 * as tall as its text, so nothing is ever clipped.
 */
export function DraftTextarea({
  value,
  onCommit,
  validate,
  onReject,
  onKeyDown,
  autoGrow = false,
  ...rest
}: DraftTextareaProps & { autoGrow?: boolean }) {
  const d = useDraftValue(value, onCommit, validate, onReject);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!autoGrow || !el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [d.draft, autoGrow]);
  return (
    <textarea
      {...rest}
      ref={ref}
      value={d.draft}
      onFocus={d.onFocus}
      onChange={(e) => d.setDraft(e.target.value)}
      onBlur={(e) => d.commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && d.draft !== value) {
          e.preventDefault();
          e.stopPropagation();
          d.cancel();
          e.currentTarget.blur();
        }
        onKeyDown?.(e);
      }}
    />
  );
}

/** Calendar years the app accepts (matches the host's range). */
export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;

/** Null for "" or a real YYYY-MM-DD within 2000-2100, else a message. */
export function checkDate(value: string): string | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return "Not a date.";
  const year = Number(m[1]);
  if (year < MIN_YEAR || year > MAX_YEAR)
    return `Pick a year from ${MIN_YEAR} to ${MAX_YEAR}.`;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value
    ? "Not a date."
    : null;
}

/** Null for "" or `YYYY-MM-DDTHH:MM` (seconds tolerated) in range. */
export function checkDateTime(value: string): string | null {
  if (!value) return null;
  const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:\d{2})?$/.exec(
    value,
  );
  return m ? checkDate(m[1]!) : "Not a date and time.";
}

/** Null for "" or a whole number from min to max. */
export function checkWhole(min: number, max: number) {
  return (value: string): string | null => {
    const n = Number(value);
    return Number.isInteger(n) && n >= min && n <= max
      ? null
      : `Enter a whole number from ${min} to ${max}.`;
  };
}
