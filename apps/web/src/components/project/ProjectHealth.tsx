import {
  healthLabel,
  healthSummary,
  healthTone,
  quietText,
  type ProjectHealth,
} from "@taskbook/core";
import { useAppData } from "../../lib/appData";
import { dueLabel } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { Badge } from "../ui/Badge";
import { Menu, type MenuItem } from "../ui/Menu";
import "./project.css";

/**
 * A project's health as a toned dot and label ("On track", "At risk", "Off
 * track"), with "Quiet" beside it after 14 days without a change. With
 * reasons it is a menu button: each reason is a heading over its tasks, and
 * picking a task opens it. Nothing for projects without a health (paused,
 * archived, the Inbox).
 */
export function HealthBadge({
  health,
  name,
  small = false,
}: {
  health: ProjectHealth | null | undefined;
  /** The project's name, for the accessible label. */
  name: string;
  /** The tighter form for timeline rows. */
  small?: boolean;
}) {
  const { today } = useAppData();
  const { openTask } = useTaskPanel();
  if (!health) return null;
  const label = healthLabel(health.level);
  const tone = healthTone(health.level);
  const summary = healthSummary(health);
  const cls = "health" + (small ? " health-sm" : "");
  const quiet =
    health.quietDays !== null ? (
      <span className="health-quiet" title={quietText(health.quietDays)}>
        Quiet
      </span>
    ) : null;

  if (!health.reasons.length) {
    return (
      <span className={cls}>
        <Badge tone={tone} dot title={summary} className="health-badge">
          <span className="visually-hidden">Health: </span>
          {label}
        </Badge>
        {quiet}
      </span>
    );
  }

  const items: MenuItem[] = health.reasons.flatMap((r) =>
    r.tasks.map((t, i) => ({
      label: `${t.title} · ${dueLabel(t.dueDate, today)}`,
      onSelect: () => openTask(t.id),
      ...(i === 0
        ? { heading: r.text, separator: r !== health.reasons[0] }
        : {}),
    })),
  );
  return (
    <span className={cls}>
      <Menu
        label={`${name} health: ${summary}. Show the tasks`}
        className={`health-badge health-btn badge badge-${tone}`}
        title={
          health.quietDays !== null
            ? `${label} · ${quietText(health.quietDays)}`
            : label
        }
        trigger={
          <>
            <span className="badge-dot" aria-hidden="true" />
            <span>{label}</span>
          </>
        }
        items={items}
        width={300}
        menuClassName="health-menu"
      />
      {quiet}
    </span>
  );
}
