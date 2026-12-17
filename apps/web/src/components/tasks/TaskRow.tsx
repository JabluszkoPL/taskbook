import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { TaskView } from "@taskbook/contracts";
import {
  canNudge,
  isClosed,
  type DoneHighlight,
  type TaskStatus,
} from "@taskbook/core";
import { api } from "../../lib/api";
import { useCopyText } from "../../lib/clipboard";
import { projectLabel, useAppData } from "../../lib/appData";
import { focusSiblingRow } from "../../lib/dom";
import { secondsLeft, useLingeringEntry } from "../../lib/lingering";
import { STATUS_LABEL } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { useSelection } from "../../lib/selection";
import { useTaskActions } from "../../lib/taskActions";
import { Icon } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import {
  AttachmentChip,
  BlockedChip,
  DraftChip,
  DueBadge,
  PeopleAvatars,
  RepeatChip,
  SomedayBadge,
  StatusBadge,
  STATUS_ICON,
  TaskCheck,
  WaitingChip,
} from "./bits";
import { DatePickModal } from "./DatePickModal";
import { PostponeMenu, ScheduleMenu } from "./PostponeMenu";

export interface TaskRowProps {
  task: TaskView;
  /** Show the project chip (lists that mix projects). */
  showProject?: boolean;
  /** Show the stage name. */
  showStage?: boolean;
  /** Extra buttons on the right. */
  actions?: ReactNode;
  /** Extra menu items, e.g. Move up / Move to stage. */
  menuItems?: MenuItem[];
  /** Drag-and-drop wiring from the list (draggable, onDragStart, ...). */
  dragProps?: HTMLAttributes<HTMLLIElement> & { draggable?: boolean };
  /** Where a dragged row would land, to draw the drop line. */
  dropIndicator?: "before" | "after" | null;
}

const STATUS_CHOICES: TaskStatus[] = [
  "todo",
  "doing",
  "waiting",
  "done",
  "cancelled",
];

/**
 * One task in a list: done checkbox, title (double-click to rename), due,
 * people, attachments and counts, plus postpone and more menus. Click opens
 * the side panel; Cmd/Ctrl/Shift-click selects for bulk actions; Enter opens,
 * X toggles done, arrows move between rows.
 */
