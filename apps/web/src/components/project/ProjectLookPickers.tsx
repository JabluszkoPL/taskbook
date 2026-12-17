import { useEffect, useRef, useState } from "react";
import {
  PROJECT_COLORS,
  PROJECT_ICONS,
  iconValue,
  projectIcon,
  type IconStyle,
} from "../../lib/projectLook";
import { Segmented } from "../ui/Segmented";
import { DraftInput } from "../ui/DraftField";
import { Icon } from "../ui/Icon";
import { ProjectIcon } from "./ProjectIcon";
import type { ProjectIconName } from "./projectGlyphs";

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * A project's colour: Automatic (one of the theme's colours, picked from the
 * project's id), a palette swatch, or any colour from the system picker.
 * The system picker reports while it is dragged; the choice is saved when
 * it closes.
 */
export function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  const custom = !!value && !PROJECT_COLORS.includes(value);
  const [preview, setPreview] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const commit = useRef(onChange);
  commit.current = onChange;

  // React's onChange on a colour input is the live `input` event; the native
  // `change` comes once, when the picker closes.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const done = () => {
      setPreview(null);
      commit.current(el.value);
    };
    el.addEventListener("change", done);
    return () => el.removeEventListener("change", done);
  }, []);

  const shown = preview ?? (custom ? value : null);
  return (
    <div className="color-picker" role="radiogroup" aria-label="Color">
      <button
        type="button"
        role="radio"
        aria-checked={!value}
        aria-label="Automatic color"
        title="Automatic"
        className={"swatch swatch-none" + (!value ? " on" : "")}
        onClick={() => onChange("")}
      />
      {PROJECT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={`Color ${c}`}
          className={"swatch" + (value === c ? " on" : "")}
          style={{ background: c }}
          onClick={() => onChange(c)}
        />
      ))}
      <label
        className={
          "swatch swatch-custom" +
          (shown ? " has-color" : "") +
          (custom ? " on" : "")
        }
        style={shown ? { background: shown } : undefined}
        title="Custom color"
      >
        <input
          ref={input}
          type="color"
          className="visually-hidden"
          aria-label="Custom color"
          value={shown && HEX.test(shown) ? shown : "#888888"}
          onChange={(e) => setPreview(e.target.value)}
        />
      </label>
    </div>
  );
}

/** "mapPin" -> "Map pin", for labels. */
function iconLabel(name: ProjectIconName): string {
  const words = name.replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A project's mark: no icon, one of the icons (drawn in the project's colour,
 * two-tone or as an outline), or an emoji typed in. All are kept in the
 * `emoji` field. Switching the style redraws a chosen icon in it.
 */
export function IconPicker({
  value,
  color,
  onChange,
}: {
  value: string;
  /** The project's colour, any CSS colour, to draw the icons in. */
  color: string;
  onChange: (value: string) => void;
}) {
  const icon = projectIcon(value);
  const emoji = value && !icon ? value : "";
  const [shown, setShown] = useState<IconStyle>(icon?.style ?? "duo");
  // A chosen icon's style wins, e.g. when the value changes elsewhere.
  const style = icon?.style ?? shown;
  const pickStyle = (next: IconStyle) => {
    setShown(next);
    if (icon && icon.style !== next) onChange(iconValue(icon.name, next));
  };
  return (
    <div className="icon-picker" style={{ ["--mark" as string]: color }}>
      <Segmented<IconStyle>
        label="Icon style"
        size="sm"
        className="icon-picker-style"
        value={style}
        onChange={pickStyle}
        options={[
          { value: "duo", label: "Two-tone" },
          { value: "line", label: "Outline" },
        ]}
      />
      <div className="icon-picker-grid" role="group" aria-label="Icon">
        <button
          type="button"
          aria-pressed={!value}
          aria-label="No icon"
          title="No icon"
          className={"icon-choice icon-choice-none" + (!value ? " on" : "")}
          onClick={() => onChange("")}
        >
          <Icon name="x" size={14} />
        </button>
        {PROJECT_ICONS.map((name) => {
          const on = icon?.name === name && icon.style === style;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={on}
              aria-label={iconLabel(name)}
              title={iconLabel(name)}
              className={"icon-choice" + (on ? " on" : "")}
              onClick={() => onChange(iconValue(name, style))}
            >
              <ProjectIcon name={name} style={style} size={18} />
            </button>
          );
        })}
      </div>
      <label className="icon-picker-emoji">
        <span>Or an emoji</span>
        <DraftInput
          type="text"
          className="emoji-input"
          maxLength={8}
          value={emoji}
          placeholder="🚀"
          aria-label="Emoji"
          onCommit={(v) => {
            const next = v.trim();
            // Clearing the box drops an emoji, not a chosen icon.
            if (next || emoji) onChange(next);
          }}
        />
      </label>
    </div>
  );
}
