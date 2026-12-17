import { PROJECT_GLYPHS, type ProjectIconName } from "./projectGlyphs";

/** Opacity of an icon's shaded parts, against its outline. */
const FILL_OPACITY = 0.26;

/**
 * One of a project's two-tone icons, in currentColor: the shaded parts first,
 * the outline over them. Decorative: the project's name sits next to it.
 */
export function ProjectIcon({
  name,
  size = 16,
}: {
  name: ProjectIconName;
  size?: number;
}) {
  const glyph = PROJECT_GLYPHS[name];
  const fills = (glyph.fill ?? []).map((f) =>
    typeof f === "number" ? glyph.d[f] : f,
  );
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
      <g fill="currentColor" fillOpacity={FILL_OPACITY} stroke="none">
        {fills.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
      <g
        fill="none"
        stroke="currentColor"
        // A touch heavier when small, so the outline holds at sidebar size.
        strokeWidth={size <= 16 ? 2 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {glyph.d.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
    </svg>
  );
}
