import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type {
  PersonDetail,
  PersonView,
  TalkingPointList,
  TalkingPointView,
  TaskView,
} from "@taskbook/contracts";
import {
  TALKING_POINT_LIMITS,
  cleanTalkingPointText,
  isClosed,
  oneOnOneContext,
  oneOnOneMarkdown,
  warsawToday,
  type ID,
  type OneOnOneContext,
} from "@taskbook/core";
import { api } from "../../lib/api";
import { useAppData } from "../../lib/appData";
import { useCopyText } from "../../lib/clipboard";
import { dueLabel, dueTone, plural, shortDate } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { useTaskActions } from "../../lib/taskActions";
import { useQuery } from "../../lib/useQuery";
import { Button } from "../ui/Button";
import { DraftInput } from "../ui/DraftField";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { Panel } from "../ui/Panel";
import { useToast } from "../ui/Toast";
import "./people.css";

/** Move one item of a list from `from` to `to`. */
function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/**
 * "Next 1:1" on a person's page: open talking points (add with Enter, check
 * off, edit, reorder by drag or Alt+Up / Alt+Down, delete), the tasks worth
 * raising, "Copy agenda" as Markdown, and what was discussed lately.
 */
export function OneOnOne({
  person,
  detail,
}: {
  person: PersonView;
  detail: PersonDetail;
}) {
  const app = useAppData();
  const act = useTaskActions();
  const toast = useToast();
  const copyText = useCopyText();
  const { data, error } = useQuery<TalkingPointList>(
    `talking-points:${person.id}`,
    () => api.talkingPoints(person.id),
    ["talkingPoints", "tasks"],
  );
  const context = oneOnOneContext(
    detail.openTasks,
    detail.waitingOn,
    app.today,
  );
  // A reorder shows at once; the host's answer replaces it.
  const [order, setOrder] = useState<ID[] | null>(null);
  useEffect(() => setOrder(null), [data]);
  const open = (() => {
    const list = data?.open ?? [];
    if (!order || order.length !== list.length) return list;
    const byId = new Map(list.map((p) => [p.id, p]));
    const sorted = order.map((id) => byId.get(id));
    return sorted.every(Boolean) ? (sorted as TalkingPointView[]) : list;
  })();

  const copy = () =>
    void copyText(
      oneOnOneMarkdown({
        personName: person.name,
        today: app.today,
        points: open,
        context,
      }),
      "Agenda copied",
    );

  return (
    <Panel
      className="one-on-one"
      title="Next 1:1"
      subtitle={
        open.length
          ? `${plural(open.length, "talking point")} to raise`
          : "Things to talk about with them"
      }
      actions={
        <Button icon="copy" small onClick={copy} disabled={!data}>
          Copy agenda
        </Button>
      }
    >
      {!data ? (
        <p className="muted">{error ?? "Loading…"}</p>
      ) : (
        <>
          <PointList
            person={person}
            points={open}
            onReorder={async (ids) => {
              setOrder(ids);
              const res = await act.run(
                api.reorderTalkingPoints(person.id, ids),
              );
              if (!res) setOrder(null);
            }}
          />
          <AddPoint
            person={person}
            onReject={(m) => toast(m, { isError: true })}
          />
          <WorthRaising
            personName={person.name}
            context={context}
            today={app.today}
          />
          <Discussed points={data.discussed} />
        </>
      )}
    </Panel>
  );
}

