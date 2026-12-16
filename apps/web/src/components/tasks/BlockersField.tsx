import { useEffect, useId, useState, type KeyboardEvent } from "react";
import type { TaskDetail, TaskView } from "@taskbook/contracts";
import { isClosed, shortId, type ID, type TaskRef } from "@taskbook/core";
import { api } from "../../lib/api";
import { projectLabel, useAppData } from "../../lib/appData";
import { STATUS_LABEL } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { useTaskActions } from "../../lib/taskActions";
import { Icon } from "../ui/Icon";
import { STATUS_ICON, StatusBadge } from "./bits";

/** Search results the picker offers at most. */
const MAX_RESULTS = 8;
/** Asked of the search, so a few linked tasks filtered out leave enough. */
const SEARCH_LIMIT = 20;

/**
 * The task panel's "Blocked by" section: the tasks this one waits for (open
 * them, remove a link), a search to add one by title or short id, and the
 * tasks this one blocks (read-only). The host refuses a link that would
 * close a loop; its message shows as a toast.
 */
export function BlockersSection({ detail }: { detail: TaskDetail }) {
  const { task, blockedBy, blocking } = detail;
  const act = useTaskActions();
  const id = useId();
  const open = blockedBy.filter((b) => !isClosed(b.status)).length;

  return (
    <section className="panel-section" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className="panel-section-title">
        Blocked by
        {blockedBy.length > 0 && (
          <span className="muted"> {open ? `${open} open` : "none open"}</span>
        )}
      </h3>
      {blockedBy.length > 0 && (
        <TaskRefList
          label="Blocked by"
          refs={blockedBy}
          onRemove={(b) =>
            void act.run(
              api.removeBlocker(task.id, b.id),
              `No longer blocked by "${b.title}"`,
            )
          }
        />
      )}
      <BlockerPicker
        task={task}
        exclude={[task.id, ...blockedBy.map((b) => b.id)]}
        onPick={(t) =>
          void act.run(api.addBlocker(task.id, t.id), `Blocked by "${t.title}"`)
        }
      />
      {blocking.length > 0 && (
        <>
          <h4 className="blocker-subhead">Blocking</h4>
          <TaskRefList label="Blocking" refs={blocking} />
        </>
      )}
    </section>
  );
}

/** Linked tasks: status, title (opens it), and a remove button if allowed. */
function TaskRefList({
  label,
  refs,
  onRemove,
}: {
  label: string;
  refs: TaskRef[];
  onRemove?: (ref: TaskRef) => void;
}) {
  const { openTask } = useTaskPanel();
  return (
    <ul className="blocker-list" aria-label={label}>
      {refs.map((r) => (
        <li
          key={r.id}
          className={"blocker" + (isClosed(r.status) ? " closed" : "")}
        >
          <span className={`blocker-status status-${r.status}`}>
            <Icon name={STATUS_ICON[r.status]} size={13} />
            <span className="visually-hidden">{STATUS_LABEL[r.status]}:</span>
          </span>
          <button
            type="button"
            className="blocker-title"
            title="Open"
            onClick={() => openTask(r.id)}
          >
            {r.title}
          </button>
          <StatusBadge status={r.status} />
          {onRemove && (
            <button
              type="button"
              className="att-remove"
              aria-label={`Remove blocker "${r.title}"`}
              title="Remove"
              onClick={() => onRemove(r)}
            >
              <Icon name="x" size={11} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A search box for the task to add as a blocker: titles (and notes) or a
 * short id like `#3f9c2a71`, through the host's search. Arrows move, Enter
 * picks, Escape clears.
 */
function BlockerPicker({
  task,
  exclude,
  onPick,
}: {
  task: TaskView;
  exclude: ID[];
  onPick: (task: TaskView) => void;
}) {
  const app = useAppData();
  const listId = useId();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<{ q: string; tasks: TaskView[] } | null>(
    null,
  );
  const q = text.trim();

  useEffect(() => {
    if (!q) return;
    let live = true;
    const t = setTimeout(() => {
      api.search(q, SEARCH_LIMIT).then(
        (r) => live && setFound({ q, tasks: r.tasks }),
        () => live && setFound({ q, tasks: [] }),
      );
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);

  const skip = new Set(exclude);
  const items =
    found && found.q === q
      ? found.tasks.filter((t) => !skip.has(t.id)).slice(0, MAX_RESULTS)
      : [];
  const open = focused && q !== "" && items.length > 0;
  const none = focused && q !== "" && found?.q === q && items.length === 0;
  const current = Math.min(active, items.length - 1);

  const pick = (t: TaskView) => {
    onPick(t);
    setText("");
    setActive(0);
    setFound(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open) pick(items[current]!);
    } else if (e.key === "Escape" && text) {
      e.stopPropagation();
      setText("");
    }
  };

  return (
    <div className="mention-field blocker-input">
      <input
        type="text"
        role="combobox"
        aria-label={`Add a task "${task.title}" is blocked by`}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${current}` : undefined}
        placeholder="Add a blocker: search a title or #id"
        value={text}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Tasks"
          className="suggest-list blocker-suggest"
        >
          {items.map((t, i) => {
            const project = app.project(t.projectId);
            return (
              <li
                key={t.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                className={"suggest-option" + (i === current ? " active" : "")}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(t)}
              >
                <Icon name={STATUS_ICON[t.status]} size={13} />
                <span className="blocker-option-title">{t.title}</span>
                <span className="muted blocker-option-meta">
                  {project && !project.isInbox
                    ? `${projectLabel(project)} · `
                    : ""}
                  #{shortId(t.id)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {none && (
        <p className="blocker-none muted" role="status">
          No other task matches.
        </p>
      )}
    </div>
  );
}
