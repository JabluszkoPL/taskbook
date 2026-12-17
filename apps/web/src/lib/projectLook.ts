import {
  PROJECT_GLYPHS,
  type ProjectIconName,
} from "../components/project/projectGlyphs";

/**
 * How a project looks: its colour and its mark (an icon or an emoji).
 *
 * Both live in the project's `color` and `emoji` fields. `emoji` holds an
 * emoji (any short text), the name of one of PROJECT_ICONS (its two-tone
 * style), or that name after `line:` (its outline style).
 */

/** The palette's swatches; the same hues as tokens.css `--cat-0..7`. */
export const PROJECT_COLORS = [
  "#3f7d4e",
  "#5b7fb8",
  "#c98a2e",
  "#b65a6e",
  "#7d68b0",
  "#3b8f8f",
  "#c4553f",
  "#8aa04a",
];

/** Icons a project can take, in the order the picker shows them. */
export const PROJECT_ICONS = Object.keys(PROJECT_GLYPHS) as ProjectIconName[];

const ICONS = new Set<string>(PROJECT_ICONS);

/** How an icon is drawn: shaded two-tone, or its lines alone. */
export type IconStyle = "duo" | "line";

export interface ProjectIconChoice {
  name: ProjectIconName;
  style: IconStyle;
}

const LINE = "line:";

/** The icon a project's `emoji` field names, or null for an emoji. */
export function projectIcon(emoji: string): ProjectIconChoice | null {
  const style: IconStyle = emoji.startsWith(LINE) ? "line" : "duo";
  const name = style === "line" ? emoji.slice(LINE.length) : emoji;
  return ICONS.has(name) ? { name: name as ProjectIconName, style } : null;
}

/** The `emoji` field's value for an icon in a style. */
export function iconValue(name: ProjectIconName, style: IconStyle): string {
  return style === "line" ? LINE + name : name;
}

/** Categorical colours in tokens.css (`--cat-0` .. `--cat-9`). */
const AUTO_COLORS = 10;

/**
 * A project's colour: the one chosen, else one of the theme's categorical
 * colours picked from its id, so it never changes as projects come and go
 * or are reordered.
 */
export function projectColor(p: { id: string; color: string }): string {
  if (p.color) return p.color;
  let h = 0;
  for (let i = 0; i < p.id.length; i++) h = (h * 31 + p.id.charCodeAt(i)) >>> 0;
  return `var(--cat-${h % AUTO_COLORS})`;
}
