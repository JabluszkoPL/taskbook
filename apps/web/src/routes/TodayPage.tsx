import type { AgendaView } from "@taskbook/contracts";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { longDate, plural, weekdayShort, shortDate } from "../lib/format";
import { useQuery } from "../lib/useQuery";
import { OverdueActions } from "../components/tasks/OverdueActions";
import { QuickAdd } from "../components/tasks/QuickAdd";
import { TaskList, TaskSection } from "../components/tasks/TaskList";
import { Callout } from "../components/ui/Callout";
import { EmptyState } from "../components/ui/EmptyState";
import { Page, PageHeader } from "../components/ui/Page";

/**
 * Today: first what is overdue (status unknown, triage each), then what is
 * due today, then the next 7 days, then what is waiting on others.
 */
export function TodayPage() {
  const app = useAppData();
  const { data, loading, error } = useQuery<AgendaView>(
    `agenda:${app.today}`,
    () => api.agenda(7),
    ["tasks", "projects", "people"],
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
          {data.overdue.length > 0 && (
            <TaskSection
              id="sec-overdue"
              title="Overdue - status unknown"
              count={data.overdue.length}
              tone="danger"
            >
              <p className="section-hint">
                Nothing is assumed done. Confirm each one, reschedule it or
                close it.
              </p>
              <TaskList
                label="Overdue - status unknown"
                tasks={data.overdue}
                rowProps={(t) => ({ actions: <OverdueActions task={t} /> })}
              />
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
                      ? "Triage the overdue items above."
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
          {data.waiting.length > 0 && (
            <TaskSection
              id="sec-waiting"
              title="Waiting"
              count={data.waiting.length}
            >
              <TaskList label="Waiting" tasks={data.waiting} />
            </TaskSection>
          )}
        </div>
      )}
    </Page>
  );
}
