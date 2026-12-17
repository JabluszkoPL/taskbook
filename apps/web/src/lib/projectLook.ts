import type { IconName } from "../components/ui/Icon";

/**
 * How a project looks: its colour and its mark (a line icon or an emoji).
 *
 * Both live in the project's `color` and `emoji` fields. `emoji` holds either
 * an emoji (any short text) or the name of one of PROJECT_ICONS.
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
export const PROJECT_ICONS: readonly IconName[] = [
  "folder",
  "inbox",
  "briefcase",
  "rocket",
  "target",
  "flag",
  "star",
  "heart",
  "zap",
  "sparkle",
  "trophy",
  "home",
  "users",
  "user",
  "book",
  "fileText",
  "clipboard",
  "calendar",
  "clock",
  "chart",
  "trend",
  "layers",
  "box",
  "code",
  "wrench",
  "monitor",
  "globe",
  "mapPin",
  "shield",
  "leaf",
  "coffee",
  "music",
  "image",
  "message",
  "bell",
  "cloud",
];

const ICONS = new Set<string>(PROJECT_ICONS);

/** The line icon a project's `emoji` field names, or null for an emoji. */
export function projectIcon(emoji: string): IconName | null {
  return ICONS.has(emoji) ? (emoji as IconName) : null;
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
