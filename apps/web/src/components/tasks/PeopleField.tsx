import { useId, useState, type KeyboardEvent } from "react";
import type { Person } from "@taskbook/core";
import { Link } from "react-router-dom";
import { useAppData } from "../../lib/appData";
import { suggestPeople, type PersonSuggestion } from "../../lib/mention";
import { Avatar } from "../ui/IconTile";
import { Icon } from "../ui/Icon";
import { personColor } from "./bits";
import { SuggestList } from "./SuggestList";

interface PeopleFieldProps {
  people: Person[];
  onAdd: (pick: { personId?: string; handle?: string }) => void;
  onRemove: (person: Person) => void;
  id?: string;
  /** The input's accessible name. Default "Add person". */
  inputLabel?: string;
  /** Placeholder while there are no people. */
  placeholder?: string;
  /** Placeholder once there are some. Default "Add…". */
  morePlaceholder?: string;
  /** A chip's remove button name. Default "Remove <name>". */
  removeLabel?: (person: Person) => string;
  /** When given, each chip offers "Add to 1:1 with <name>". */
  onTalkAbout?: (person: Person) => void;
}

/**
 * People on a task as chips, plus an input with `@` autocomplete: pick a
 * known person, or Enter on a new name to create them.
 */
export function PeopleField({
  people,
  onAdd,
  onRemove,
  id,
  inputLabel = "Add person",
  placeholder = "@ Add a person",
  morePlaceholder = "Add…",
  removeLabel = (p) => `Remove ${p.name}`,
  onTalkAbout,
}: PeopleFieldProps) {
  const app = useAppData();
  const listId = useId();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const linked = new Set(people.map((p) => p.id));
  const items: PersonSuggestion[] =
    focused && text.trim() ? suggestPeople(text, app.people, linked) : [];
  const open = items.length > 0;

  const pick = (s: PersonSuggestion) => {
    onAdd(s.person ? { personId: s.person.id } : { handle: s.handle });
    setText("");
    setActive(0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open) pick(items[Math.min(active, items.length - 1)]!);
    } else if (e.key === "Escape" && text) {
      e.stopPropagation();
      setText("");
    } else if (e.key === "Backspace" && !text && people.length) {
      onRemove(people[people.length - 1]!);
    }
  };

  return (
    <div className="people-field">
      {people.map((p) => (
        <span key={p.id} className="person-chip">
          <Avatar name={p.name} size="sm" color={personColor(p.id)} />
          <Link to={`/people/${p.id}`} title={`@${p.handle}`}>
            {p.name}
          </Link>
          {onTalkAbout && (
            <button
              type="button"
              className="att-remove chip-talk"
              aria-label={`Add to 1:1 with ${p.name}`}
              title={`Add to 1:1 with ${p.name}`}
              onClick={() => onTalkAbout(p)}
            >
              <Icon name="message" size={11} />
            </button>
          )}
          <button
            type="button"
            className="att-remove"
            aria-label={removeLabel(p)}
            title="Remove"
            onClick={() => onRemove(p)}
          >
            <Icon name="x" size={11} />
          </button>
        </span>
      ))}
      <div className="mention-field people-input">
        <input
          id={id}
          type="text"
          role="combobox"
          aria-label={inputLabel}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          placeholder={people.length ? morePlaceholder : placeholder}
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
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
    </div>
  );
}
