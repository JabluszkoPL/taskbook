import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { SearchResults } from "@taskbook/contracts";
import { fuzzyScore } from "@taskbook/core";
import { api } from "../../lib/api";
import { projectLabel, useAppData } from "../../lib/appData";
import { useFocus } from "../../lib/focus";
import { dueText } from "../../lib/format";
import { requestApplyChecklist } from "../../lib/checklists";
import { useTaskPanel } from "../../lib/panel";
import { toggleSidebar } from "../../lib/sidebar";
import { Icon, type IconName } from "../ui/Icon";
import "./palette.css";

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: IconName;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNewTask: () => void;
  /** Opens the keyboard shortcuts cheat sheet. */
  onShortcuts: () => void;
  /** The query to open with (a `taskbook://search` link); empty by default. */
  initialQuery?: string;
  /** Changes with every opening request, so the same query can land again. */
  seed?: number;
}

const VIEWS: { label: string; to: string; icon: IconName }[] = [
  { label: "Today", to: "/", icon: "sun" },
  { label: "Upcoming", to: "/upcoming", icon: "calendar" },
  { label: "Someday", to: "/someday", icon: "cloud" },
  { label: "All tasks", to: "/tasks", icon: "list" },
  { label: "Projects", to: "/projects", icon: "folder" },
  { label: "Timeline", to: "/timeline", icon: "timeline" },
  { label: "People", to: "/people", icon: "users" },
  { label: "Templates", to: "/templates", icon: "template" },
  { label: "Checklists", to: "/templates/checklists", icon: "list" },
  { label: "History", to: "/history", icon: "history" },
  { label: "Trash", to: "/trash", icon: "trash" },
  { label: "Achievements", to: "/achievements", icon: "trophy" },
  { label: "Settings", to: "/settings", icon: "settings" },
];

/**
 * Cmd+K: jump to a task, project, person or view, or run an action. Tasks
 * and people come from `GET /api/search`; views, actions and projects are
 * matched here as you type.
 */
