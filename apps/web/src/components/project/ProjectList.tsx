import { useState, type DragEvent } from "react";
import type { ProjectView, TaskView } from "@taskbook/contracts";
import { compareStarred, isClosed, type ID, type Stage } from "@taskbook/core";
import {
  acceptTaskDrop,
  draggedTask,
  droppedTask,
  endTaskDrag,
  insertIndex,
  startTaskDrag,
  upperHalf,
} from "../../lib/dnd";
import { useAppData } from "../../lib/appData";
import { useLingeringDay, useLingeringEntries } from "../../lib/lingering";
import { useTaskActions } from "../../lib/taskActions";
import { QuickAdd } from "../tasks/QuickAdd";
import {
  ReadinessBar,
  ReadinessWarnings,
  readinessByStage,
} from "./StageReadiness";
import { TaskRow } from "../tasks/TaskRow";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import type { MenuItem } from "../ui/Menu";

interface Group {
  /** null = tasks without a stage. */
  stage: Stage | null;
  key: string;
  name: string;
  /** Every task of the group in manual order, done ones included. */
  all: TaskView[];
}

function groupsOf(project: ProjectView, tasks: TaskView[]): Group[] {
  const byStage = new Map<ID | null, TaskView[]>();
  for (const t of tasks) {
    const list = byStage.get(t.stageId) ?? [];
    list.push(t);
    byStage.set(t.stageId, list);
  }
  const groups: Group[] = project.stages.map((s) => ({
    stage: s,
    key: s.id,
    name: s.name,
    all: byStage.get(s.id) ?? [],
  }));
  const loose = byStage.get(null) ?? [];
  if (loose.length || !project.stages.length) {
    groups.unshift({
      stage: null,
      key: "none",
      name: project.stages.length ? "No stage" : "Tasks",
      all: loose,
    });
  }
  return groups;
}

function useCollapsed(
  projectId: ID,
): [Set<string>, (key: string) => void, (keys: string[]) => void] {
  const storageKey = `taskbook_collapsed_${projectId}`;
  const [set, setSet] = useState<Set<string>>(() => {
    try {
      return new Set(
        JSON.parse(localStorage.getItem(storageKey) ?? "[]") as string[],
      );
    } catch {
      return new Set();
    }
  });
  const save = (next: Set<string>) => {
    setSet(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify([...next]));
    } catch {
      // Storage blocked: the choice holds for this page.
    }
  };
  return [
    set,
    (key) => {
      const next = new Set(set);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      save(next);
    },
    (keys) => save(new Set(keys)),
  ];
}

/** Whether the project's Someday group is open; closed until opened. */
function useSomedayOpen(projectId: ID): [boolean, () => void] {
  const storageKey = `taskbook_someday_open_${projectId}`;
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "1";
    } catch {
      return false;
    }
  });
  return [
    open,
    () => {
      setOpen(!open);
      try {
        localStorage.setItem(storageKey, open ? "0" : "1");
      } catch {
        // Storage blocked: the choice holds for this page.
      }
    },
  ];
}

/**
 * The project's tasks grouped by stage, starred first, then in manual order.
 * Drag rows to reorder or to move them to another stage; the row menu has
 * Move up / Move down / Move to stage for the keyboard. Done tasks hide
 * behind "Show done".
 * Tasks parked in Someday sit in a collapsed "Someday" group at the bottom.
 */
