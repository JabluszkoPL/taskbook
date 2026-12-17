import { Link } from "react-router-dom";
import type { TaskView } from "@taskbook/contracts";
import type { ID } from "@taskbook/core";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { plural } from "../lib/format";
import { useQuery } from "../lib/useQuery";
import { ProjectMark } from "../components/project/ProjectMark";
import { QuickAdd } from "../components/tasks/QuickAdd";
import { TaskList, TaskSection } from "../components/tasks/TaskList";
import { Callout } from "../components/ui/Callout";
import { EmptyState } from "../components/ui/EmptyState";
import { Page, PageHeader } from "../components/ui/Page";

/**
 * The parked tasks, by project in sidebar order. A subtask parked with its
 * parent shows under it (in the panel), not on its own.
 */
export function somedayGroups(
  tasks: readonly TaskView[],
  projectOrder: readonly ID[],
): { projectId: ID; tasks: TaskView[] }[] {
  const ids = new Set(tasks.map((t) => t.id));
  const shown = tasks.filter((t) => !t.parentId || !ids.has(t.parentId));
  const byProject = new Map<ID, TaskView[]>();
  for (const t of shown) {
    byProject.set(t.projectId, [...(byProject.get(t.projectId) ?? []), t]);
  }
  const rank = (id: ID) => {
    const i = projectOrder.indexOf(id);
    return i < 0 ? projectOrder.length : i;
  };
  return [...byProject.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([projectId, list]) => ({ projectId, tasks: list }));
}

/**
 * Someday / Maybe: tasks parked out of the agenda, grouped by project.
 * Each row has Schedule (today, tomorrow, next Monday or a picked date) in
 * place of postpone; quick add here parks what it adds.
 */
export function SomedayPage() {
  const app = useAppData();
  const { data, loading, error } = useQuery<TaskView[]>(
    "someday",
    () => api.tasks({ someday: "true", sort: "manual", limit: "2000" }),
    ["tasks", "projects", "people"],
  );
  const groups = data
    ? somedayGroups(
        data,
        app.projects.map((p) => p.id),
      )
    : [];
  const total = groups.reduce((n, g) => n + g.tasks.length, 0);

  return (
    <Page>
      <PageHeader
        title="Someday"
        subtitle={
          data
            ? `${plural(total, "task")} parked · not due until scheduled`
            : "Parked tasks, not due until scheduled"
        }
      />
      <QuickAdd
        park
        label="Add a task to Someday"
        placeholder="Park an idea: Learn the piano #alpha"
      />
      {loading && !data && <p className="muted">Loading…</p>}
      {error && !data && <Callout tone="danger">{error}</Callout>}
      {data && groups.length === 0 && (
        <EmptyState
          title="Nothing in Someday"
          message={
            'Park a task you want to keep but not now: "Move to Someday" in its menu, or end a quick add with "someday".'
          }
        />
      )}
      <div className="stack">
        {groups.map((g) => {
          const project = app.project(g.projectId);
          const name = project?.name ?? "Unknown project";
          return (
            <TaskSection
              key={g.projectId}
              id={`someday-${g.projectId}`}
              title={
                project ? (
                  <Link
                    className="someday-project"
                    to={`/projects/${project.id}`}
                  >
                    <ProjectMark project={project} className="someday-mark" />
                    {name}
                  </Link>
                ) : (
                  name
                )
              }
              count={g.tasks.length}
            >
              <TaskList
                label={`Someday in ${name}`}
                tasks={g.tasks}
                showProject={false}
                showStage
              />
            </TaskSection>
          );
        })}
      </div>
    </Page>
  );
}
