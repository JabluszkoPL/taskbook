import { Link, useParams } from "react-router-dom";
import type { ProjectView, TaskView } from "@taskbook/contracts";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { plural } from "../lib/format";
import { useTaskActions } from "../lib/taskActions";
import { useQuery } from "../lib/useQuery";
import { ProjectBoard } from "../components/project/ProjectBoard";
import { ProjectCalendar } from "../components/project/ProjectCalendar";
import { ProjectList } from "../components/project/ProjectList";
import { ProjectSettings } from "../components/project/ProjectSettings";
import { HealthBadge } from "../components/project/ProjectHealth";
import { HistoryFeed } from "../components/history/HistoryList";
import { AttachmentChip } from "../components/tasks/bits";
import { Badge } from "../components/ui/Badge";
import { DraftInput, DraftTextarea } from "../components/ui/DraftField";
import { useToast } from "../components/ui/Toast";
import { EmptyState } from "../components/ui/EmptyState";
import { Page, PageHeader } from "../components/ui/Page";
import { ViewTabs, type ViewDef } from "../components/ui/ViewTabs";
import { ProjectTile } from "./ProjectsPage";
import "../components/project/project.css";

type ProjectViewId = "list" | "board" | "calendar" | "history" | "settings";

const VIEWS: ViewDef<ProjectViewId>[] = [
  { id: "list", label: "List", icon: "list" },
  { id: "board", label: "Board", icon: "board" },
  { id: "calendar", label: "Calendar", icon: "calendar" },
  { id: "history", label: "History", icon: "history" },
  { id: "settings", label: "Settings", icon: "settings" },
];

export function ProjectPage() {
  const { id = "", view } = useParams();
  const app = useAppData();
  const project = app.project(id);
  const current: ProjectViewId = VIEWS.some((v) => v.id === view)
    ? (view as ProjectViewId)
    : "list";

  if (!project) {
    return (
      <Page>
        <EmptyState
          title="Project not found"
          message="It may have been deleted."
        >
          <Link className="btn" to="/projects">
            All projects
          </Link>
        </EmptyState>
      </Page>
    );
  }
  return <ProjectContent key={project.id} project={project} view={current} />;
}

function ProjectContent({
  project,
  view,
}: {
  project: ProjectView;
  view: ProjectViewId;
}) {
  const tasks = useQuery<TaskView[]>(
    `ptasks:${project.id}`,
    () =>
      api.tasks({
        project: project.id,
        parent: "none",
        includeDone: "true",
        sort: "manual",
        limit: "2000",
      }),
    ["tasks", "people", "projects"],
  );
  const base = `/projects/${project.id}`;
  return (
    <Page width={view === "calendar" || view === "board" ? "wide" : "default"}>
      <ProjectHeader project={project} />
      <ViewTabs
        base={base}
        views={VIEWS}
        current={view}
        label="Project views"
      />
      <div className="project-view">
        {view === "history" ? (
          <HistoryFeed
            queryKey={`project:${project.id}`}
            load={(q) => api.projectHistory(project.id, q)}
          />
        ) : view === "settings" ? (
          <ProjectSettings project={project} />
        ) : !tasks.data ? (
          <p className="muted">{tasks.error ?? "Loading…"}</p>
        ) : view === "board" ? (
          <ProjectBoard project={project} tasks={tasks.data} />
        ) : view === "calendar" ? (
          <ProjectCalendar project={project} tasks={tasks.data} />
        ) : (
          <ProjectList project={project} tasks={tasks.data} />
        )}
      </div>
    </Page>
  );
}

const STATUS_TONE = {
  active: "success",
  paused: "warning",
  archived: "neutral",
} as const;

function ProjectHeader({ project }: { project: ProjectView }) {
  const act = useTaskActions();
  const toast = useToast();
  const save = (patch: { name?: string; description?: string }) =>
    void act.run(api.updateProject(project.id, patch));

  return (
    <PageHeader
      eyebrow={<Link to="/projects">Projects</Link>}
      leading={<ProjectTile project={project} size="lg" />}
      title={
        project.isInbox ? (
          <h1 className="page-title">{project.name}</h1>
        ) : (
          <DraftInput
            className="page-title-input"
            aria-label="Project name"
            value={project.name}
            validate={(v) => (v.trim() ? null : "A project needs a name.")}
            onReject={(m) => toast(m, { isError: true })}
            onCommit={(v) =>
              v.trim() !== project.name && save({ name: v.trim() })
            }
          />
        )
      }
      subtitle={
        <>
          {project.status !== "active" && (
            <Badge tone={STATUS_TONE[project.status]} dot>
              {project.status}
            </Badge>
          )}
          <HealthBadge health={project.health} name={project.name} />
          <span>
            {plural(project.counts.open, "open task")}
            {project.counts.overdue > 0 &&
              ` · ${project.counts.overdue} overdue`}
            {project.counts.done > 0 && ` · ${project.counts.done} done`}
          </span>
        </>
      }
    >
      {project.links.length > 0 && (
        <div className="project-links" aria-label="Project links">
          {project.links.map((l) => (
            <AttachmentChip key={l.id} attachment={l} />
          ))}
        </div>
      )}
      <DraftTextarea
        className="project-desc"
        aria-label="Project description"
        placeholder="Add a description…"
        rows={1}
        autoGrow
        value={project.description}
        onCommit={(description) => save({ description })}
      />
    </PageHeader>
  );
}
