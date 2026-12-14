import type { PersonSuggestion } from "../../lib/mention";
import { Avatar } from "../ui/IconTile";
import { Icon } from "../ui/Icon";
import { personColor } from "./bits";

/** The listbox under a field with `@` autocomplete. */
export function SuggestList({
  id,
  items,
  active,
  onPick,
  onHover,
}: {
  id: string;
  items: PersonSuggestion[];
  active: number;
  onPick: (item: PersonSuggestion) => void;
  onHover: (index: number) => void;
}) {
  return (
    <ul id={id} role="listbox" aria-label="People" className="suggest-list">
      {items.map((s, i) => (
        <li
          key={s.person?.id ?? `new-${s.handle}`}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          className={"suggest-option" + (i === active ? " active" : "")}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => onHover(i)}
          onClick={() => onPick(s)}
        >
          {s.person ? (
            <Avatar
              name={s.person.name}
              size="sm"
              color={personColor(s.person.id)}
            />
          ) : (
            <Icon name="plus" size={14} />
          )}
          <span>{s.label}</span>
        </li>
      ))}
    </ul>
  );
}
