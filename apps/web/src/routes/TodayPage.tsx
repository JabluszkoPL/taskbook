import { useRef } from "react";
import { Link } from "react-router-dom";
import type { AgendaView, TaskView } from "@taskbook/contracts";
import { groupWaiting, type ID } from "@taskbook/core";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { useWithLingering } from "../lib/lingering";
import { longDate, plural, weekdayShort, shortDate } from "../lib/format";
import { useQuery } from "../lib/useQuery";
import { QuickAdd } from "../components/tasks/QuickAdd";
import { TaskList, TaskSection } from "../components/tasks/TaskList";
import { Callout } from "../components/ui/Callout";
import { EmptyState } from "../components/ui/EmptyState";
import { Page, PageHeader } from "../components/ui/Page";

const NONE: TaskView[] = [];

/**
 * Today: first what is overdue (status unknown), then what is
 * due today, then the next 7 days, then what is waiting on others, grouped
 * by the person waited on (nobody named last). A waiting task whose
 * follow-up date has come shows a Nudge button (TaskRow).
 */
export function TodayPage() {
  const app = useAppData();
  const { data, loading, error } = useQuery<AgendaView>(
    `agenda:${app.today}`,
    () => api.agenda(7),
    ["tasks", "projects", "people"],
  );

  // Sections that hide when empty stay while a task completed here lingers.
  const overdue = useWithLingering(data?.overdue ?? NONE, "today:overdue");
  const waiting = useWithLingering(data?.waiting ?? NONE, "today:waiting");
  // A task completed here no longer waits on anyone, but its row lingers in
  // the group it was in.
  const groupOf = useRef(new Map<ID, ID | null>());
  for (const t of data?.waiting ?? NONE)
    groupOf.current.set(t.id, t.waitingOn ?? null);
  const waitingGroups = groupWaiting(
    waiting,
    (id) => app.person(id)?.name ?? "",
    (t) =>
      groupOf.current.has(t.id)
        ? groupOf.current.get(t.id)!
        : (t.waitingOn ?? null),
  );
  const upcomingCount =
    data?.upcoming.reduce((n, d) => n + d.tasks.length, 0) ?? 0;

  return (
    <Page>
      <PageHeader
        title="Today"
        subtitle={
          <>
            {longDate(app.today)}
            {data && (
              <>
                {" · "}
                {data.overdue.length > 0 && `${data.overdue.length} overdue · `}
                {plural(data.dueToday.length, "task")} today
              </>
            )}
          </>
        }
      />
      <QuickAdd />
      {loading && <p className="muted">Loading…</p>}
      {error && !data && <Callout tone="danger">{error}</Callout>}
      {data && (
        <div className="stack agenda">
          {overdue.length > 0 && (
            <TaskSection
              id="sec-overdue"
              title="Overdue - status unknown"
              count={data.overdue.length}
              tone="danger"
            >
              <TaskList label="Overdue - status unknown" tasks={overdue} />
            </TaskSection>
          )}
          <TaskSection
            id="sec-today"
            title="Today"
            count={data.dueToday.length}
            tone="accent"
          >
            <TaskList
              label="Due today"
              tasks={data.dueToday}
              empty={
                <EmptyState
                  compact
                  title="Nothing due today"
                  message={
                    data.overdue.length
                      ? "Check the overdue items above."
                      : "Enjoy it, or add something."
                  }
                />
              }
            />
          </TaskSection>
          <TaskSection id="sec-next" title="Next 7 days" count={upcomingCount}>
            {data.upcoming.length === 0 ? (
              <EmptyState compact title="Nothing in the next 7 days" />
            ) : (
              data.upcoming.map((day) => (
                <div key={day.date} className="day-group">
                  <h3 className="day-title">
                    {weekdayShort(day.date)}{" "}
                    <span className="muted">
                      {shortDate(day.date, app.today)}
                    </span>
                  </h3>
                  <TaskList label={`Due ${day.date}`} tasks={day.tasks} />
                </div>
              ))
            )}
          </TaskSection>
          {waiting.length > 0 && (
            <TaskSection
              id="sec-waiting"
              title="Waiting"
              count={data.waiting.length}
            >
              {waitingGroups.map((g) => {
                const who = g.personId ? app.person(g.personId) : undefined;
                const name = g.personId ? (who?.name ?? "someone") : null;
                return (
                  <div key={g.personId ?? "none"} className="day-group">
                    <h3 className="day-title waiting-group-title">
                      {name ? (
                        <>
                          Waiting on{" "}
                          <Link to={`/people/${g.personId}`}>{name}</Link>
                        </>
                      ) : (
                        "No one named"
                      )}
                      <span className="muted">{g.tasks.length}</span>
                    </h3>
                    <TaskList
                      label={
                        name ? `Waiting on ${name}` : "Waiting on no one named"
                      }
                      tasks={g.tasks}
                    />
                  </div>
                );
              })}
            </TaskSection>
          )}
        </div>
      )}
    </Page>
  );
}
