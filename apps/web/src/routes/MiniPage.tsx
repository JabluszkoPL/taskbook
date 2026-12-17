import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import type { AgendaView, TaskView } from "@taskbook/contracts";
import { achievementById, isClosed, type ID } from "@taskbook/core";
import { api, errorMessage } from "../lib/api";
import { useAppData } from "../lib/appData";
import { moveRowFocus } from "../lib/rowFocus";
import { longDate, plural } from "../lib/format";
import { hostMini } from "../lib/hostBridge";
import { celebrate } from "../lib/celebrate";
import { connectLive, invalidate, onLiveEvent } from "../lib/live";
import {
  keepJustDone,
  MINI_GROUP_LABEL,
  miniItems,
  type MiniItem,
} from "../lib/mini";
import { doneMessage } from "../lib/taskActions";
import { useQuery } from "../lib/useQuery";
import { MiniFocus } from "../components/focus/MiniFocus";
import { ProjectMark } from "../components/project/ProjectMark";
import { QuickAdd } from "../components/tasks/QuickAdd";
import { DueBadge, TaskCheck } from "../components/tasks/bits";
import { Icon } from "../components/ui/Icon";
import { IconButton } from "../components/ui/IconButton";
import { useToast } from "../components/ui/Toast";

/** How long a row checked here stays, checked, so its sparkle can play. */
export const MINI_KEEP_MS = 1_500;

/**
 * Mini Today: the Mac app's menu-bar popover (also plain `/mini` in a
 * browser). The focus session when one is on, the date and the day's count, quick add (the full parser and
 * its preview), then the next tasks (lib/mini.ts): overdue, today, and
 * tomorrow while the list is short. A checkbox completes a task with the
 * check's sparkle only (no full-window celebration here); a row opens the
 * task in the main window. Live over SSE like the app. Esc closes the
 * popover; "..." is the menu-bar item's menu.
 */
