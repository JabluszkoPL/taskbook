import { useEffect, useRef, useState } from "react";
import {
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { isClosed, type IsoDate, type TaskStatus } from "@taskbook/core";
import { api } from "../../lib/api";
import { useAppData } from "../../lib/appData";
import { isEditable, isMac } from "../../lib/dom";
import { QUICK_ADD_EVENT } from "../../lib/hostBridge";
import { connectLive, onLiveEvent } from "../../lib/live";
import { showBrowserNotification } from "../../lib/notify";
import { useTaskPanel } from "../../lib/panel";
import { useSelection } from "../../lib/selection";
import { moveRowFocus, rowOf } from "../../lib/rowFocus";
import { useShortcuts, type ShortcutHandler } from "../../lib/shortcuts";
import { toggleSidebar } from "../../lib/sidebar";
import { starAllNext, useTaskActions } from "../../lib/taskActions";
import { useUndo } from "../../lib/undo";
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
import { ShortcutsDialog } from "./ShortcutsDialog";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";

/**
 * The frame around every page: sidebar, the routed page, the task panel,
 * the bulk bar, the quick-add dialog, the command palette and the milestone
 * celebration. Also where the live connection, `open_task`, browser
 * notifications and the global keyboard shortcuts are wired.
 */
export function AppShell() {
  const [quickOpen, setQuickOpen] = useState(false);
  // The dialog's text outlives it: opening a duplicate warning's task
  // closes the dialog, and the next quick add brings the text back.
  const [quickDraft, setQuickDraft] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const navigate = useNavigate();
  const { taskId, openTask, closeTask } = useTaskPanel();
  const selection = useSelection();
  const act = useTaskActions();
  const { pathname } = useLocation();
  const projectMatch = useMatch("/projects/:id/*");
  const [params, setParams] = useSearchParams();

  // Latest values for the long-lived listeners below.
  const toast = useToast();
  const undo = useUndo();
  const { today } = useAppData();
  const latest = useRef({
    openTask,
    closeTask,
    taskId,
    selection,
    act,
    toast,
    undo,
    today,
  });
  latest.current = {
    openTask,
    closeTask,
    taskId,
    selection,
    act,
    toast,
    undo,
    today,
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
            if (n.taskId) latest.current.openTask(n.taskId);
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

  // The keyboard shortcuts (lib/shortcuts.ts holds the table).
  useShortcuts(
    shortcutHandlers(latest, {
      navigate,
      setQuickOpen,
      setPaletteOpen,
      setShortcutsOpen,
    }),
  );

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
            <code>+3d</code>, <code>15.12</code> · <code>15:00</code> ·{" "}
            <code>!</code> star · paste links, or a list for many tasks
          </>
        }
      >
        <QuickAdd
          autoFocus
          projectId={projectMatch?.params.id ?? null}
          onAdded={() => setQuickOpen(false)}
          onCancel={() => setQuickOpen(false)}
          onOpenTask={() => setQuickOpen(false)}
          draft={quickDraft}
          onDraftChange={setQuickDraft}
        />
      </Modal>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNewTask={() => setQuickOpen(true)}
        onShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutsDialog
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
      <CelebrationHost />
      <AchievementHost />
    </>
  );
}

interface ShellLatest {
  current: {
    openTask: (id: string) => void;
    closeTask: () => void;
    taskId: string | null;
    selection: ReturnType<typeof useSelection>;
    act: ReturnType<typeof useTaskActions>;
    undo: ReturnType<typeof useUndo>;
    today: IsoDate;
  };
}

/**
 * What each shortcut does. Row keys act on the row that has focus (or holds
 * the focused control); X, T and S fall back to the task open in the panel.
 * Task changes go through the same actions as the row menus.
 */
