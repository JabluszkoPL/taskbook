import type { ProjectView } from "@taskbook/contracts";
import {
  stageWarningText,
  stageWarningTone,
  type ID,
  type StageReadiness,
  type StageWarning,
} from "@taskbook/core";
import { useAppData } from "../../lib/appData";
import { dueLabel } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";

/** A project's stage readiness by stage id (the host works it out). */
export function readinessByStage(
  project: Pick<ProjectView, "readiness">,
): Map<ID, StageReadiness> {
  return new Map((project.readiness ?? []).map((r) => [r.stageId, r]));
}

/**
 * A slim progress bar with the percent of a stage's top-level tasks that are
 * done. Nothing when the stage has no tasks to count.
 */
export function ReadinessBar({
  readiness,
  name,
}: {
  readiness: StageReadiness | undefined;
  /** The stage's name, for the accessible label. */
  name: string;
}) {
  if (!readiness || readiness.percent === null) return null;
  const { percent, done, total } = readiness;
  const detail = `${done} of ${total} done`;
  return (
    <span className="readiness" title={detail}>
      <span
        className="readiness-track"
        role="progressbar"
        aria-label={`${name} readiness`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%, ${detail}`}
      >
        <span
          className={"readiness-fill" + (percent === 100 ? " full" : "")}
          style={{ width: `${percent}%` }}
        />
      </span>
      <span className="readiness-pct" aria-hidden="true">
        {percent}%
      </span>
    </span>
  );
}

const MENU_TITLE: Record<StageWarning["kind"], string> = {
  ending: "Still open",
  ended: "Still open",
  slipping: "Due after the stage ends",
};

/**
 * A stage's warnings as small toned buttons ("Ends in 2 days, 3 open");
 * each opens a menu of the tasks behind it, and picking one opens it.
 */
export function ReadinessWarnings({
  readiness,
  name,
}: {
  readiness: StageReadiness | undefined;
  name: string;
}) {
  const { today } = useAppData();
  const { openTask } = useTaskPanel();
  if (!readiness?.warnings.length) return null;
  return (
    <span className="readiness-warnings">
      {readiness.warnings.map((w) => {
        const text = stageWarningText(w);
        return (
          <Menu
            key={w.kind}
            label={`${name}: ${text}. Show the tasks`}
            className={`readiness-warn badge badge-${stageWarningTone(w)}`}
            title={MENU_TITLE[w.kind]}
            trigger={
              <>
                <Icon name="alert" size={12} />
                <span>{text}</span>
              </>
            }
            items={w.tasks.map((t) => ({
              label: `${t.title} · ${dueLabel(t.dueDate, today)}`,
              onSelect: () => openTask(t.id),
            }))}
          />
        );
      })}
    </span>
  );
}

/**
 * The compact form for tight rows (the timeline): one toned alert icon
 * whose menu names the warnings and lists their tasks (each once), most
 * urgent first; picking one opens it.
 */
export function ReadinessAlert({
  readiness,
  name,
}: {
  readiness: StageReadiness | undefined;
  name: string;
}) {
  const { today } = useAppData();
  const { openTask } = useTaskPanel();
  if (!readiness?.warnings.length) return null;
  const { warnings } = readiness;
  const text = warnings.map(stageWarningText).join("; ");
  const tone = warnings.some((w) => stageWarningTone(w) === "danger")
    ? "danger"
    : "warning";
  const seen = new Set<ID>();
  const tasks = warnings
    .flatMap((w) => w.tasks)
    .filter((t) => !seen.has(t.id) && !!seen.add(t.id))
    .sort((a, b) =>
      a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0,
    );
  return (
    <Menu
      label={`${name}: ${text}. Show the tasks`}
      className={`readiness-alert ${tone}`}
      title={text}
      trigger={<Icon name="alert" size={13} />}
      items={tasks.map((t) => ({
        label: `${t.title} · ${dueLabel(t.dueDate, today)}`,
        onSelect: () => openTask(t.id),
      }))}
    />
  );
}
