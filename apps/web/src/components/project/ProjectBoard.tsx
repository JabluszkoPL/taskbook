import { useRef, useState } from "react";
import type { ProjectView, TaskView } from "@taskbook/contracts";
import { isClosed, type ID, type TaskStatus } from "@taskbook/core";
import {
  acceptTaskDrop,
  droppedTask,
  endTaskDrag,
  insertIndex,
  startTaskDrag,
  upperHalf,
} from "../../lib/dnd";
import { STATUS_LABEL } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { useRovingRow } from "../../lib/rowFocus";
import { useSelection } from "../../lib/selection";
import { useTaskActions } from "../../lib/taskActions";
import {
  AttachmentChip,
  BlockedChip,
  DraftChip,
  JiraDoneSuggestion,
  StarButton,
  DueBadge,
  PeopleAvatars,
  RepeatChip,
  SomedayBadge,
  TaskCheck,
  WaitingChip,
} from "../tasks/bits";
import { QuickAdd } from "../tasks/QuickAdd";
import { Button } from "../ui/Button";
import { Menu, type MenuItem } from "../ui/Menu";
import { Segmented } from "../ui/Segmented";
import {
  ReadinessBar,
  ReadinessWarnings,
  readinessByStage,
} from "./StageReadiness";

type Mode = "stage" | "status";

interface Column {
  key: string;
  title: string;
  tasks: TaskView[];
  /** Stage mode: the stage (null = no stage). */
  stageId?: ID | null;
  /** Status mode: the status a drop sets. */
  status?: TaskStatus;
}

const STATUS_COLUMNS: TaskStatus[] = ["todo", "doing", "waiting", "done"];

/**
 * Columns of cards: one per stage, or one per status. Drag a card to another
 * column (or between cards) to move it; each card's menu does the same from
 * the keyboard.
 */
