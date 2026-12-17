import { projectColor, projectIcon } from "../../lib/projectLook";
import { ProjectIcon } from "./ProjectIcon";

/**
 * A project's mark in a list: its icon in its colour, its emoji, or a dot in
 * its colour. Decorative: the project's name sits next to it.
 */
export function ProjectMark({
  project,
  size = 14,
  className = "project-mark",
}: {
  project: { id: string; color: string; emoji: string };
  size?: number;
  className?: string;
}) {
  const color = projectColor(project);
  const icon = projectIcon(project.emoji);
  const style = { ["--mark" as string]: color };
  if (icon)
    return (
      <span
        className={`${className} ${className}-icon`}
        style={style}
        aria-hidden="true"
      >
        <ProjectIcon name={icon.name} style={icon.style} size={size} />
      </span>
    );
  if (project.emoji)
    return (
      <span className={`${className} ${className}-emoji`} aria-hidden="true">
        {project.emoji}
      </span>
    );
  return (
    <span
      className={`${className} ${className}-dot`}
      style={style}
      aria-hidden="true"
    />
  );
}