export function ProjectList({
  project,
  tasks,
}: {
  project: ProjectView;
  tasks: TaskView[];
}) {
  const act = useTaskActions();
  const [showDone, setShowDone] = useState(false);
  const live = useLingeringEntries();
  useLingeringDay(useAppData().today);
  const [collapsed, toggle, setAll] = useCollapsed(project.id);
  const [somedayOpen, toggleSomeday] = useSomedayOpen(project.id);
  const [over, setOver] = useState<{
    group: string;
    before: ID | null;
    row: ID | null;
    pos: "before" | "after";
  } | null>(null);
  // Parked tasks (one just ticked there stays until it hides).
  const isParked = (t: TaskView) =>
    t.someday && (!isClosed(t.status) || live.has(t.id));
  const parked = tasks.filter(isParked);
  const groups = groupsOf(
    project,
    tasks.filter((t) => !isParked(t)),
  );
  const readiness = readinessByStage(project);
  const doneCount = tasks.filter((t) => isClosed(t.status)).length;
  const draggable = project.status !== "archived";

  const moveTo = (taskId: ID, group: Group, beforeId: ID | null) => {
    const ids = group.all.map((t) => t.id);
    const index = insertIndex(ids, taskId, beforeId);
    const task = tasks.find((t) => t.id === taskId);
    // Dropped where it already is: nothing to do.
    if (
      task?.stageId === (group.stage?.id ?? null) &&
      ids.indexOf(taskId) === index
    )
      return;
    void act.move(taskId, {
      projectId: project.id,
      stageId: group.stage?.id ?? null,
      index,
    });
  };

  const rowMenu = (
    task: TaskView,
    group: Group,
    visible: TaskView[],
  ): MenuItem[] => {
    const at = visible.findIndex((t) => t.id === task.id);
    // Starred tasks lead their stage, so a row moves only among the rows
    // with the same star.
    const sameStar = (t: TaskView | undefined) =>
      t && t.starred === task.starred ? t : undefined;
    const prev = sameStar(visible[at - 1]);
    const next = sameStar(visible[at + 1]);
    const ids = group.all.map((t) => t.id);
    const items: MenuItem[] = [
      {
        label: "Move up",
        icon: "arrowUp",
        disabled: !prev,
        onSelect: () =>
          prev &&
          void act.move(task.id, { index: insertIndex(ids, task.id, prev.id) }),
      },
      {
        label: "Move down",
        icon: "arrowDown",
        disabled: !next,
        onSelect: () =>
          next &&
          void act.move(task.id, {
            index: insertIndex(ids, task.id, next.id) + 1,
          }),
      },
    ];
    for (const g of groups) {
      if (g.key === group.key) continue;
      items.push({
        label: g.stage ? `Move to ${g.name}` : "Move out of stages",
        icon: "layers",
        onSelect: () =>
          void act.move(task.id, { stageId: g.stage?.id ?? null }),
      });
    }
    if (group.stage && !groups.some((g) => g.stage === null)) {
      items.push({
        label: "Move out of stages",
        icon: "layers",
        onSelect: () => void act.move(task.id, { stageId: null }),
      });
    }
    return items;
  };

  const onRowDragOver = (
    e: DragEvent,
    group: Group,
    row: TaskView,
    nextId: ID | null,
    visible: TaskView[],
  ) => {
    if (!acceptTaskDrop(e)) return;
    e.stopPropagation();
    const dragged = tasks.find((t) => t.id === draggedTask());
    if (dragged && dragged.starred !== row.starred) {
      // Starred tasks lead the stage: the row lands at the edge of the
      // rows with its own star, so the line shows that edge.
      const firstPlain = visible.find((t) => !t.starred && t.id !== dragged.id);
      const lastStarred = visible
        .filter((t) => t.starred && t.id !== dragged.id)
        .at(-1);
      const edge = dragged.starred ? lastStarred : firstPlain;
      const at = edge ?? lastStarred ?? firstPlain;
      if (!at) return;
      setOver({
        group: group.key,
        before: firstPlain?.id ?? null,
        row: at.id,
        pos: at === firstPlain ? "before" : "after",
      });
      return;
    }
    const top = upperHalf(e);
    setOver({
      group: group.key,
      before: top ? row.id : nextId,
      row: row.id,
      pos: top ? "before" : "after",
    });
  };

  return (
    <div className="project-list">
      <div className="toolbar list-toolbar">
        <QuickAdd projectId={project.id} className="grow" />
        {doneCount > 0 && (
          <Button
            small
            variant="ghost"
            icon={showDone ? "chevronDown" : "chevronRight"}
            onClick={() => setShowDone((s) => !s)}
            aria-pressed={showDone}
          >
            {showDone ? "Hide done" : `Show done (${doneCount})`}
          </Button>
        )}
        {groups.length > 1 && (
          <Button
            small
            variant="ghost"
            onClick={() =>
              setAll(collapsed.size ? [] : groups.map((g) => g.key))
            }
          >
            {collapsed.size ? "Expand all" : "Collapse all"}
          </Button>
        )}
      </div>

      {groups.map((group) => {
        // Starred first; the sort is stable, so manual order holds within.
        const visible = group.all
          .filter((t) => showDone || !isClosed(t.status) || live.has(t.id))
          .sort(compareStarred);
        const open = group.all.filter((t) => !isClosed(t.status)).length;
        const isCollapsed = collapsed.has(group.key);
        const listId = `stage-${group.key}`;
        return (
          <section
            key={group.key}
            className={
              "stage-group" +
              (over?.group === group.key && over.row === null
                ? " drop-target"
                : "")
            }
            aria-labelledby={`${listId}-h`}
            onDragOver={(e) => {
              if (!acceptTaskDrop(e)) return;
              setOver({
                group: group.key,
                before: null,
                row: null,
                pos: "after",
              });
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node))
                setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const id = droppedTask(e);
              const target = over;
              setOver(null);
              if (id)
                moveTo(
                  id,
                  group,
                  target?.group === group.key ? target.before : null,
                );
            }}
          >
            <div className="stage-head">
              <button
                type="button"
                className={"stage-toggle" + (isCollapsed ? "" : " open")}
                aria-expanded={!isCollapsed}
                aria-controls={listId}
                onClick={() => toggle(group.key)}
              >
                <Icon name="chevronRight" size={14} />
                <h2 id={`${listId}-h`} className="stage-name">
                  {group.name}
                </h2>
              </button>
              <span className="stage-count" aria-label={`${open} open`}>
                {open}
              </span>
              {group.stage && (
                <ReadinessBar
                  readiness={readiness.get(group.stage.id)}
                  name={group.name}
                />
              )}
              {group.stage?.note && (
                <span className="stage-note muted">{group.stage.note}</span>
              )}
              {group.stage && (
                <ReadinessWarnings
                  readiness={readiness.get(group.stage.id)}
                  name={group.name}
                />
              )}
            </div>
            {!isCollapsed && (
              <div id={listId}>
                {visible.length > 0 && (
                  <ul className="task-list" aria-label={`${group.name} tasks`}>
                    {visible.map((t, i) => (
                      <TaskRow
                        key={t.id}
                        task={t}
                        menuItems={rowMenu(t, group, visible)}
                        dropIndicator={
                          over?.row === t.id && draggedTask() !== t.id
                            ? over.pos
                            : null
                        }
                        dragProps={
                          draggable
                            ? {
                                draggable: true,
                                onDragStart: (e) => startTaskDrag(e, t.id),
                                onDragEnd: () => {
                                  endTaskDrag();
                                  setOver(null);
                                },
                                onDragOver: (e) =>
                                  onRowDragOver(
                                    e,
                                    group,
                                    t,
                                    visible[i + 1]?.id ?? null,
                                    visible,
                                  ),
                              }
                            : undefined
                        }
                      />
                    ))}
                  </ul>
                )}
                <QuickAdd
                  className="quick-add-inline"
                  projectId={project.id}
                  stageId={group.stage?.id ?? null}
                  label={`Add a task to ${group.name}`}
                  placeholder={`Add to ${group.name}…`}
                />
              </div>
            )}
          </section>
        );
      })}

      {parked.length > 0 && (
        <section
          className="stage-group someday-group"
          aria-labelledby="stage-someday-h"
        >
          <div className="stage-head">
            <button
              type="button"
              className={"stage-toggle" + (somedayOpen ? " open" : "")}
              aria-expanded={somedayOpen}
              aria-controls="stage-someday"
              onClick={toggleSomeday}
            >
              <Icon name="chevronRight" size={14} />
              <h2 id="stage-someday-h" className="stage-name">
                Someday
              </h2>
            </button>
            <span
              className="stage-count"
              aria-label={`${parked.length} in Someday`}
            >
              {parked.length}
            </span>
            <span className="stage-note muted">Not due until scheduled</span>
          </div>
          {somedayOpen && (
            <ul
              id="stage-someday"
              className="task-list"
              aria-label="Someday tasks"
            >
              {parked.map((t) => (
                <TaskRow key={t.id} task={t} showStage />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
