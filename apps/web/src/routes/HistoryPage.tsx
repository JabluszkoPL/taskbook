import { useState } from "react";
import { api } from "../lib/api";
import { projectLabel, useAppData } from "../lib/appData";
import { HistoryFeed } from "../components/history/HistoryList";
import { Page, PageHeader } from "../components/ui/Page";
import { Panel } from "../components/ui/Panel";

/** Every change, newest first, filtered by project and date range. */
export function HistoryPage() {
  const app = useAppData();
  const [project, setProject] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const filter = {
    project: project || undefined,
    since: since || undefined,
    until: until || undefined,
  };
  return (
    <Page>
      <PageHeader
        title="History"
        subtitle="Every change: by you, by AI assistants (MCP), by imports and by Taskbook itself."
      />
      <div className="filter-bar" role="search" aria-label="Filter history">
        <select
          aria-label="Project"
          value={project}
          onChange={(e) => setProject(e.target.value)}
        >
          <option value="">All projects</option>
          {app.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {projectLabel(p)}
            </option>
          ))}
        </select>
        <label className="inline-label">
          From
          <input
            type="date"
            value={since}
            onChange={(e) => setSince(e.target.value)}
          />
        </label>
        <label className="inline-label">
          To
          <input
            type="date"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
          />
        </label>
      </div>
      <Panel>
        <HistoryFeed
          queryKey={JSON.stringify(filter)}
          load={(q) => api.history({ ...filter, ...q })}
        />
      </Panel>
    </Page>
  );
}