function shortcutHandlers(
  latest: ShellLatest,
  ui: {
    navigate: (to: string) => void;
    setQuickOpen: (open: boolean) => void;
    setPaletteOpen: (open: boolean | ((o: boolean) => boolean)) => void;
    setShortcutsOpen: (open: boolean) => void;
  },
): Record<string, ShortcutHandler> {
  const focusedRow = () => rowOf(document.activeElement);
  /**
   * The open task T and S postpone: the focused row's, else the one open in
   * the panel. Closed tasks are not postponed (their rows and the panel
   * offer no postpone either).
   */
  const postponable = (): string | null => {
    const row = focusedRow();
    if (row?.dataset.taskId)
      return isClosed((row.dataset.status ?? "todo") as TaskStatus)
        ? null
        : row.dataset.taskId;
    const { taskId } = latest.current;
    return taskId && document.querySelector(".task-panel .postpone-row")
      ? taskId
      : null;
  };
  const go = (to: string) => () => ui.navigate(to);
  const move = (step: 1 | -1) => (e: KeyboardEvent) => {
    // Arrows move only from a row itself (other controls keep theirs).
    if (
      e.key.startsWith("Arrow") &&
      !(e.target as Element)?.matches?.("[data-task-row]")
    )
      return false;
    return moveRowFocus(step, latest.current.taskId);
  };
  return {
    newTask: () => ui.setQuickOpen(true),
    palette: () => ui.setPaletteOpen((o) => !o),
    search: () => ui.setPaletteOpen(true),
    sidebar: () => toggleSidebar(),
    cheatSheet: () => ui.setShortcutsOpen(true),
    escape: (e) => {
      const { selection, taskId, closeTask } = latest.current;
      if (isEditable(e.target)) (e.target as HTMLElement).blur();
      else if (selection.ids.length) selection.clear();
      else if (taskId) closeTask();
      else return false;
    },
    next: move(1),
    previous: move(-1),
    toggleDone: () => {
      const row = focusedRow();
      if (row?.dataset.taskId) {
        void latest.current.act.toggleDone({
          id: row.dataset.taskId,
          status: (row.dataset.status ?? "todo") as never,
        });
        return;
      }
      if (!latest.current.taskId) return false;
      const check = document.querySelector<HTMLButtonElement>(
        ".task-panel-title .task-check",
      );
      if (!check) return false;
      check.click();
    },
    dueToday: () => {
      const id = postponable();
      if (!id) return false;
      const { act, today } = latest.current;
      void act.postpone(id, { to: today });
    },
    snooze: () => {
      const id = postponable();
      if (!id) return false;
      void latest.current.act.postpone(id, { days: 1 });
    },
    postponeMenu: () => {
      const trigger =
        focusedRow()?.querySelector<HTMLButtonElement>(".postpone-trigger");
      if (!trigger) return false;
      trigger.click();
    },
    /**
     * The star: on the selected rows (all starred unless every one already
     * is), else the focused row, else the open task.
     */
    star: () => {
      const { selection, act, taskId } = latest.current;
      if (selection.ids.length) {
        const starredOf = (id: string) =>
          [...document.querySelectorAll<HTMLElement>("[data-task-id]")].find(
            (el) => el.dataset.taskId === id,
          )?.dataset.starred === "true";
        void act.setStars(
          selection.ids,
          starAllNext(selection.ids.map(starredOf)),
        );
        return;
      }
      const row = focusedRow();
      if (row?.dataset.taskId) {
        void act.toggleStar({
          id: row.dataset.taskId,
          starred: row.dataset.starred === "true",
        });
        return;
      }
      if (!taskId) return false;
      const star = document.querySelector<HTMLButtonElement>(
        ".task-panel-head .star-btn",
      );
      if (!star) return false;
      star.click();
    },
    /**
     * Cmd+Z (Ctrl+Z off a Mac): take back the last change made here. In a
     * text field it stays the field's own undo (a select has none).
     */
    undo: (e) => {
      const platformMod = isMac()
        ? e.metaKey && !e.ctrlKey
        : e.ctrlKey && !e.metaKey;
      if (!platformMod) return false;
      if (isEditable(e.target) && (e.target as Element).tagName !== "SELECT")
        return false;
      void latest.current.undo.undoLast();
    },
    goToday: go("/"),
    goUpcoming: go("/upcoming"),
    goAll: go("/tasks"),
    goProjects: go("/projects"),
    goHistory: go("/history"),
  };
}