export function TaskRow({
  task,
  showProject = false,
  showStage = false,
  actions,
  menuItems = [],
  dragProps,
  dropIndicator = null,
}: TaskRowProps) {
  const app = useAppData();
  const { openTask, taskId: openId } = useTaskPanel();
  const selection = useSelection();
  const act = useTaskActions();
  const copyText = useCopyText();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(task.title);
  const [scheduling, setScheduling] = useState(false);
  const closed = isClosed(task.status);
  // Parked in Someday: not due, so no due date or postpone, but Schedule.
  const parked = !closed && task.someday;
  const project = app.project(task.projectId);
  const stage = app.stage(task.stageId);
  const selected = selection.has(task.id);
  const linger = useLingeringEntry(task.id);
  const phase = linger?.phase;
  const rowRef = useRef<HTMLLIElement>(null);
  // Collapsing animates from the row's measured height down to nothing.
  const [collapseFrom, setCollapseFrom] = useState<number | null>(null);
  useLayoutEffect(() => {
    setCollapseFrom(
      phase === "leaving" ? (rowRef.current?.offsetHeight ?? 0) : null,
    );
  }, [phase]);
  const leaving = phase === "leaving" && collapseFrom !== null;
  // A waiting task whose follow-up date has come: time to nudge.
  const nudge = !closed && canNudge(task, app.today);

  const commitRename = () => {
    setRenaming(false);
    const title = draft.trim();
    if (title && title !== task.title)
      void act.run(api.updateTask(task.id, { title }));
    else setDraft(task.title);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter") {
      e.preventDefault();
      openTask(task.id);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      focusSiblingRow(e.currentTarget, e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === " ") {
      e.preventDefault();
      selection.toggle(task.id);
    } else if (e.key === "F2") {
      e.preventDefault();
      setDraft(task.title);
      setRenaming(true);
    }
  };

  const items: MenuItem[] = [
    { label: "Open", icon: "external", onSelect: () => openTask(task.id) },
    {
      label: "Rename",
      icon: "edit",
      onSelect: () => {
        setDraft(task.title);
        setRenaming(true);
      },
    },
    ...(task.draft.trim()
      ? [
          {
            label: "Copy draft",
            icon: "copy" as const,
            onSelect: () => void copyText(task.draft, "Draft copied"),
          },
        ]
      : []),
    ...(nudge
      ? [
          {
            label: task.draft.trim() ? "Nudge (copies the draft)" : "Nudge",
            icon: "bell" as const,
            onSelect: () => void act.nudge(task),
          },
        ]
      : []),
    ...(parked
      ? [
          {
            label: "Schedule…",
            icon: "calendar" as const,
            onSelect: () => setScheduling(true),
          },
        ]
      : !closed
        ? [
            {
              label: "Move to Someday",
              icon: "cloud" as const,
              onSelect: () => void act.moveToSomeday(task.id),
            },
          ]
        : []),
    ...STATUS_CHOICES.filter((s) => s !== task.status).map((s, i) => ({
      label: `Set ${STATUS_LABEL[s].toLowerCase()}`,
      icon: STATUS_ICON[s],
      separator: i === 0,
      onSelect: () => void act.setStatus(task.id, s),
    })),
    ...menuItems.map((m, i) => (i === 0 ? { ...m, separator: true } : m)),
    {
      label: "Delete",
      icon: "trash",
      danger: true,
      separator: true,
      onSelect: () => void act.remove(task),
    },
  ];

  return (
    <li
      ref={rowRef}
      className={
        "task-row" +
        (closed ? " closed" : "") +
        (app.settings.taskRows === "twoLine" ? " two-line" : "") +
        (task.recurrence ? " repeating" : "") +
        (parked ? " someday" : "") +
        (phase && phase !== "reopened" ? " lingering" : "") +
        (phase === "counting" ? " counting" : "") +
        (leaving ? " leaving" : "") +
        (selected ? " selected" : "") +
        (openId === task.id ? " open" : "") +
        (dropIndicator ? ` drop-${dropIndicator}` : "")
      }
      tabIndex={0}
      data-task-row=""
      data-task-id={task.id}
      data-status={task.status}
      aria-label={selected ? `${task.title} (selected)` : task.title}
      onClick={(e) => {
        if (renaming) return;
        if (
          selection.click(task.id, {
            shift: e.shiftKey,
            meta: e.metaKey || e.ctrlKey,
          })
        )
          return;
        openTask(task.id);
      }}
      onKeyDown={onKeyDown}
      style={
        leaving
          ? ({
              "--row-h": `${collapseFrom}px`,
              "--leave-ms": `${linger?.leaveMs ?? 2000}ms`,
            } as CSSProperties)
          : undefined
      }
      {...dragProps}
    >
      {phase === "counting" && linger?.endsAt != null && (
        <LingerBar
          key={linger.endsAt}
          endsAt={linger.endsAt}
          durationMs={linger.durationMs}
          highlight={app.settings.doneTasks.highlight}
        />
      )}
      {dragProps?.draggable && (
        <span className="drag-handle" aria-hidden="true" title="Drag to move">
          <Icon name="grip" size={14} />
        </span>
      )}
      <TaskCheck
        status={task.status}
        title={task.title}
        repeating={task.recurrence !== null}
        onToggle={() => void act.toggleDone(task)}
      />
      <div className="task-main">
        {renaming ? (
          <input
            className="task-rename"
            aria-label="Task title"
            value={draft}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") {
                setDraft(task.title);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <span
            className="task-title"
            onDoubleClick={(e) => {
              e.stopPropagation();
              setDraft(task.title);
              setRenaming(true);
            }}
          >
            {task.title}
          </span>
        )}
        <span className="task-meta">
          {!task.waitingOn && <StatusBadge status={task.status} />}
          <WaitingChip task={task} />
          <BlockedChip task={task} />
          {showProject && project && !project.isInbox && (
            <span
              className="task-project"
              style={
                project.color
                  ? { ["--dot" as string]: project.color }
                  : undefined
              }
            >
              <span className="dot" aria-hidden="true" />
              {projectLabel(project)}
            </span>
          )}
          {showStage && stage && (
            <span className="task-stage">{stage.name}</span>
          )}
          <RepeatChip task={task} />
          <DraftChip task={task} />
          {task.subtaskCount > 0 && (
            <span className="task-count" title="Subtasks done">
              <Icon name="checkCircle" size={12} />
              {task.subtaskDoneCount}/{task.subtaskCount}
            </span>
          )}
          {task.commentCount > 0 && (
            <span className="task-count" title="Comments">
              <Icon name="message" size={12} />
              {task.commentCount}
            </span>
          )}
          {task.attachments.slice(0, 3).map((a) => (
            <AttachmentChip key={a.id} attachment={a} />
          ))}
          {task.attachments.length > 3 && (
            <span className="task-count">+{task.attachments.length - 3}</span>
          )}
        </span>
      </div>
      <div className="task-side">
        {phase === "counting" && linger?.endsAt != null && (
          <LingerCountdown endsAt={linger.endsAt} />
        )}
        {parked ? (
          <SomedayBadge date={task.dueDate} />
        ) : (
          <DueBadge date={task.dueDate} time={task.dueTime} closed={closed} />
        )}
        <PeopleAvatars ids={task.personIds} />
      </div>
      <div className="task-actions" onClick={(e) => e.stopPropagation()}>
        {actions}
        {nudge && (
          <button
            type="button"
            className="nudge-btn"
            aria-label={`Nudge about "${task.title}"`}
            title={
              task.draft.trim()
                ? "Copy the draft to send, note the nudge and follow up in 2 working days"
                : "Note the nudge and follow up in 2 working days"
            }
            onClick={() => void act.nudge(task)}
          >
            <Icon name="bell" size={12} />
            Nudge
          </button>
        )}
        {parked ? (
          <ScheduleMenu task={task} />
        ) : (
          !closed && <PostponeMenu task={task} />
        )}
        <Menu label={`More actions for "${task.title}"`} items={items} />
        <DatePickModal
          open={scheduling}
          title="Schedule for"
          initial={app.today}
          confirmLabel="Schedule"
          onClose={() => setScheduling(false)}
          onPick={(date) => void act.schedule(task.id, date)}
        />
      </div>
    </li>
  );
}

/**
 * The highlight behind a row counting down: it shrinks from the right over
 * the countdown. A row shown again mid-countdown starts it part-way through.
 */
function LingerBar({
  endsAt,
  durationMs,
  highlight,
}: {
  endsAt: number;
  durationMs: number;
  highlight: DoneHighlight;
}) {
  const [style] = useState<CSSProperties>(() => ({
    animationDuration: `${durationMs}ms`,
    animationDelay: `${Math.min(0, endsAt - Date.now() - durationMs)}ms`,
  }));
  return (
    <span
      className={`task-linger-bar ${highlight}`}
      aria-hidden="true"
      style={style}
    />
  );
}

/** The seconds left before a done row leaves its list. */
function LingerCountdown({ endsAt }: { endsAt: number }) {
  const [left, setLeft] = useState(() => secondsLeft(endsAt));
  useEffect(() => {
    const tick = () => setLeft(secondsLeft(endsAt));
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [endsAt]);
  return (
    <span
      className="task-countdown"
      role="timer"
      title={`Done. Hides in ${left} s; reopen it to keep it`}
      aria-label={`Hides in ${left} seconds`}
    >
      {left}s
    </span>
  );
}
