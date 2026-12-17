import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { HistoryPage, HistoryQuery } from "@taskbook/contracts";
import {
  undoPlan,
  type Actor,
  type HistoryEvent,
  type HistoryKind,
} from "@taskbook/core";
import { api, errorMessage } from "../../lib/api";
import { useAppData } from "../../lib/appData";
import { formatInstant, relativeTime } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { useQuery } from "../../lib/useQuery";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/EmptyState";
import { Icon, type IconName } from "../ui/Icon";
import { useToast } from "../ui/Toast";

const ACTOR_LABEL: Record<Actor, string> = {
  user: "You",
  mcp: "AI (MCP)",
  import: "Import",
  system: "Taskbook",
};

function kindIcon(kind: HistoryKind): IconName {
  if (kind === "task_completed") return "checkCircle";
  if (kind === "task_reopened") return "refresh";
  if (kind === "task_starred" || kind === "task_unstarred") return "star";
  if (kind === "due_changed" || kind === "reminder_changed") return "calendar";
  if (kind === "moved_to_someday") return "cloud";
  if (kind === "task_scheduled") return "calendar";
  if (kind === "comment_added") return "message";
  if (kind === "task_focused") return "timer";
  if (kind.startsWith("blocker") || kind === "task_unblocked") return "lock";
  if (kind === "talking_point_deleted") return "trash";
  if (kind.startsWith("talking_point")) return "message";
  if (kind.startsWith("person")) return "user";
  if (kind.startsWith("attachment")) return "paperclip";
  if (kind.startsWith("template")) return "template";
  if (kind === "checklist_deleted") return "trash";
  if (kind.startsWith("checklist")) return "list";
  if (kind.startsWith("stage") || kind === "moved_stage") return "layers";
  if (kind.startsWith("project") || kind === "moved_project") return "folder";
  if (kind.endsWith("deleted") || kind === "task_trashed") return "trash";
  if (kind === "task_restored") return "refresh";
  if (kind === "import_applied") return "upload";
  if (kind === "backup_restored") return "history";
  if (kind === "recurrence_changed" || kind === "occurrences_missed")
    return "repeat";
  return "edit";
}

/** Events about a task that cannot be opened now: deleted, or in the trash. */
const GONE = new Set<HistoryKind>(["task_deleted", "task_trashed"]);

interface HistoryListProps {
  events: HistoryEvent[];
  /** Show which task / project each event is about (feeds, not a task's own). */
  showSubject?: boolean;
}

/** A timeline of history events, newest first. */
export function HistoryList({ events, showSubject = false }: HistoryListProps) {
  const app = useAppData();
  const { openTask } = useTaskPanel();
  const toast = useToast();
  const [undoing, setUndoing] = useState<string | null>(null);
  const undo = async (e: HistoryEvent) => {
    setUndoing(e.id);
    try {
      await api.undoHistory(e.id);
      toast("Change undone");
    } catch (err) {
      toast(errorMessage(err), { isError: true });
    } finally {
      setUndoing(null);
    }
  };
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
                {showSubject && e.taskId && !GONE.has(e.kind) && (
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
                {undoPlan(e) && (
                  <button
                    type="button"
                    className="link-btn history-undo"
                    disabled={undoing === e.id}
                    aria-label={`Undo: ${e.summary}`}
                    onClick={() => void undo(e)}
                  >
                    Undo
                  </button>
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
/**
 * Fold a fresh first page into what is already on screen: history is
 * append-only, so only events newer than the newest one shown are added
 * (on top); pages loaded with "Load older" stay.
 */
export function mergeNewest(
  shown: readonly HistoryEvent[],
  firstPage: readonly HistoryEvent[],
): HistoryEvent[] {
  const newest = shown.reduce((m, e) => Math.max(m, e.seq), -Infinity);
  const fresh = firstPage.filter((e) => e.seq > newest);
  return fresh.length ? [...fresh, ...shown] : [...shown];
}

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
  const [shown, setShown] = useState<{
    key: string;
    events: HistoryEvent[];
    next: number | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const page = first.data;
    if (!page) return;
    setShown((cur) =>
      cur && cur.key === queryKey
        ? { ...cur, events: mergeNewest(cur.events, page.events) }
        : { key: queryKey, events: page.events, next: page.nextBefore },
    );
  }, [first.data, queryKey]);

  const current = shown?.key === queryKey ? shown : null;
  if (!current) {
    if (first.error) return <p className="muted">{first.error}</p>;
    return <p className="muted">Loading…</p>;
  }
  const { events, next } = current;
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
                setShown((cur) =>
                  cur && cur.key === queryKey
                    ? {
                        key: queryKey,
                        events: [
                          ...cur.events,
                          ...page.events.filter(
                            (e) => !cur.events.some((x) => x.id === e.id),
                          ),
                        ],
                        next: page.nextBefore,
                      }
                    : cur,
                );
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
