import type { IconStyle } from "../../lib/projectLook";
import { PROJECT_GLYPHS, type ProjectIconName } from "./projectGlyphs";

/** Opacity of a two-tone icon's shaded parts, against its outline. */
const FILL_OPACITY = 0.26;

/**
 * A project's icon in currentColor. Two-tone: the shaded parts first, the
 * outline over them. Outline: the lines alone, at the UI icons' weight.
 * Decorative: the project's name sits next to it.
 */
export function ProjectIcon({
  name,
  style = "duo",
  size = 16,
}: {
  name: ProjectIconName;
  style?: IconStyle;
  size?: number;
}) {
  const glyph: {
    d: readonly string[];
    fill?: readonly (number | string)[];
    line?: readonly string[];
  } = PROJECT_GLYPHS[name];
  const duo = style === "duo";
  const lines = duo ? glyph.d : (glyph.line ?? glyph.d);
  const fills = duo
    ? (glyph.fill ?? []).map((f) => (typeof f === "number" ? glyph.d[f] : f))
    : [];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className="icon project-icon"
      aria-hidden="true"
      focusable="false"
    >
      {fills.length > 0 && (
        <g fill="currentColor" fillOpacity={FILL_OPACITY} stroke="none">
          {fills.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>
      )}
      <g
        fill="none"
        stroke="currentColor"
        // Two-tone runs a touch heavier when small, so the outline holds at
        // sidebar size over its shading.
        strokeWidth={duo && size <= 16 ? 2 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {lines.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
    </svg>
  );
}
