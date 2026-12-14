import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { HistoryPage, HistoryQuery } from "@taskbook/contracts";
import type { Actor, HistoryEvent, HistoryKind } from "@taskbook/core";
import { errorMessage } from "../../lib/api";
import { useAppData } from "../../lib/appData";
import { formatInstant, relativeTime } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { useQuery } from "../../lib/useQuery";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/EmptyState";
import { Icon, type IconName } from "../ui/Icon";

const ACTOR_LABEL: Record<Actor, string> = {
  user: "You",
  mcp: "AI (MCP)",
  import: "Import",
};

function kindIcon(kind: HistoryKind): IconName {
  if (kind === "task_completed") return "checkCircle";
  if (kind === "task_reopened") return "refresh";
  if (kind === "due_changed" || kind === "reminder_changed") return "calendar";
  if (kind === "comment_added") return "message";
  if (kind.startsWith("person")) return "user";
  if (kind.startsWith("attachment")) return "paperclip";
  if (kind.startsWith("template")) return "template";
  if (kind.startsWith("stage") || kind === "moved_stage") return "layers";
  if (kind.startsWith("project") || kind === "moved_project") return "folder";
  if (kind.endsWith("deleted")) return "trash";
  if (kind === "import_applied") return "upload";
  if (kind === "backup_restored") return "history";
  if (kind === "recurrence_changed") return "repeat";
  return "edit";
}

interface HistoryListProps {
  events: HistoryEvent[];
  /** Show which task / project each event is about (feeds, not a task's own). */
  showSubject?: boolean;
}

/** A timeline of history events, newest first. */
export function HistoryList({ events, showSubject = false }: HistoryListProps) {
  const app = useAppData();
  const { openTask } = useTaskPanel();
  return (
    <ol className="history-list">
      {events.map((e) => {
        const project = app.project(e.projectId);
        const title =
          e.after && typeof e.after === "object" && "title" in e.after
            ? String((e.after as { title: unknown }).title)
            : null;
        return (
          <li key={e.id} className={`history-item actor-${e.actor}`}>
            <span className="history-icon" aria-hidden="true">
              <Icon name={kindIcon(e.kind)} size={13} />
            </span>
            <div className="history-body">
              <div className="history-summary">{e.summary}</div>
              <div className="history-meta">
                <span className={`actor-badge actor-${e.actor}`}>
                  {ACTOR_LABEL[e.actor]}
                </span>
                <time dateTime={e.at} title={formatInstant(e.at)}>
                  {relativeTime(e.at)}
                </time>
                {showSubject && e.taskId && e.kind !== "task_deleted" && (
                  <button
                    type="button"
                    className="link-btn history-subject"
                    onClick={() => openTask(e.taskId!)}
                  >
                    {title ?? "Open task"}
                  </button>
                )}
                {showSubject && project && (
                  <Link
                    to={`/projects/${project.id}`}
                    className="history-project"
                  >
                    {project.name}
                  </Link>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface HistoryFeedProps {
  /** Which events: a project's, a task's, or everything. */
  load: (query: HistoryQuery) => Promise<HistoryPage>;
  /** Changes when the filter changes, to reload from the top. */
  queryKey: string;
  showSubject?: boolean;
  pageSize?: number;
}

/** A paged history feed that stays live ("Load older" for more). */
export function HistoryFeed({
  load,
  queryKey,
  showSubject = true,
  pageSize = 50,
}: HistoryFeedProps) {
  const first = useQuery(
    `history:${queryKey}`,
    () => load({ limit: String(pageSize) }),
    ["history"],
  );
  const [older, setOlder] = useState<HistoryEvent[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setOlder([]);
    setNext(first.data?.nextBefore ?? null);
  }, [first.data]);

  if (first.loading) return <p className="muted">Loading…</p>;
  if (first.error) return <p className="muted">{first.error}</p>;
  const events = [...(first.data?.events ?? []), ...older];
  if (!events.length)
    return (
      <EmptyState
        compact
        title="No activity yet"
        message="Changes show up here as they happen."
      />
    );

  return (
    <>
      <HistoryList events={events} showSubject={showSubject} />
      {error && <p className="muted">{error}</p>}
      {next !== null && (
        <div className="history-more">
          <Button
            small
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const page = await load({
                  before: String(next),
                  limit: String(pageSize),
                });
                setOlder((o) => [...o, ...page.events]);
                setNext(page.nextBefore);
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Load older
          </Button>
        </div>
      )}
    </>
  );
}