export function CommandPalette({
  open,
  onClose,
  onNewTask,
  onShortcuts,
  initialQuery = "",
  seed = 0,
}: CommandPaletteProps) {
  const app = useAppData();
  const navigate = useNavigate();
  const { openTask, taskId: currentTaskId } = useTaskPanel();
  const focus = useFocus();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // Search results and the query they answer: results for an older query
  // are never shown or run (typing fast and pressing Enter would otherwise
  // open the previous query's top hit).
  const [found, setFound] = useState<{ q: string; r: SearchResults } | null>(
    null,
  );
  const [enterPending, setEnterPending] = useState(false);
  const results = found && found.q === query.trim() ? found.r : null;
  const searching = query.trim() !== "" && results === null;

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setActive(0);
    setFound(null);
    setEnterPending(false);
  }, [open, initialQuery, seed]);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    return () => prev?.focus?.();
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!open || !q) return;
    let live = true;
    const empty: SearchResults = { tasks: [], projects: [], people: [] };
    const t = setTimeout(() => {
      api.search(q, 8).then(
        (r) => live && setFound({ q, r }),
        () => live && setFound({ q, r: empty }),
      );
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim();
    const go = (to: string) => () => navigate(to);
    const actions: PaletteItem[] = [
      {
        id: "a-new",
        group: "Actions",
        label: "New task",
        hint: "N",
        icon: "plus",
        run: onNewTask,
      },
      {
        id: "a-project",
        group: "Actions",
        label: "New project",
        icon: "folder",
        run: go("/projects?new=1"),
      },
      {
        id: "a-import",
        group: "Actions",
        label: "Import from Google Doc",
        icon: "upload",
        run: go("/settings/import"),
      },
      {
        id: "a-backup",
        group: "Actions",
        label: "Backup and restore",
        icon: "download",
        run: go("/settings/backup"),
      },
      {
        id: "a-mcp",
        group: "Actions",
        label: "Connect an AI assistant (MCP)",
        icon: "sparkle",
        run: go("/settings/mcp"),
      },
      {
        id: "a-sidebar",
        group: "Actions",
        label: "Collapse or expand the sidebar",
        hint: "[",
        icon: "panelLeft",
        run: toggleSidebar,
      },
      {
        id: "a-shortcuts",
        group: "Actions",
        label: "Keyboard shortcuts",
        hint: "?",
        icon: "keyboard",
        run: onShortcuts,
      },
      {
        id: "a-theme",
        group: "Actions",
        label: "Switch appearance (system / light / dark)",
        icon: "moon",
        run: () => {
          const order = ["system", "light", "dark"] as const;
          const at = order.indexOf(app.settings.appearance);
          void api.patchSettings({
            appearance: order[(at + 1) % order.length],
          });
        },
      },
    ];
    // Focus: on the task open in the panel, and the running session.
    const active = focus.active;
    if (currentTaskId && active?.taskId !== currentTaskId)
      actions.push({
        id: "a-focus-start",
        group: "Actions",
        label: "Start focus on current task",
        hint: `${focus.defaultMinutes} min`,
        icon: "timer",
        run: () => void focus.start(currentTaskId),
      });
    if (active) {
      actions.push(
        active.running
          ? {
              id: "a-focus-pause",
              group: "Actions",
              label: "Pause focus",
              hint: active.title,
              icon: "pause",
              run: () => void focus.pause(),
            }
          : {
              id: "a-focus-resume",
              group: "Actions",
              label: "Resume focus",
              hint: active.title,
              icon: "play",
              run: () => void focus.resume(),
            },
        {
          id: "a-focus-stop",
          group: "Actions",
          label: "Stop focus",
          hint: active.title,
          icon: "stop",
          run: () => void focus.stop(),
        },
      );
    }
    if (currentTaskId)
      actions.unshift({
        id: "a-checklist",
        group: "Actions",
        label: "Apply checklist to task",
        icon: "list",
        run: () => requestApplyChecklist(currentTaskId),
      });
    const views: PaletteItem[] = VIEWS.map((v) => ({
      id: `v-${v.to}`,
      group: "Go to",
      label: v.label,
      icon: v.icon,
      run: go(v.to),
    }));
    const match = (label: string) =>
      !q ||
      fuzzyScore(q, label) > 0 ||
      label.toLowerCase().includes(q.toLowerCase());

    const out: PaletteItem[] = [];
    if (results) {
      for (const t of results.tasks) {
        const p = app.project(t.projectId);
        out.push({
          id: `t-${t.id}`,
          group: "Tasks",
          label: t.title,
          hint: [
            p && !p.isInbox ? p.name : "",
            dueText(t.dueDate, t.dueTime, app.today),
          ]
            .filter(Boolean)
            .join(" · "),
          icon: t.status === "done" ? "checkCircle" : "circle",
          run: () => openTask(t.id),
        });
      }
    }
    const projects = q
      ? app.projects.filter((p) => match(p.name))
      : app.projects.filter((p) => p.status !== "archived").slice(0, 5);
    for (const p of projects.slice(0, 6)) {
      out.push({
        id: `p-${p.id}`,
        group: "Projects",
        label: projectLabel(p),
        hint: p.status === "active" ? `${p.counts.open} open` : p.status,
        icon: "folder",
        run: go(`/projects/${p.id}`),
      });
    }
    const people = results?.people ?? [];
    for (const person of people) {
      out.push({
        id: `u-${person.id}`,
        group: "People",
        label: person.name,
        hint: `@${person.handle}`,
        icon: "user",
        run: go(`/people/${person.id}`),
      });
    }
    out.push(...views.filter((v) => match(v.label)));
    out.push(...actions.filter((a) => match(a.label)));
    return out;
  }, [
    query,
    results,
    app,
    navigate,
    openTask,
    onNewTask,
    onShortcuts,
    currentTaskId,
    focus,
  ]);

  useEffect(() => {
    setActive((i) => Math.min(i, Math.max(items.length - 1, 0)));
  }, [items.length]);

  useEffect(() => {
    document
      .getElementById(`${listId}-${active}`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [active, listId]);

  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  // Enter while the search for the current text is still on its way: run
  // the top item of the fresh results as soon as they arrive.
  useEffect(() => {
    if (!enterPending || searching) return;
    setEnterPending(false);
    run(items[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enterPending, searching]);

  if (!open) return null;

  let lastGroup = "";
  return (
    <div
      className="modal-backdrop palette-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
      >
        <div className="palette-input-row">
          <Icon name="search" size={17} />
          <input
            ref={inputRef}
            autoFocus
            type="text"
            role="combobox"
            aria-label="Search tasks, projects, people and commands"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              items.length ? `${listId}-${active}` : undefined
            }
            placeholder="Search tasks, projects, people, commands…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              setEnterPending(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!items.length) return;
                const step = e.key === "ArrowDown" ? 1 : -1;
                setActive((i) => (i + step + items.length) % items.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (searching) setEnterPending(true);
                else run(items[active]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label="Results"
          className="palette-list"
        >
          {items.length === 0 && (
            <li className="palette-empty">Nothing found</li>
          )}
          {items.map((item, i) => {
            const head = item.group !== lastGroup;
            lastGroup = item.group;
            return (
              <li key={item.id} role="presentation">
                {head && (
                  <div className="palette-group" aria-hidden="true">
                    {item.group}
                  </div>
                )}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={"palette-item" + (i === active ? " active" : "")}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => run(item)}
                >
                  <Icon name={item.icon} size={15} />
                  <span className="palette-label">{item.label}</span>
                  {item.hint && (
                    <span className="palette-hint">{item.hint}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="palette-foot muted">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>Enter</kbd> open
          </span>
          <span>
            <kbd>N</kbd> new task · <kbd>X</kbd> done · <kbd>Esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
