import type { NotificationList } from "@taskbook/contracts";
import type { Notification, NotificationKind } from "@taskbook/core";
import { api } from "../lib/api";
import { formatInstant, relativeTime } from "../lib/format";
import { useTaskPanel } from "../lib/panel";
import { useTaskActions } from "../lib/taskActions";
import { useQuery } from "../lib/useQuery";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon, type IconName } from "../components/ui/Icon";
import { Page, PageHeader } from "../components/ui/Page";
import { Panel } from "../components/ui/Panel";

const KIND_ICON: Record<NotificationKind, IconName> = {
  due: "calendar",
  reminder: "bell",
  daily_digest: "sun",
  overdue_digest: "alert",
};

/** The in-app notification centre: what fired, newest first. */
export function NotificationsPage() {
  const { data, error } = useQuery<NotificationList>(
    "notifications",
    () => api.notifications({ limit: 200 }),
    ["notifications"],
  );
  const { openTask } = useTaskPanel();
  const act = useTaskActions();

  const open = (n: Notification) => {
    if (!n.readAt) void act.run(api.markRead(n.id));
    if (n.taskId) openTask(n.taskId);
  };

  return (
    <Page width="narrow">
      <PageHeader
        title="Notifications"
        subtitle={data ? `${data.unread} unread` : undefined}
        actions={
          <Button
            icon="check"
            disabled={!data?.unread}
            onClick={() => void act.run(api.markAllRead())}
          >
            Mark all read
          </Button>
        }
      />
      {error && <p className="muted">{error}</p>}
      {data &&
        (data.notifications.length === 0 ? (
          <EmptyState
            title="No notifications yet"
            message="Due dates, reminders and the daily digest show up here."
          />
        ) : (
          <Panel flush>
            <ul className="notif-list">
              {data.notifications.map((n) => (
                <li
                  key={n.id}
                  className={"notif" + (n.readAt ? "" : " unread")}
                >
                  <button
                    type="button"
                    className="notif-main"
                    onClick={() => open(n)}
                  >
                    <span className="notif-icon" aria-hidden="true">
                      <Icon name={KIND_ICON[n.kind]} size={15} />
                    </span>
                    <span className="notif-text">
                      <span className="notif-title">
                        {!n.readAt && (
                          <span className="visually-hidden">Unread: </span>
                        )}
                        {n.title}
                      </span>
                      {n.body && <span className="notif-body">{n.body}</span>}
                    </span>
                    <time
                      dateTime={n.fireAt}
                      title={formatInstant(n.fireAt)}
                      className="notif-time"
                    >
                      {relativeTime(n.fireAt)}
                    </time>
                  </button>
                  {!n.readAt && (
                    <Button
                      small
                      variant="ghost"
                      onClick={() => void act.run(api.markRead(n.id))}
                    >
                      Mark read
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
        ))}
    </Page>
  );
}