export function ProjectBoard({
  project,
  tasks,
}: {
  project: ProjectView;
  tasks: TaskView[];
}) {
  const act = useTaskActions();
  const [mode, setMode] = useState<Mode>(
    project.stages.length ? "stage" : "status",
  );
  const [showDone, setShowDone] = useState(false);
  const [over, setOver] = useState<{ col: string; before: ID | null } | null>(
    null,
  );

  const readiness = readinessByStage(project);
  const columns: Column[] =
    mode === "stage"
      ? [
          ...(tasks.some((t) => !t.stageId) || !project.stages.length
            ? [
                {
                  key: "none",
                  title: project.stages.length ? "No stage" : "Tasks",
                  stageId: null,
                },
              ]
            : []),
          ...project.stages.map((s) => ({
            key: s.id,
            title: s.name,
            stageId: s.id,
          })),
        ].map((c) => ({
          ...c,
          tasks: tasks.filter(
            (t) => t.stageId === c.stageId && (showDone || !isClosed(t.status)),
          ),
        }))
      : STATUS_COLUMNS.map((s) => ({
          key: s,
          title: STATUS_LABEL[s],
          status: s,
          tasks: tasks.filter((t) =>
            s === "done" ? isClosed(t.status) : t.status === s,
          ),
        }));

  const drop = (taskId: ID, col: Column, before: ID | null) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (col.status) {
      if (task.status !== col.status) void act.setStatus(taskId, col.status);
      return;
    }
    const siblings = tasks
      .filter((t) => t.stageId === col.stageId)
      .map((t) => t.id);
    void act.move(taskId, {
      stageId: col.stageId ?? null,
      index: insertIndex(siblings, taskId, before),
    });
  };

  const cardMenu = (task: TaskView, col: Column): MenuItem[] =>
    columns
      .filter((c) => c.key !== col.key)
      .map((c) => ({
        label: `Move to ${c.title}`,
        icon: mode === "stage" ? "layers" : "arrowRight",
        onSelect: () => drop(task.id, c, null),
      }));

  return (
    <div className="board-wrap">
      <div className="toolbar">
        <Segmented<Mode>
          label="Board columns"
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: "stage", label: "Stages" },
            { value: "status", label: "Status" },
          ]}
        />
        {mode === "stage" && (
          <Button
            small
            variant="ghost"
            aria-pressed={showDone}
            onClick={() => setShowDone((s) => !s)}
          >
            {showDone ? "Hide done" : "Show done"}
          </Button>
        )}
      </div>
      <div className="board" role="list" aria-label="Board">
        {columns.map((col) => (
          <section
            key={col.key}
            role="listitem"
            className={
              "board-col" +
              (over?.col === col.key ? " drop-target" : "") +
              (mode === "stage" && over?.col === col.key && over.before === null
                ? " drop-end"
                : "")
            }
            aria-label={`${col.title}, ${col.tasks.length} tasks`}
            onDragOver={(e) => {
              // Over the column but not over a card (cards stop the event):
              // empty space below the cards appends at the end.
              if (
                acceptTaskDrop(e) &&
                (over?.col !== col.key || over.before !== null)
              )
                setOver({ col: col.key, before: null });
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node))
                setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const id = droppedTask(e);
              const before = over?.col === col.key ? over.before : null;
              setOver(null);
              if (id) drop(id, col, before);
            }}
          >
            <header className="board-col-head">
              <h2>{col.title}</h2>
              <span className="stage-count">{col.tasks.length}</span>
              {mode === "stage" && col.stageId && (
                <ReadinessBar
                  readiness={readiness.get(col.stageId)}
                  name={col.title}
                />
              )}
            </header>
            {mode === "stage" && col.stageId && (
              <ReadinessWarnings
                readiness={readiness.get(col.stageId)}
                name={col.title}
              />
            )}
            <ul className="board-cards">
              {col.tasks.map((t, i) => (
                <BoardCard
                  key={t.id}
                  task={t}
                  menu={cardMenu(t, col)}
                  dropBefore={
                    mode === "stage" &&
                    over?.col === col.key &&
                    over.before === t.id
                  }
                  onDragOverCard={(top) =>
                    setOver({
                      col: col.key,
                      before: top ? t.id : (col.tasks[i + 1]?.id ?? null),
                    })
                  }
                  onDragEnd={() => setOver(null)}
                />
              ))}
            </ul>
            {mode === "stage" && project.status !== "archived" && (
              <QuickAdd
                className="quick-add-inline"
                projectId={project.id}
                stageId={col.stageId ?? null}
                label={`Add a card to ${col.title}`}
                placeholder="Add a card…"
              />
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function BoardCard({
  task,
  menu,
  dropBefore,
  onDragOverCard,
  onDragEnd,
}: {
  task: TaskView;
  menu: MenuItem[];
  dropBefore: boolean;
  onDragOverCard: (upper: boolean) => void;
  onDragEnd: () => void;
}) {
  const act = useTaskActions();
  const { openTask } = useTaskPanel();
  const selection = useSelection();
  const closed = isClosed(task.status);
  const cardRef = useRef<HTMLLIElement>(null);
  const roving = useRovingRow(task.id, cardRef);
  return (
    <li
      ref={cardRef}
      className={
        "board-card" +
        (closed ? " closed" : "") +
        (dropBefore ? " drop-before" : "") +
        (task.starred ? " starred" : "") +
        (selection.has(task.id) ? " selected" : "")
      }
      tabIndex={roving.tabIndex}
      onFocus={roving.onFocus}
      draggable
      data-task-row=""
      data-task-id={task.id}
      data-status={task.status}
      data-starred={task.starred ? "true" : undefined}
      aria-label={(task.starred ? "Starred: " : "") + task.title}
      onDragStart={(e) => startTaskDrag(e, task.id)}
      onDragEnd={() => {
        endTaskDrag();
        onDragEnd();
      }}
      onDragOver={(e) => {
        if (!acceptTaskDrop(e)) return;
        e.stopPropagation();
        onDragOverCard(upperHalf(e));
      }}
      onClick={(e) => {
        if (
          selection.click(task.id, {
            shift: e.shiftKey,
            meta: e.metaKey || e.ctrlKey,
          })
        )
          return;
        openTask(task.id);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") openTask(task.id);
        else if (e.key === " ") {
          e.preventDefault();
          selection.toggle(task.id);
        }
      }}
    >
      <div className="board-card-top">
        <TaskCheck
          status={task.status}
          title={task.title}
          repeating={task.recurrence !== null}
          onToggle={() => void act.toggleDone(task)}
        />
        <span className="board-card-title">{task.title}</span>
        <StarButton task={task} onToggle={() => void act.toggleStar(task)} />
        <span onClick={(e) => e.stopPropagation()}>
          <Menu label={`Move "${task.title}"`} items={menu} />
        </span>
      </div>
      <div className="board-card-meta">
        {task.someday && !closed ? (
          <SomedayBadge date={task.dueDate} />
        ) : (
          <DueBadge date={task.dueDate} time={task.dueTime} closed={closed} />
        )}
        <BlockedChip task={task} />
        <JiraDoneSuggestion task={task} />
        {task.status !== "todo" && !closed && !task.waitingOn && (
          <span className={`status-badge status-${task.status}`}>
            {STATUS_LABEL[task.status]}
          </span>
        )}
        <WaitingChip task={task} />
        <RepeatChip task={task} />
        <DraftChip task={task} />
        {task.attachments.slice(0, 2).map((a) => (
          <AttachmentChip key={a.id} attachment={a} />
        ))}
        <span className="spacer" />
        <PeopleAvatars ids={task.personIds} max={2} />
      </div>
    </li>
  );
}
