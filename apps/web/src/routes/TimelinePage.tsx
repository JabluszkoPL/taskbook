import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import type {
  TimelineProject,
  TimelineStage,
  TimelineView,
} from "@taskbook/contracts";
import {
  addDays,
  addMonths,
  dateParts,
  diffDays,
  isDerivedSpan,
  isoWeekday,
  makeDate,
  shiftTimelineRange,
  timelineRange,
  type IsoDate,
  type StageSpan,
} from "@taskbook/core";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { MONTH_NAMES, MONTHS, shortDate } from "../lib/format";
import { projectColor } from "../lib/projectLook";
import { useQuery } from "../lib/useQuery";
import { ProjectMark } from "../components/project/ProjectMark";
import { ReadinessAlert } from "../components/project/StageReadiness";
import { HealthBadge } from "../components/project/ProjectHealth";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Callout } from "../components/ui/Callout";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { IconButton } from "../components/ui/IconButton";
import { Page, PageHeader } from "../components/ui/Page";
import "../styles/timeline.css";

/** Where a day sits across the range, in percent of its width. */
function scale(from: IsoDate, to: IsoDate) {
  const days = diffDays(from, to) + 1;
  return {
    days,
    /** Left edge of `date`. */
    at: (date: IsoDate) => (diffDays(from, date) / days) * 100,
    /** Width of `n` days. */
    width: (n: number) => (n / days) * 100,
  };
}

/** The months the range touches, each clipped to it. */
function monthSegments(from: IsoDate, to: IsoDate) {
  const out: { first: IsoDate; last: IsoDate }[] = [];
  const { year, month } = dateParts(from);
  let start = makeDate(year, month, 1);
  while (start <= to) {
    const next = addMonths(start, 1);
    out.push({
      first: start < from ? from : start,
      last: addDays(next, -1) > to ? to : addDays(next, -1),
    });
    start = next;
  }
  return out;
}

/** Every Monday in the range (week columns start there). */
function mondays(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  let d = addDays(from, (8 - isoWeekday(from)) % 7);
  while (d <= to) {
    out.push(d);
    d = addDays(d, 7);
  }
  return out;
}

/** "1 Dec - 20 Dec 2026" style, for labels and tooltips. */
function spanText(span: StageSpan, today: IsoDate): string {
  return span.start === span.end
    ? shortDate(span.start, today)
    : `${shortDate(span.start, today)} - ${shortDate(span.end, today)}`;
}

function sourceText(span: StageSpan): string {
  if (isDerivedSpan(span)) return "from task due dates";
  if (span.startDerived) return "start from task due dates";
  if (span.endDerived) return "end from task due dates";
  return "stage dates";
}

/**
 * Every active (and, on request, paused) project's stages as bars over
 * week columns. Own stage dates draw solid; spans derived from task due
 * dates draw lighter and dashed. A bar or project name opens the project.
 */
