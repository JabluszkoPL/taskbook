import { useState } from "react";
import { Link } from "react-router-dom";
import type { TrashItem } from "@taskbook/contracts";
import { api, errorMessage } from "../lib/api";
import { useAppData } from "../lib/appData";
import { formatInstant, plural, relativeTime } from "../lib/format";
import { useTaskPanel } from "../lib/panel";
import { useQuery } from "../lib/useQuery";
import { ProjectMark } from "../components/project/ProjectMark";
import { Button } from "../components/ui/Button";
import { useConfirm } from "../components/ui/ConfirmDialog";
import { EmptyState } from "../components/ui/EmptyState";
import { Page, PageHeader } from "../components/ui/Page";
import { Panel } from "../components/ui/Panel";
import { useToast } from "../components/ui/Toast";

/** "in 29 days", "today" (the next purge takes it). */
function purgeIn(daysLeft: number): string {
  return daysLeft <= 0 ? "today" : `in ${plural(daysLeft, "day")}`;
}

/**
 * Deleted tasks, newest first: restore one (with its subtasks), delete one
 * forever, or empty the trash. The host deletes what has been here for 30
 * days by itself.
 */
export function TrashPage() {
  const app = useAppData();
  const toast = useToast();
  const confirm = useConfirm();
  const { openTask } = useTaskPanel();
  const [busy, setBusy] = useState<string | null>(null);
  const trash = useQuery("trash", api.trash, ["tasks"]);
  const items = trash.data?.items ?? [];
  const days = trash.data?.retentionDays ?? 30;

  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast(ok);
    } catch (err) {
      toast(errorMessage(err), { isError: true });
    } finally {
      setBusy(null);
    }
  };

  const restore = async (item: TrashItem) => {
    setBusy(item.task.id);
    try {
      await api.restoreTask(item.task.id);
      toast(`Restored "${item.task.title}"`, {
        action: { label: "Open", onClick: () => openTask(item.task.id) },
      });
    } catch (err) {
      toast(errorMessage(err), { isError: true });
    } finally {
      setBusy(null);
    }
  };

  const deleteForever = async (item: TrashItem) => {
    const ok = await confirm({
      title: "Delete forever?",
      message:
        `"${item.task.title}"` +
        (item.subtaskCount
          ? ` and its ${plural(item.subtaskCount, "subtask")}`
          : "") +
        " will be deleted for good. This cannot be undone.",
      confirmLabel: "Delete forever",
      danger: true,
    });
    if (ok)
      await act(
        item.task.id,
        () => api.deleteForever(item.task.id),
        `Deleted "${item.task.title}" forever`,
      );
  };

  const empty = async () => {
    const ok = await confirm({
      title: "Empty the trash?",
      message: `${plural(items.length, "task")} will be deleted for good, with their subtasks. This cannot be undone.`,
      confirmLabel: "Empty trash",
      danger: true,
    });
    if (ok) await act("all", () => api.emptyTrash(), "Trash emptied");
  };

  return (
    <Page>
      <PageHeader
        title="Trash"
        subtitle={`Deleted tasks stay here for ${days} days, then they are deleted for good.`}
        actions={
          items.length > 0 && (
            <Button
              variant="danger"
              icon="trash"
              disabled={busy !== null}
              onClick={() => void empty()}
            >
              Empty trash
            </Button>
          )
        }
      />
      {trash.loading ? (
        <p className="muted">Loading…</p>
      ) : trash.error && !trash.data ? (
        <p className="muted">{trash.error}</p>
      ) : items.length === 0 ? (
        <EmptyState
          title="The trash is empty"
          message="Tasks you delete land here, and can be restored for 30 days."
        />
      ) : (
        <Panel flush>
          <table className="data-table trash-table" aria-label="Trash">
            <thead>
              <tr>
                <th scope="col">Task</th>
                <th scope="col">Project</th>
                <th scope="col">Deleted</th>
                <th scope="col">Gone for good</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const project = app.project(item.task.projectId);
                return (
                  <tr key={item.task.id}>
                    <td>
                      <div className="trash-title">{item.task.title}</div>
                      {(item.subtaskCount > 0 || item.parentTitle) && (
                        <div className="muted trash-sub">
                          {item.parentTitle
                            ? `Subtask of "${item.parentTitle}"`
                            : `With ${plural(item.subtaskCount, "subtask")}`}
                        </div>
                      )}
                    </td>
                    <td>
                      {project && (
                        <Link
                          to={`/projects/${project.id}`}
                          className="trash-project"
                        >
                          <ProjectMark project={project} />
                          {project.name}
                        </Link>
                      )}
                    </td>
                    <td className="muted">
                      <time
                        dateTime={item.deletedAt}
                        title={formatInstant(item.deletedAt)}
                      >
                        {relativeTime(item.deletedAt)}
                      </time>
                    </td>
                    <td className="muted">{purgeIn(item.daysLeft)}</td>
                    <td className="trash-actions">
                      <Button
                        small
                        icon="refresh"
                        disabled={busy !== null}
                        aria-label={`Restore "${item.task.title}"`}
                        onClick={() => void restore(item)}
                      >
                        Restore
                      </Button>
                      <Button
                        small
                        variant="ghost"
                        icon="trash"
                        disabled={busy !== null}
                        aria-label={`Delete forever: "${item.task.title}"`}
                        onClick={() => void deleteForever(item)}
                      >
                        Delete forever
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      )}
    </Page>
  );
}
