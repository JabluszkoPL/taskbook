import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { ProjectView } from "@taskbook/contracts";
import { fuzzyScore } from "@taskbook/core";
import { useAppData } from "../lib/appData";
import { dueText, plural } from "../lib/format";
import { useTaskPanel } from "../lib/panel";
import { projectColor, projectIcon } from "../lib/projectLook";
import {
  FromTemplateModal,
  NewProjectModal,
} from "../components/project/ProjectModals";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { IconTile } from "../components/ui/IconTile";
import { ProjectIcon } from "../components/project/ProjectIcon";
import { HealthBadge } from "../components/project/ProjectHealth";
import { Page, PageHeader } from "../components/ui/Page";
import "../components/project/project.css";

/** Project cards with counts and the next deadline. */
export function ProjectsPage() {
  const app = useAppData();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [fromTemplate, setFromTemplate] = useState(false);

  useEffect(() => {
    if (params.get("new") === "1") {
      setNewOpen(true);
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          next.delete("new");
          return next;
        },
        { replace: true },
      );
    }
  }, [params, setParams]);

  const archivedCount = app.projects.filter(
    (p) => p.status === "archived",
  ).length;
  const projects = app.projects
    .filter((p) => showArchived || p.status !== "archived")
    .filter((p) => !query.trim() || fuzzyScore(query, p.name) > 0);

  return (
    <Page>
      <PageHeader
        title="Projects"
        subtitle={plural(
          app.projects.filter((p) => p.status !== "archived").length,
          "project",
        )}
        actions={
          <>
            <Button
              icon="template"
              onClick={() => setFromTemplate(true)}
              disabled={!app.templates.length}
            >
              From template
            </Button>
            <Button
              variant="primary"
              icon="plus"
              onClick={() => setNewOpen(true)}
            >
              New project
            </Button>
          </>
        }
      />
      <div className="filter-bar">
        <div className="search-box">
          <Icon name="search" size={15} />
          <input
            type="search"
            aria-label="Search projects"
            placeholder="Search projects…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {archivedCount > 0 && (
          <label className="check-label">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived ({archivedCount})
          </label>
        )}
      </div>
      {projects.length === 0 ? (
        <EmptyState title="No projects match" />
      ) : (
        <ul className="project-grid" aria-label="Projects">
          {projects.map((p) => (
            <ProjectCard key={p.id} project={p} />
          ))}
        </ul>
      )}
      <NewProjectModal open={newOpen} onClose={() => setNewOpen(false)} />
      <FromTemplateModal
        open={fromTemplate}
        onClose={() => setFromTemplate(false)}
      />
    </Page>
  );
}

export function ProjectTile({
  project,
  size = "md",
}: {
  project: ProjectView;
  size?: "sm" | "md" | "lg";
}) {
  const color = projectColor(project);
  const icon = projectIcon(project.emoji);
  if (project.emoji && !icon)
    return <IconTile text={project.emoji} color={color} size={size} />;
  const name = icon?.name ?? (project.isInbox ? "inbox" : "folder");
  return (
    <IconTile color={color} size={size}>
      {(px) => <ProjectIcon name={name} style={icon?.style} size={px} />}
    </IconTile>
  );
}

const STATUS_TONE = {
  active: "success",
  paused: "warning",
  archived: "neutral",
} as const;

function ProjectCard({ project: p }: { project: ProjectView }) {
  const app = useAppData();
  const { openTask } = useTaskPanel();
  const pct = p.counts.total
    ? Math.round((p.counts.done / p.counts.total) * 100)
    : 0;
  const current = p.stages.find((s) => s.id === p.currentStageId);
  return (
    <li
      className={"project-card" + (p.status === "archived" ? " archived" : "")}
      style={{ ["--tile" as string]: projectColor(p) }}
    >
      <div className="project-card-head">
        <ProjectTile project={p} />
        <div className="project-card-title">
          <h2>
            <Link to={`/projects/${p.id}`}>{p.name}</Link>
          </h2>
          <div className="muted">
            {p.stages.length
              ? plural(p.stages.length, "stage")
              : p.isInbox
                ? "Unsorted tasks"
                : "No stages"}
            {current && (
              <>
                {" · "}
                <span className="visually-hidden">Current stage: </span>
                <span
                  className="project-card-stage"
                  title="The stage running today"
                >
                  {current.name}
                </span>
              </>
            )}
          </div>
        </div>
        {p.status !== "active" && (
          <Badge tone={STATUS_TONE[p.status]} dot>
            {p.status}
          </Badge>
        )}
        <HealthBadge health={p.health} name={p.name} />
      </div>
      <dl className="project-stats">
        <div>
          <dt>Open</dt>
          <dd>{p.counts.open}</dd>
        </div>
        <div className={p.counts.overdue ? "danger" : ""}>
          <dt>Overdue</dt>
          <dd>{p.counts.overdue}</dd>
        </div>
        <div className={p.counts.dueToday ? "accent" : ""}>
          <dt>Today</dt>
          <dd>{p.counts.dueToday}</dd>
        </div>
        <div>
          <dt>Done</dt>
          <dd>{p.counts.done}</dd>
        </div>
      </dl>
      <div
        className="progress"
        role="progressbar"
        aria-label={`${p.name} progress`}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="project-next">
        {p.nextDue ? (
          <>
            <Icon name="flag" size={13} />
            <span className="muted">Next:</span>
            <button
              type="button"
              className="link-btn"
              onClick={() => openTask(p.nextDue!.taskId)}
            >
              {p.nextDue.title}
            </button>
            <span className="project-next-date">
              {dueText(p.nextDue.dueDate, p.nextDue.dueTime, app.today)}
            </span>
          </>
        ) : (
          <span className="muted">No upcoming deadline</span>
        )}
      </div>
    </li>
  );
}