export function TimelinePage() {
  const app = useAppData();
  const [from, setFrom] = useState<IsoDate>(
    () => timelineRange(app.today).from,
  );
  const [showPaused, setShowPaused] = useState(false);
  const { data, loading, error } = useQuery<TimelineView>(
    `timeline:${app.today}`,
    () => api.timeline(),
    ["projects", "tasks"],
  );
  const to = shiftTimelineRange(from, 0).to;
  const s = scale(from, to);
  const weeks = mondays(from, to);

  const all = data?.projects ?? [];
  const paused = all.filter((p) => p.status === "paused").length;
  const projects = all.filter((p) => showPaused || p.status === "active");
  const today = data?.today ?? app.today;
  const showToday = today >= from && today <= to;
  const rangeLabel = (() => {
    const a = dateParts(from);
    const b = dateParts(to);
    return a.year === b.year
      ? `${MONTHS[a.month - 1]} - ${MONTHS[b.month - 1]} ${b.year}`
      : `${MONTHS[a.month - 1]} ${a.year} - ${MONTHS[b.month - 1]} ${b.year}`;
  })();

  return (
    <Page width="wide">
      <PageHeader
        title="Timeline"
        subtitle="Stages of your active projects, week by week"
      />
      <div className="toolbar tl-toolbar">
        <IconButton
          label="Previous month"
          onClick={() => setFrom(shiftTimelineRange(from, -1).from)}
        >
          <Icon name="chevronLeft" size={16} />
        </IconButton>
        <h2 className="tl-range" aria-live="polite">
          {rangeLabel}
        </h2>
        <IconButton
          label="Next month"
          onClick={() => setFrom(shiftTimelineRange(from, 1).from)}
        >
          <Icon name="chevronRight" size={16} />
        </IconButton>
        <Button small onClick={() => setFrom(timelineRange(app.today).from)}>
          Today
        </Button>
        <span className="spacer" />
        {paused > 0 && (
          <label className="check-label">
            <input
              type="checkbox"
              checked={showPaused}
              onChange={(e) => setShowPaused(e.target.checked)}
            />
            Show paused ({paused})
          </label>
        )}
      </div>
      <p className="tl-legend muted">
        <span className="tl-key" aria-hidden="true" /> Stage dates
        <span className="tl-key derived" aria-hidden="true" /> From task due
        dates (set dates in a project's Settings)
      </p>

      {loading && <p className="muted">Loading…</p>}
      {error && !data && <Callout tone="danger">{error}</Callout>}
      {data && projects.length === 0 && (
        <EmptyState
          title="No projects on the timeline"
          message="Active projects with stages show up here."
        />
      )}
      {data && projects.length > 0 && (
        <div className="tl-scroll">
          <div className="timeline">
            <div className="tl-head" aria-hidden="true">
              <div className="tl-corner" />
              <div className="tl-scale">
                <div className="tl-months">
                  {monthSegments(from, to).map((m) => {
                    const { year, month } = dateParts(m.first);
                    return (
                      <div
                        key={m.first}
                        className="tl-month"
                        style={{
                          left: `${s.at(m.first)}%`,
                          width: `${s.width(diffDays(m.first, m.last) + 1)}%`,
                        }}
                      >
                        {MONTH_NAMES[month - 1]} {year}
                      </div>
                    );
                  })}
                </div>
                <div className="tl-weeks">
                  {weeks.map((d) => (
                    <div
                      key={d}
                      className="tl-week"
                      style={{ left: `${s.at(d)}%` }}
                    >
                      {dateParts(d).day}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="tl-body">
              <div className="tl-grid" aria-hidden="true">
                {weeks.map((d) => (
                  <div
                    key={d}
                    className="tl-gridline"
                    style={{ left: `${s.at(d)}%` }}
                  />
                ))}
                {showToday && (
                  <div
                    className="tl-today"
                    style={{ left: `${s.at(today) + s.width(0.5)}%` }}
                    title={`Today, ${shortDate(today)}`}
                  />
                )}
              </div>
              {projects.map((p) => (
                <ProjectRows
                  key={p.id}
                  project={p}
                  color={projectColor(p)}
                  from={from}
                  to={to}
                  today={today}
                  at={s.at}
                  width={s.width}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}

function ProjectRows({
  project: p,
  color,
  from,
  to,
  today,
  at,
  width,
}: {
  project: TimelineProject;
  color: string;
  from: IsoDate;
  to: IsoDate;
  today: IsoDate;
  at: (d: IsoDate) => number;
  width: (n: number) => number;
}) {
  return (
    <section
      className="tl-project"
      aria-label={p.name}
      style={{ ["--bar" as string]: color } as CSSProperties}
    >
      <div className="tl-row tl-project-row">
        <div className="tl-label">
          <Link to={`/projects/${p.id}`} className="tl-project-name">
            <ProjectMark project={p} size={15} className="tl-mark" />
            <span className="tl-name">{p.name}</span>
          </Link>
          {p.status === "paused" && (
            <Badge tone="warning" dot>
              paused
            </Badge>
          )}
          <HealthBadge health={p.health} name={p.name} small />
        </div>
        <div className="tl-track">
          {p.stages.length === 0 && (
            <span className="tl-note muted">No stages</span>
          )}
        </div>
      </div>
      {p.stages.length > 0 && (
        <ul className="tl-stages" aria-label={`${p.name} stages`}>
          {p.stages.map((st) => (
            <StageRow
              key={st.id}
              projectId={p.id}
              stage={st}
              current={st.id === p.currentStageId}
              from={from}
              to={to}
              today={today}
              at={at}
              width={width}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function StageRow({
  projectId,
  stage,
  current,
  from,
  to,
  today,
  at,
  width,
}: {
  projectId: string;
  stage: TimelineStage;
  current: boolean;
  from: IsoDate;
  to: IsoDate;
  today: IsoDate;
  at: (d: IsoDate) => number;
  width: (n: number) => number;
}) {
  const span = stage.span;
  const inRange = !!span && span.end >= from && span.start <= to;
  let bar = null;
  if (span && inRange) {
    const start = span.start < from ? from : span.start;
    const end = span.end > to ? to : span.end;
    const pct = stage.readiness.percent;
    const label =
      `${stage.name}: ${spanText(span, today)} (${sourceText(span)})` +
      (pct === null ? "" : `, ${pct}% done`);
    bar = (
      <Link
        to={`/projects/${projectId}`}
        className={
          "tl-bar" +
          (isDerivedSpan(span) ? " derived" : "") +
          (span.startDerived && !span.endDerived ? " derived-start" : "") +
          (span.endDerived && !span.startDerived ? " derived-end" : "") +
          (span.start < from ? " clip-start" : "") +
          (span.end > to ? " clip-end" : "") +
          (current ? " current" : "")
        }
        style={{
          left: `${at(start)}%`,
          width: `${width(diffDays(start, end) + 1)}%`,
        }}
        aria-label={label}
        title={`${label}. Open the project.`}
      >
        <span className="tl-bar-text">{stage.name}</span>
        {pct !== null && (
          <span
            className="tl-bar-fill"
            style={{ width: `${pct}%` }}
            aria-hidden="true"
          />
        )}
      </Link>
    );
  }
  return (
    <li className="tl-row">
      <div className="tl-label tl-stage-label">
        <span className="tl-name" title={stage.name}>
          {stage.name}
        </span>
        {current && (
          <Badge tone="accent" title="The stage running today">
            now
          </Badge>
        )}
        <ReadinessAlert readiness={stage.readiness} name={stage.name} />
      </div>
      <div className="tl-track">
        {bar}
        {!span && <span className="tl-note muted">No dates</span>}
        {span && !inRange && (
          <span className={"tl-note muted" + (span.end < from ? "" : " end")}>
            {span.end < from ? "← " : ""}
            {spanText(span, today)}
            {span.end < from ? "" : " →"}
          </span>
        )}
      </div>
    </li>
  );
}