export function MiniPage() {
  const app = useAppData();
  const toast = useToast();
  const navigate = useNavigate();
  const mini = hostMini();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { data, error } = useQuery<AgendaView>(
    `mini:${app.today}`,
    () => api.agenda(1),
    ["tasks", "projects"],
  );

  // The host's day, which the agenda carries; the app's own clock ticks once
  // a minute and slower while the popover is hidden.
  const today = data?.today ?? app.today;

  useEffect(() => connectLive(), []);

  // A badge a completion here unlocked: the popover has no banner for it
  // (the main window only announces its own), so a toast says it.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  useEffect(
    () =>
      onLiveEvent((event) => {
        if (event.type !== "change" || !event.achievements?.length) return;
        if (event.actor === "mcp" || !celebrate.completedHereRecently()) return;
        for (const u of event.achievements) {
          const def = achievementById(u.id);
          if (def)
            toastRef.current(`Badge unlocked: ${def.emoji} ${def.title}`);
        }
      }),
    [],
  );

  // The popover only hides and shows: each time it comes back, fresh data
  // and the caret in quick add.
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      invalidate(["tasks"]);
      inputRef.current?.focus();
    };
    const onFocus = () => {
      const active = document.activeElement;
      if (!active || active === document.body) inputRef.current?.focus();
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Esc closes the popover (quick add's own Esc clears its line first);
  // Down in quick add moves to the first task.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") void mini?.hide();
      else if (
        e.key === "ArrowDown" &&
        e.target === inputRef.current &&
        !inputRef.current?.value.includes("\n")
      ) {
        const first = document.querySelector<HTMLElement>("[data-task-row]");
        if (!first) return;
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mini]);

  /** The main window at this task (`?task=`); in a browser, this tab. */
  const openInApp = useCallback(
    (id: ID) => {
      if (mini) {
        api
          .showTask(id)
          .catch((err: unknown) => toast(errorMessage(err), { isError: true }));
      } else navigate(`/?task=${encodeURIComponent(id)}`);
    },
    [mini, navigate, toast],
  );

  // Rows checked here, done, until MINI_KEEP_MS has passed.
  const [kept, setKept] = useState<ReadonlyMap<ID, TaskView>>(new Map());
  const timers = useRef(new Map<ID, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((t) => clearTimeout(t));
  }, []);
  const setKeptTask = (id: ID, task: TaskView | null) =>
    setKept((m) => {
      const next = new Map(m);
      if (task) next.set(id, task);
      else next.delete(id);
      return next;
    });
  const letGoLater = (id: ID) => {
    clearTimeout(timers.current.get(id));
    timers.current.set(
      id,
      setTimeout(() => {
        timers.current.delete(id);
        setKeptTask(id, null);
      }, MINI_KEEP_MS),
    );
  };

  // Completions on their way, so a quick uncheck reopens only after the
  // completion has landed (else the reopen could arrive first).
  const completing = useRef(new Map<ID, Promise<unknown>>());

  const toggle = async (task: TaskView) => {
    if (isClosed(task.status)) {
      // Unchecked again while it lingers: reopen it.
      clearTimeout(timers.current.get(task.id));
      setKeptTask(task.id, { ...task, status: "todo" });
      try {
        const pending = completing.current.get(task.id);
        if (pending && !(await pending)) {
          // The completion failed: the task is open already.
          setKeptTask(task.id, null);
          return;
        }
        await api.reopenTask(task.id);
      } catch (err) {
        toast(errorMessage(err), { isError: true });
      }
      setKeptTask(task.id, null);
      return;
    }
    setKeptTask(task.id, { ...task, status: "done" });
    letGoLater(task.id);
    const request = api.completeTask(task.id);
    const landed = request.then(
      () => true,
      () => false,
    );
    completing.current.set(task.id, landed);
    void landed.finally(() => {
      if (completing.current.get(task.id) === landed)
        completing.current.delete(task.id);
    });
    try {
      const done = await request;
      const message = doneMessage(done, today);
      if (message) toast(message);
    } catch (err) {
      clearTimeout(timers.current.get(task.id));
      setKeptTask(task.id, null);
      toast(errorMessage(err), { isError: true });
    }
  };

  const previous = useRef<readonly MiniItem[]>([]);
  const items = useMemo(
    () => keepJustDone(data ? miniItems(data) : [], previous.current, kept),
    [data, kept],
  );
  previous.current = items;
  // Consecutive rows of one group under one heading.
  const groups: { group: MiniItem["group"]; items: MiniItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else groups.push({ group: item.group, items: [item] });
  }

  const overdue = data?.overdue.length ?? 0;
  const dueToday = data?.dueToday.length ?? 0;

  return (
    <div className="mini">
      <MiniFocus onOpen={openInApp} />
      <header className="mini-head">
        <div className="mini-heading">
          <h1 className="mini-title">Today</h1>
          <p className="mini-sub">
            <span>{longDate(today)}</span>
            {data && (
              <span className="mini-count">
                {plural(dueToday, "task")} today
                {overdue > 0 && (
                  <span className="mini-overdue"> · {overdue} overdue</span>
                )}
              </span>
            )}
          </p>
        </div>
        {mini && (
          <IconButton label="Menu" onClick={() => void mini.showMenu()}>
            <Icon name="more" size={16} />
          </IconButton>
        )}
      </header>
      <QuickAdd
        className="mini-add"
        placeholder="Add a task: Call Sam tomorrow 10:00"
        autoFocus
        inputRef={inputRef}
        onOpen={openInApp}
      />
      <div className="mini-body">
        {error && !data && (
          <p className="mini-empty" role="alert">
            {error}
          </p>
        )}
        {data && items.length === 0 && (
          <p className="mini-empty">
            Nothing due today.
            <span className="muted"> Enjoy it, or add something.</span>
          </p>
        )}
        {groups.map(({ group, items: rows }) => (
          <section
            key={group}
            className={`mini-section mini-section-${group}`}
            aria-label={MINI_GROUP_LABEL[group]}
          >
            <h2 className="mini-group">{MINI_GROUP_LABEL[group]}</h2>
            <ul className="mini-list">
              {rows.map((item) => {
                const p = app.project(item.task.projectId);
                return (
                  <MiniRow
                    key={item.task.id}
                    item={item}
                    project={p && !p.isInbox ? p : null}
                    onToggle={() => void toggle(item.task)}
                    onOpen={() => openInApp(item.task.id)}
                  />
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <footer className="mini-foot">
        <button
          type="button"
          className="mini-open"
          onClick={() => (mini ? void mini.openApp?.() : navigate("/"))}
        >
          Open Taskbook
          <Icon name="arrowRight" size={12} />
        </button>
      </footer>
    </div>
  );
}

function MiniRow({
  item,
  project,
  onToggle,
  onOpen,
}: {
  item: MiniItem;
  project: { id: string; name: string; color: string; emoji: string } | null;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { task, group } = item;
  const closed = isClosed(task.status);
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter") {
      e.preventDefault();
      onOpen();
    } else if (e.key === "x" || e.key === "X") {
      e.preventDefault();
      onToggle();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveRowFocus(e.key === "ArrowDown" ? 1 : -1);
    }
  };
  return (
    <li
      className={
        "mini-row" +
        (closed ? " closed" : "") +
        (task.starred ? " starred" : "")
      }
      tabIndex={0}
      data-task-row=""
      data-starred={task.starred ? "true" : undefined}
      aria-label={(task.starred ? "Starred: " : "") + task.title}
      title="Open in Taskbook (Enter)"
      onClick={onOpen}
      onKeyDown={onKeyDown}
    >
      <TaskCheck
        status={task.status}
        title={task.title}
        repeating={task.recurrence !== null}
        onToggle={onToggle}
      />
      {task.starred && <Icon name="star" size={12} className="mini-star" />}
      <span className="mini-row-title">{task.title}</span>
      <span className="mini-row-meta">
        {task.jiraDoneSuggested && !closed && (
          <span
            className="mini-chip mini-jira-done"
            title="Its Jira is all done: open it to complete"
          >
            <Icon name="check" size={11} />
            Jira done
          </span>
        )}
        {group === "overdue" ? (
          <DueBadge date={task.dueDate} time={task.dueTime} closed={closed} />
        ) : (
          task.dueTime && (
            <span className="mini-chip" title={`At ${task.dueTime}`}>
              <Icon name="clock" size={11} />
              {task.dueTime}
            </span>
          )
        )}
        {project && (
          <span className="mini-chip mini-project" title={project.name}>
            <ProjectMark project={project} size={11} className="mini-mark" />
            <span className="mini-project-name">{project.name}</span>
          </span>
        )}
      </span>
    </li>
  );
}