function PointList({
  person,
  points,
  onReorder,
}: {
  person: PersonView;
  points: TalkingPointView[];
  onReorder: (ids: ID[]) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<ID | null>(null);
  const [over, setOver] = useState<{ id: ID | null; after: boolean }>();
  if (!points.length) return null;

  const move = (index: number, to: number, refocus = false) => {
    if (to < 0 || to >= points.length || to === index) return;
    const id = points[index]!.id;
    onReorder(moved(points, index, to).map((p) => p.id));
    if (refocus)
      requestAnimationFrame(() =>
        listRef.current
          ?.querySelector<HTMLInputElement>(`[data-point="${id}"]`)
          ?.focus(),
      );
  };
  const endDrag = () => {
    setDragging(null);
    setOver(undefined);
  };
  const onTextKey = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    move(index, index + (e.key === "ArrowUp" ? -1 : 1), true);
  };

  return (
    <ol
      ref={listRef}
      className={"point-list" + (over && over.id === null ? " drop-end" : "")}
      aria-label={`Talking points with ${person.name}`}
      onDragOver={(e) => {
        if (dragging === null) return;
        e.preventDefault();
        if (over?.id !== null) setOver({ id: null, after: true });
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (dragging === null) return;
        const from = points.findIndex((p) => p.id === dragging);
        const target =
          over === undefined || over.id === null
            ? points.length
            : points.findIndex((p) => p.id === over.id) + (over.after ? 1 : 0);
        endDrag();
        if (from < 0) return;
        move(from, target > from ? target - 1 : target);
      }}
    >
      {points.map((p, i) => (
        <li
          key={p.id}
          className={
            "point-row" +
            (dragging === p.id ? " dragging" : "") +
            (over?.id === p.id && dragging !== p.id
              ? over.after
                ? " drop-after"
                : " drop-before"
              : "")
          }
          draggable
          onDragStart={(e) => {
            setDragging(p.id);
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", p.text);
          }}
          onDragEnd={endDrag}
          onDragOver={(e) => {
            if (dragging === null) return;
            e.preventDefault();
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            const after = e.clientY >= r.top + r.height / 2;
            if (over?.id !== p.id || over.after !== after)
              setOver({ id: p.id, after });
          }}
        >
          <PointRow
            point={p}
            index={i}
            last={i === points.length - 1}
            onMove={(to) => move(i, to)}
            onTextKey={(e) => onTextKey(e, i)}
          />
        </li>
      ))}
    </ol>
  );
}

function PointRow({
  point,
  index,
  last,
  onMove,
  onTextKey,
}: {
  point: TalkingPointView;
  index: number;
  last: boolean;
  onMove: (to: number) => void;
  onTextKey: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const act = useTaskActions();
  const toast = useToast();
  const n = index + 1;
  return (
    <div className="point-main">
      <span className="drag-handle" aria-hidden="true">
        <Icon name="grip" size={14} />
      </span>
      <input
        type="checkbox"
        className="point-check"
        aria-label={`Discussed: ${point.text}`}
        checked={false}
        onChange={() =>
          void act.run(api.updateTalkingPoint(point.id, { done: true }))
        }
      />
      <div className="point-body">
        <DraftInput
          type="text"
          data-point={point.id}
          className="point-text"
          aria-label={`Talking point ${n}`}
          maxLength={TALKING_POINT_LIMITS.text}
          value={point.text}
          validate={(v) => (v.trim() ? null : "A talking point needs text.")}
          onReject={(m) => toast(m, { isError: true })}
          onCommit={(v) =>
            v.trim() === point.text
              ? true
              : act.run(api.updateTalkingPoint(point.id, { text: v }))
          }
          onKeyDown={onTextKey}
        />
        {point.task && <LinkedTask task={point.task} text={point.text} />}
      </div>
      <IconButton
        label={`Move talking point ${n} up`}
        disabled={index === 0}
        onClick={() => onMove(index - 1)}
      >
        <Icon name="arrowUp" size={14} />
      </IconButton>
      <IconButton
        label={`Move talking point ${n} down`}
        disabled={last}
        onClick={() => onMove(index + 1)}
      >
        <Icon name="arrowDown" size={14} />
      </IconButton>
      <IconButton
        label={`Delete talking point ${n}`}
        danger
        onClick={() =>
          void act.run(
            api.deleteTalkingPoint(point.id),
            "Talking point deleted",
          )
        }
      >
        <Icon name="trash" size={14} />
      </IconButton>
    </div>
  );
}

/**
 * The task a point links to: opens the task panel. Named by its title, or
 * "Linked task" when the point's text already is the title.
 */
function LinkedTask({
  task,
  text,
}: {
  task: NonNullable<TalkingPointView["task"]>;
  text: string;
}) {
  const { openTask } = useTaskPanel();
  const same = cleanTalkingPointText(task.title) === text;
  return (
    <button
      type="button"
      className={"point-task" + (isClosed(task.status) ? " closed" : "")}
      onClick={() => openTask(task.id)}
      title={same ? "Open the task" : `Open "${task.title}"`}
      aria-label={`Open task: ${task.title}`}
    >
      <Icon name="link" size={12} />
      <span>{same ? "Linked task" : task.title}</span>
    </button>
  );
}

function AddPoint({
  person,
  onReject,
}: {
  person: PersonView;
  onReject: (message: string) => void;
}) {
  const act = useTaskActions();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="point-add"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const value = text.trim();
        if (!value) {
          onReject("Type something to talk about first.");
          return;
        }
        setBusy(true);
        try {
          const res = await act.run(
            api.addTalkingPoint(person.id, { text: value }),
          );
          if (res) setText("");
        } finally {
          setBusy(false);
          // Keep typing here: focus must never fall to <body>, where the
          // next "n" would open the quick-add dialog.
          if (inputRef.current?.isConnected) inputRef.current.focus();
        }
      }}
    >
      <Icon name="plus" size={14} />
      <input
        type="text"
        aria-label={`New talking point with ${person.name}`}
        placeholder="Add a talking point and press Enter"
        maxLength={TALKING_POINT_LIMITS.text}
        ref={inputRef}
        value={text}
        readOnly={busy}
        aria-busy={busy || undefined}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && text) {
            e.preventDefault();
            e.stopPropagation();
            setText("");
          }
        }}
      />
    </form>
  );
}

