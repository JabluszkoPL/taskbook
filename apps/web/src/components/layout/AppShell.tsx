import { useEffect, useRef, useState } from "react";
import {
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { notificationPath } from "@taskbook/core";
import { api } from "../../lib/api";
import { dialogOpen, isEditable } from "../../lib/dom";
import { QUICK_ADD_EVENT } from "../../lib/hostBridge";
import { connectLive, onLiveEvent } from "../../lib/live";
import { showBrowserNotification } from "../../lib/notify";
import { useTaskPanel } from "../../lib/panel";
import { useSelection } from "../../lib/selection";
import { toggleSidebar } from "../../lib/sidebar";
import { useTaskActions } from "../../lib/taskActions";
import { achievements } from "../../lib/achievements";
import { AchievementHost } from "../achievements/AchievementHost";
import { unblockedMessages, unblockedToAnnounce } from "../../lib/unblocked";
import { CelebrationHost } from "../celebration/CelebrationHost";
import { CommandPalette } from "../palette/CommandPalette";
import { BulkBar } from "../tasks/BulkBar";
import { QuickAdd } from "../tasks/QuickAdd";
import { TaskPanelHost } from "../tasks/TaskPanel";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";

/**
 * The frame around every page: sidebar, the routed page, the task panel,
 * the bulk bar, the quick-add dialog, the command palette and the milestone
 * celebration. Also where the live connection, `open_task` / `open_view`,
 * browser notifications and the global keyboard shortcuts are wired.
 */
/** A path inside this app (`/someday`), never another origin (`//x`). */
export function isAppPath(path: unknown): path is string {
  return (
    typeof path === "string" && path.startsWith("/") && !path.startsWith("//")
  );
}

export function AppShell() {
  const [quickOpen, setQuickOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { taskId, openTask, closeTask } = useTaskPanel();
  const selection = useSelection();
  const act = useTaskActions();
  const { pathname } = useLocation();
  const projectMatch = useMatch("/projects/:id/*");
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  // Latest values for the long-lived listeners below.
  const toast = useToast();
  const latest = useRef({
    openTask,
    closeTask,
    taskId,
    selection,
    act,
    toast,
    navigate,
  });
  latest.current = {
    openTask,
    closeTask,
    taskId,
    selection,
    act,
    toast,
    navigate,
  };

  useEffect(() => connectLive(), []);

  // The desktop app's menu-bar "Quick add", and `/?quickadd=1` links.
  useEffect(() => {
    const onQuickAdd = (e: Event) => {
      e.preventDefault();
      setQuickOpen(true);
    };
    window.addEventListener(QUICK_ADD_EVENT, onQuickAdd);
    return () => window.removeEventListener(QUICK_ADD_EVENT, onQuickAdd);
  }, []);
  useEffect(() => {
    if (params.get("quickadd") !== "1") return;
    setQuickOpen(true);
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("quickadd");
        return next;
      },
      { replace: true },
    );
  }, [params, setParams]);

  useEffect(
    () =>
      onLiveEvent((event) => {
        if (event.type === "open_task") latest.current.openTask(event.taskId);
        // The monthly Someday review was clicked: show Someday.
        if (event.type === "open_view" && isAppPath(event.path))
          latest.current.navigate(event.path);
        // An AI assistant finished tasks: show it like a click here.
        if (event.type === "change" && event.actor === "mcp" && event.completed)
          latest.current.act.doneByAssistant(event.completed);
        if (event.type === "change") achievements.observe(event);
        // A blocker closed here (or by an AI assistant) freed other tasks.
        if (event.type === "change") {
          const { toast: show, openTask: open } = latest.current;
          for (const m of unblockedMessages(unblockedToAnnounce(event)))
            show(
              m.message,
              m.taskId
                ? {
                    action: {
                      label: "Open",
                      onClick: () => open(m.taskId!),
                    },
                  }
                : undefined,
            );
        }
        if (event.type === "notification") {
          showBrowserNotification(event.notification, (n) => {
            void api.markRead(n.id).catch(() => {});
            const path = notificationPath(n);
            if (n.taskId) latest.current.openTask(n.taskId);
            else if (path) latest.current.navigate(path);
          });
        }
      }),
    [],
  );

  // A new page starts with nothing selected.
  const { clear } = selection;
  useEffect(() => {
    clear();
  }, [pathname, clear]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const {
        closeTask: close,
        taskId: open,
        selection: sel,
        act: a,
      } = latest.current;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.defaultPrevented || dialogOpen()) return;
      if (e.key === "Escape") {
        if (isEditable(e.target)) {
          (e.target as HTMLElement).blur();
          return;
        }
        if (sel.ids.length) sel.clear();
        else if (open) close();
        return;
      }
      if (mod || e.altKey || isEditable(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "n") {
        e.preventDefault();
        setQuickOpen(true);
      } else if (key === "x") {
        const row = (
          document.activeElement as HTMLElement | null
        )?.closest<HTMLElement>("[data-task-row]");
        if (row?.dataset.taskId) {
          e.preventDefault();
          void a.toggleDone({
            id: row.dataset.taskId,
            status: (row.dataset.status ?? "todo") as never,
          });
        } else if (open) {
          const check = document.querySelector<HTMLButtonElement>(
            ".task-panel-title .task-check",
          );
          if (check) {
            e.preventDefault();
            check.click();
          }
        }
      } else if (e.key === "[") {
        e.preventDefault();
        toggleSidebar();
      } else if (key === "/") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <TitleBar />
      <div className="app-shell">
        <Sidebar
          onNewTask={() => setQuickOpen(true)}
          onSearch={() => setPaletteOpen(true)}
        />
        <div className="app-main">
          <Outlet />
        </div>
        <TaskPanelHost />
      </div>
      <BulkBar />
      <Modal
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        title="New task"
        className="quick-add-modal"
        subtitle={
          <>
            <code>@name</code> people · <code>#project</code> ·{" "}
            <code>/stage</code> · <code>tomorrow</code>, <code>fri</code>,{" "}
            <code>+3d</code>, <code>15.12</code> · <code>15:00</code> · paste
            links
          </>
        }
      >
        <QuickAdd
          autoFocus
          projectId={projectMatch?.params.id ?? null}
          onAdded={() => setQuickOpen(false)}
          onCancel={() => setQuickOpen(false)}
        />
      </Modal>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNewTask={() => setQuickOpen(true)}
      />
      <CelebrationHost />
      <AchievementHost />
    </>
  );
}
