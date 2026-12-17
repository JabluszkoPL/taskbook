import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { TaskListQuery, TaskView } from "@taskbook/contracts";
import { TASK_SORTS, TASK_STATUSES, type TaskSort } from "@taskbook/core";
import { api } from "../lib/api";
import { projectLabel, useAppData } from "../lib/appData";
import { plural, STATUS_LABEL } from "../lib/format";
import { useSelection } from "../lib/selection";
import { useQuery } from "../lib/useQuery";
import { QuickAdd } from "../components/tasks/QuickAdd";
import { TaskList } from "../components/tasks/TaskList";
import { Button } from "../components/ui/Button";
import { Callout } from "../components/ui/Callout";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { Page, PageHeader } from "../components/ui/Page";

const SORT_LABEL: Record<TaskSort, string> = {
  due: "Due date",
  starred: "Starred first",
  manual: "Manual order",
  created: "Newest",
  updated: "Recently changed",
  title: "Title",
};

/** The most tasks one list shows. */
const LIMIT = 500;
export const SEARCH_DELAY_MS = 200;

const FILTER_KEYS = [
  "project",
  "person",
  "status",
  "text",
  "includeDone",
  "starred",
  "sort",
  "subtasks",
  "someday",
];

/** Every task, filtered by project, person, status, star and text; sorted. */
export function AllTasksPage() {
  const app = useAppData();
  const id = useId();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const set = (k: string, v: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (v) next.set(k, v);
        else next.delete(k);
        return next;
      },
      { replace: true },
    );

  const statuses = get("status") ? get("status").split(",") : [];
  const query: TaskListQuery = {
    project: get("project") || undefined,
    person: get("person") || undefined,
    status: get("status") || undefined,
    text: get("text") || undefined,
    includeDone: get("includeDone") === "true" ? "true" : undefined,
    starred: get("starred") === "true" ? "true" : undefined,
    sort: (get("sort") as TaskSort) || "due",
    parent: get("subtasks") === "true" ? undefined : "none",
    someday:
      get("someday") === "true" || get("someday") === "false"
        ? (get("someday") as "true" | "false")
        : undefined,
    limit: String(LIMIT),
  };
  const key = JSON.stringify(query);
  const { data, loading, error, stale } = useQuery<TaskView[]>(
    `tasks:${key}`,
    () => api.tasks(query),
    ["tasks", "projects", "people"],
    { keepPrevious: true },
  );
  const filtered = FILTER_KEYS.some((k) => params.has(k));

  // Typing in the search box updates the URL (and the query) after a pause.
  const urlText = get("text");
  const [text, setText] = useState(urlText);
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setText(urlText);
  }, [urlText]);
  useEffect(() => {
    if (!typing.current) return;
    const t = setTimeout(() => {
      typing.current = false;
      if (text !== urlText) set("text", text);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // Rows that left the list (a filter changed) can't stay selected.
  const selection = useSelection();
  const { retain } = selection;
  useEffect(() => {
    if (data && !stale) retain(data.map((t) => t.id));
  }, [data, stale, retain]);

  return (
    <Page>
      <PageHeader
        title="All tasks"
        subtitle={data ? plural(data.length, "task") : undefined}
      />
      <QuickAdd projectId={get("project") || null} />
      <div className="filter-bar" role="search" aria-label="Filter tasks">
        <div className="search-box">
          <Icon name="search" size={15} />
          <input
            type="search"
            aria-label="Search title and notes"
            placeholder="Search…"
            value={text}
            onChange={(e) => {
              typing.current = true;
              setText(e.target.value);
            }}
          />
        </div>
        <select
          aria-label="Project"
          value={get("project")}
          onChange={(e) => set("project", e.target.value)}
        >
          <option value="">All projects</option>
          {app.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {projectLabel(p)}
              {p.status === "archived" ? " (archived)" : ""}
            </option>
          ))}
        </select>
        <select
          aria-label="Person"
          value={get("person")}
          onChange={(e) => set("person", e.target.value)}
        >
          <option value="">Anyone</option>
          {app.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Someday"
          value={get("someday")}
          onChange={(e) => set("someday", e.target.value)}
        >
          <option value="">With Someday</option>
          <option value="false">Without Someday</option>
          <option value="true">Only Someday</option>
        </select>
        <select
          aria-label="Sort"
          value={get("sort") || "due"}
          onChange={(e) =>
            set("sort", e.target.value === "due" ? "" : e.target.value)
          }
        >
          {TASK_SORTS.map((s) => (
            <option key={s} value={s}>
              Sort: {SORT_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="filter-bar filter-chips" role="group" aria-label="Status">
        {TASK_STATUSES.map((s) => {
          const on = statuses.includes(s);
          return (
            <button
              key={s}
              type="button"
              aria-pressed={on}
              className={"toggle-chip " + (on ? "on" : "off")}
              onClick={() =>
                set(
                  "status",
                  (on
                    ? statuses.filter((x) => x !== s)
                    : [...statuses, s]
                  ).join(","),
                )
              }
            >
              <span className="toggle-dot" aria-hidden="true" />
              {STATUS_LABEL[s]}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={get("starred") === "true"}
          className={
            "toggle-chip star-chip " +
            (get("starred") === "true" ? "on" : "off")
          }
          onClick={() =>
            set("starred", get("starred") === "true" ? "" : "true")
          }
        >
          <Icon name="star" size={12} />
          Starred
        </button>
        <label className="check-label" htmlFor={`${id}-done`}>
          <input
            id={`${id}-done`}
            type="checkbox"
            checked={get("includeDone") === "true"}
            disabled={statuses.length > 0}
            onChange={(e) => set("includeDone", e.target.checked ? "true" : "")}
          />
          Show done
        </label>
        <label className="check-label" htmlFor={`${id}-sub`}>
          <input
            id={`${id}-sub`}
            type="checkbox"
            checked={get("subtasks") === "true"}
            onChange={(e) => set("subtasks", e.target.checked ? "true" : "")}
          />
          Include subtasks
        </label>
        {filtered && (
          <Button
            small
            variant="ghost"
            icon="x"
            onClick={() =>
              setParams((p) => {
                const next = new URLSearchParams();
                const task = p.get("task");
                if (task) next.set("task", task);
                return next;
              })
            }
          >
            Clear filters
          </Button>
        )}
      </div>
      {error && <Callout tone="danger">{error}</Callout>}
      {loading && <p className="muted">Loading…</p>}
      {data && data.length >= LIMIT && (
        <p className="muted list-limit" role="status">
          Showing the first {LIMIT} tasks. Narrow the filters to see the rest.
        </p>
      )}
      {data && (
        <TaskList
          label="Tasks"
          tasks={data}
          showStage
          empty={
            <EmptyState
              title={filtered ? "No tasks match" : "No tasks yet"}
              message={
                filtered
                  ? "Try fewer filters."
                  : "Add one above, or press N anywhere."
              }
            />
          }
        />
      )}
    </Page>
  );
}
