import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type TextareaHTMLAttributes,
} from "react";
import { useAppData } from "../../lib/appData";
import {
  mentionAt,
  suggestPeople,
  type PersonSuggestion,
} from "../../lib/mention";
import { SuggestList } from "./SuggestList";

interface MentionTextareaProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "onChange" | "value"
> {
  value: string;
  onChange: (value: string) => void;
  /** Grow with the content. */
  autoGrow?: boolean;
}

/**
 * A textarea with `@` autocomplete for people: type `@ma`, pick "Maya" with
 * the arrows and Enter (or Tab), and `@maya ` is inserted. A new handle is
 * offered too; the host creates the person when the text is saved.
 */
export function MentionTextarea({
  value,
  onChange,
  autoGrow = true,
  onKeyDown,
  onBlur,
  ...rest
}: MentionTextareaProps) {
  const app = useAppData();
  const listId = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);

  const mention = mentionAt(value, caret);
  const items: PersonSuggestion[] =
    mention && dismissed !== mention.start
      ? suggestPeople(mention.query, app.people)
      : [];
  const open = items.length > 0;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!autoGrow || !el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value, autoGrow]);

  const pick = (s: PersonSuggestion) => {
    if (!mention) return;
    const before = value.slice(0, mention.start);
    const after = value.slice(caret);
    const insert = `@${s.handle} `;
    const next = before + insert + after.replace(/^\S*/, "");
    onChange(next);
    const pos = before.length + insert.length;
    setCaret(pos);
    requestAnimationFrame(() => {
      ref.current?.setSelectionRange(pos, pos);
      ref.current?.focus();
    });
  };

  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setActive((i) => (i + step + items.length) % items.length);
        return;
      }
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        // Cmd/Ctrl+Enter is the field's own action (send a comment), even
        // with the list open: close the list and let it through.
        setDismissed(mention?.start ?? null);
        onKeyDown?.(e);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pick(items[Math.min(active, items.length - 1)]!);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(mention?.start ?? null);
        return;
      }
    }
    onKeyDown?.(e);
  };

  return (
    <div className="mention-field">
      <textarea
        ref={ref}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart ?? e.target.value.length);
          setActive(0);
          setDismissed(null);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onKeyDown={handleKey}
        onBlur={(e) => {
          setDismissed(mention?.start ?? null);
          onBlur?.(e);
        }}
        {...rest}
      />
      {open && (
        <SuggestList
          id={listId}
          items={items}
          active={Math.min(active, items.length - 1)}
          onPick={pick}
          onHover={setActive}
        />
      )}
    </div>
  );
}
