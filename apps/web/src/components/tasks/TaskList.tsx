import type { ReactNode } from "react";
import type { TaskView } from "@taskbook/contracts";
import { EmptyState } from "../ui/EmptyState";
import { TaskRow, type TaskRowProps } from "./TaskRow";

interface TaskListProps {
  tasks: TaskView[];
  /** Accessible name of the list. */
  label: string;
  showProject?: boolean;
  showStage?: boolean;
  empty?: ReactNode;
  /** Per-row extras (overdue triage buttons). */
  rowProps?: (task: TaskView) => Partial<TaskRowProps>;
}

/** A plain list of task rows. */
export function TaskList({
  tasks,
  label,
  showProject = true,
  showStage = false,
  empty,
  rowProps,
}: TaskListProps) {
  if (!tasks.length) {
    return typeof empty === "string" ? (
      <EmptyState compact title={empty} />
    ) : (
      <>{empty ?? null}</>
    );
  }
  return (
    <ul className="task-list" aria-label={label}>
      {tasks.map((t) => (
        <TaskRow
          key={t.id}
          task={t}
          showProject={showProject}
          showStage={showStage}
          {...rowProps?.(t)}
        />
      ))}
    </ul>
  );
}

/** A titled group of tasks (Overdue, Today, a day in Upcoming). */
export function TaskSection({
  title,
  count,
  tone,
  actions,
  children,
  id,
}: {
  title: ReactNode;
  count?: number;
  tone?: "danger" | "accent";
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section
      className={"task-section" + (tone ? ` tone-${tone}` : "")}
      aria-labelledby={id}
    >
      <div className="task-section-head">
        <h2 id={id} className="task-section-title">
          {title}
        </h2>
        {count !== undefined && (
          <span className="task-section-count">{count}</span>
        )}
        {actions && <div className="task-section-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
