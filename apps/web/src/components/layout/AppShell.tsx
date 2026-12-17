import { useEffect, useRef, useState } from "react";
import {
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { QUICK_ADD_LINK_MAX, quickAddLinkText } from "@taskbook/core";
import { api } from "../../lib/api";
import { dialogOpen, isEditable } from "../../lib/dom";
import {
  appPath,
  eventDetail,
  NAVIGATE_EVENT,
  QUICK_ADD_EVENT,
  SEARCH_EVENT,
} from "../../lib/hostBridge";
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
import { FocusFinish } from "../focus/FocusFinish";
import { CommandPalette } from "../palette/CommandPalette";
import { BulkBar } from "../tasks/BulkBar";
import { QuickAdd } from "../tasks/QuickAdd";
import { TaskPanelHost } from "../tasks/TaskPanel";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";

/**
 * What a dialog opens with: quick add's line or the palette's query, from a
 * `taskbook://` link (or `/?quickadd=1&text=`, `/?search=`). `seq` changes
 * with every request, so a second link while the dialog is open still lands.
 */
interface Prefill {
  text: string;
  seq: number;
}

/**
 * A link's text as one clean line. A refused (too long) one opens empty and
 * `refused` says so.
 */
function linkText(raw: string | null, refused: () => void): string {
  const r = quickAddLinkText(raw);
  if (r.ok) return r.text;
  refused();
  return "";
}

/**
 * The frame around every page: sidebar, the routed page, the task panel,
 * the bulk bar, the quick-add dialog, the command palette and the milestone
 * celebration. Also where the live connection, `open_task`, browser
 * notifications and the global keyboard shortcuts are wired.
 */
export function AppShell() {
  const [quickOpen, setQuickOpenState] = useState(false);
  const [paletteOpen, setPaletteOpenState] = useState(false);
  const [quickPrefill, setQuickPrefill] = useState<Prefill>({
    text: "",
    seq: 0,
  });
  const [palettePrefill, setPalettePrefill] = useState<Prefill>({
    text: "",
    seq: 0,
  });
  const navigate = useNavigate();
  // Opening by hand (N, the sidebar, Cmd+K) starts empty. A dialog that is
  // already open keeps what was typed unless a link brings text of its own.
  const setQuickOpen = (open: boolean, text = "") => {
    if (open && (text || !quickOpen))
      setQuickPrefill((p) => ({ text, seq: p.seq + 1 }));
    setQuickOpenState(open);
  };
  const setPaletteOpen = (open: boolean, query = "") => {
    if (open && (query || !paletteOpen))
      setPalettePrefill((p) => ({ text: query, seq: p.seq + 1 }));
    setPaletteOpenState(open);
  };
  const openers = useRef({
    setQuickOpen,
    setPaletteOpen,
    navigate,
    paletteOpen,
  });
  openers.current = { setQuickOpen, setPaletteOpen, navigate, paletteOpen };
  const { taskId, openTask, closeTask } = useTaskPanel();
  const selection = useSelection();
  const act = useTaskActions();
  const { pathname } = useLocation();
  const projectMatch = useMatch("/projects/:id/*");
  const [params, setParams] = useSearchParams();

  // Latest values for the long-lived listeners below.
  const toast = useToast();
  const latest = useRef({ openTask, closeTask, taskId, selection, act, toast });
  latest.current = { openTask, closeTask, taskId, selection, act, toast };

  useEffect(() => connectLive(), []);

  const refused = () =>
    latest.current.toast(
      `The link's text was over ${QUICK_ADD_LINK_MAX} characters.`,
      { isError: true },
    );
  const refusedRef = useRef(refused);
  refusedRef.current = refused;

  // The desktop app's "Quick add" and `taskbook://` links (hostBridge.ts).
  useEffect(() => {
    const onQuickAdd = (e: Event) => {
      e.preventDefault();
      openers.current.setQuickOpen(
        true,
        linkText(eventDetail(e, "text"), refusedRef.current),
      );
    };
    const onSearch = (e: Event) => {
      e.preventDefault();
      openers.current.setPaletteOpen(
        true,
        linkText(eventDetail(e, "query"), refusedRef.current),
      );
    };
    const onNavigate = (e: Event) => {
      const path = appPath(eventDetail(e, "path"));
      if (!path) return;
      e.preventDefault();
      openers.current.navigate(path);
    };
    window.addEventListener(QUICK_ADD_EVENT, onQuickAdd);
    window.addEventListener(SEARCH_EVENT, onSearch);
    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    return () => {
      window.removeEventListener(QUICK_ADD_EVENT, onQuickAdd);
      window.removeEventListener(SEARCH_EVENT, onSearch);
      window.removeEventListener(NAVIGATE_EVENT, onNavigate);
    };
  }, []);
  // The same as links: `/?quickadd=1(&text=...)` and `/?search=...`.
  useEffect(() => {
    const quick = params.get("quickadd") === "1";
    const search = params.get("search");
    if (!quick && search === null) return;
    if (quick)
      openers.current.setQuickOpen(
        true,
        linkText(params.get("text"), refusedRef.current),
      );
    else
      openers.current.setPaletteOpen(
        true,
        linkText(search, refusedRef.current),
      );
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        // `text` only with quickadd: All tasks has a `text` filter of its own.
        for (const key of quick ? ["quickadd", "text", "search"] : ["search"])
          next.delete(key);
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
        openers.current.setPaletteOpen(!openers.current.paletteOpen);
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
        openers.current.setQuickOpen(true);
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
        openers.current.setPaletteOpen(true);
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
          key={quickPrefill.seq}
          initialLine={quickPrefill.text}
          autoFocus
          projectId={projectMatch?.params.id ?? null}
          onAdded={() => setQuickOpen(false)}
          onCancel={() => setQuickOpen(false)}
        />
      </Modal>
      <CommandPalette
        open={paletteOpen}
        initialQuery={palettePrefill.text}
        seed={palettePrefill.seq}
        onClose={() => setPaletteOpen(false)}
        onNewTask={() => setQuickOpen(true)}
      />
      <FocusFinish />
      <CelebrationHost />
      <AchievementHost />
    </>
  );
}
