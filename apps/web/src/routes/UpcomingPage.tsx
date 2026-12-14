import { Link } from "react-router-dom";
import type { AgendaView } from "@taskbook/contracts";
import { addDays } from "@taskbook/core";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { dueLabel, longDate, plural } from "../lib/format";
import { useQuery } from "../lib/useQuery";
import { QuickAdd } from "../components/tasks/QuickAdd";
import { TaskList, TaskSection } from "../components/tasks/TaskList";
import { Callout } from "../components/ui/Callout";
import { EmptyState } from "../components/ui/EmptyState";
import { Page, PageHeader } from "../components/ui/Page";

const DAYS = 28;

/** The next four weeks, one group per day that has tasks. */
export function UpcomingPage() {
  const app = useAppData();
  const { data, loading, error } = useQuery<AgendaView>(
    `agenda28:${app.today}`,
    () => api.agenda(DAYS),
    ["tasks", "projects", "people"],
  );
  const total = data
    ? data.dueToday.length +
      data.upcoming.reduce((n, d) => n + d.tasks.length, 0)
    : 0;
  const days = data
    ? [{ date: app.today, tasks: data.dueToday }, ...data.upcoming].filter(
        (d) => d.tasks.length,
      )
    : [];

  return (
    <Page>
      <PageHeader
        title="Upcoming"
        subtitle={`Today to ${longDate(addDays(app.today, DAYS))}${data ? ` · ${plural(total, "task")}` : ""}`}
      />
      <QuickAdd />
      {loading && <p className="muted">Loading…</p>}
      {error && !data && <Callout tone="danger">{error}</Callout>}
      {data && data.overdue.length > 0 && (
        <Callout
          tone="warning"
          title={`${plural(data.overdue.length, "overdue task")}`}
        >
          Triage them on <Link to="/">Today</Link>.
        </Callout>
      )}
      {data && days.length === 0 && (
        <EmptyState
          title="Nothing scheduled"
          message="Tasks with a due date in the next four weeks show up here."
        />
      )}
      <div className="stack">
        {days.map((d) => (
          <TaskSection
            key={d.date}
            id={`day-${d.date}`}
            title={
              <>
                {dueLabel(d.date, app.today)}{" "}
                <span className="muted">{longDate(d.date)}</span>
              </>
            }
            count={d.tasks.length}
            tone={d.date === app.today ? "accent" : undefined}
          >
            <TaskList label={`Due ${d.date}`} tasks={d.tasks} />
          </TaskSection>
        ))}
      </div>
    </Page>
  );
}