/** The tasks worth raising, each opening its panel. */
function WorthRaising({
  personName,
  context,
  today,
}: {
  personName: string;
  context: OneOnOneContext<TaskView>;
  today: string;
}) {
  const groups: { title: string; tasks: TaskView[]; blocked?: boolean }[] = [
    { title: `Waiting on ${personName}`, tasks: context.waitingOn },
    { title: "Blocked", tasks: context.blocked, blocked: true },
    { title: "Due soon or overdue", tasks: context.dueSoon },
  ].filter((g) => g.tasks.length);
  if (!groups.length)
    return (
      <p className="muted point-context-empty">
        Nothing waits on them, and none of their tasks is blocked or due this
        week.
      </p>
    );
  return (
    <div className="point-context" role="group" aria-label="Worth raising">
      {groups.map((g) => (
        <section key={g.title} className="point-context-group">
          <h3>{g.title}</h3>
          <ul>
            {g.tasks.map((t) => (
              <ContextTask
                key={t.id}
                task={t}
                today={today}
                blocked={g.blocked}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ContextTask({
  task,
  today,
  blocked,
}: {
  task: TaskView;
  today: string;
  blocked?: boolean;
}) {
  const { openTask } = useTaskPanel();
  return (
    <li>
      <button
        type="button"
        className="point-context-task"
        onClick={() => openTask(task.id)}
      >
        <span className="point-context-title">{task.title}</span>
        {task.dueDate && (
          <span className={`point-due due-${dueTone(task.dueDate, today)}`}>
            {dueLabel(task.dueDate, today)}
          </span>
        )}
      </button>
      {blocked && task.openBlockers.length > 0 && (
        <span className="muted point-blockers">
          Blocked by {task.openBlockers.map((b) => b.title).join(", ")}
        </span>
      )}
    </li>
  );
}

/** Points checked off in the last 30 days, collapsed; uncheck to reopen. */
function Discussed({ points }: { points: TalkingPointView[] }) {
  const act = useTaskActions();
  const { today } = useAppData();
  if (!points.length) return null;
  return (
    <details className="point-discussed">
      <summary>
        Discussed ({points.length}) <span className="muted">last 30 days</span>
      </summary>
      <ul aria-label="Discussed">
        {points.map((p) => (
          <li key={p.id} className="point-main discussed">
            <input
              type="checkbox"
              className="point-check"
              aria-label={`Back on the list: ${p.text}`}
              checked
              onChange={() =>
                void act.run(api.updateTalkingPoint(p.id, { done: false }))
              }
            />
            <div className="point-body">
              <span className="point-done-text">{p.text}</span>
              {p.task && <LinkedTask task={p.task} text={p.text} />}
            </div>
            {p.doneAt && (
              <span className="muted point-when">
                {shortDate(warsawToday(new Date(p.doneAt)), today)}
              </span>
            )}
            <IconButton
              label={`Delete discussed point: ${p.text}`}
              danger
              onClick={() =>
                void act.run(
                  api.deleteTalkingPoint(p.id),
                  "Talking point deleted",
                )
              }
            >
              <Icon name="trash" size={14} />
            </IconButton>
          </li>
        ))}
      </ul>
    </details>
  );
}
