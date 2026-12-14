import { useState } from "react";
import type { ProjectView, TaskView } from "@taskbook/contracts";
import {
  addDays,
  addMonths,
  dateParts,
  isClosed,
  isoWeekday,
  makeDate,
  WEEKDAY_NAMES,
  type ID,
  type IsoDate,
} from "@taskbook/core";
import { useAppData } from "../../lib/appData";
import {
  acceptTaskDrop,
  droppedTask,
  endTaskDrag,
  startTaskDrag,
} from "../../lib/dnd";
import { longDate, MONTH_NAMES } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { useTaskActions } from "../../lib/taskActions";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";

/** The Monday-first weeks covering `month` (its first day). */
export function monthGrid(month: IsoDate): IsoDate[][] {
  const start = addDays(month, 1 - isoWeekday(month));
  const { month: m } = dateParts(month);
  const weeks: IsoDate[][] = [];
  let day = start;
  do {
    const week: IsoDate[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(day);
      day = addDays(day, 1);
    }
    weeks.push(week);
  } while (dateParts(day).month === m);
  return weeks;
}

/**
 * A month of due dates. Drag a task to another day to re-date it (its time
 * stays); drag one from "No date" onto a day to give it one. Click a task to
 * open it; the panel's date field and postpone buttons are the keyboard way.
 */
export function ProjectCalendar({
  project,
  tasks,
}: {
  project: ProjectView;
  tasks: TaskView[];
}) {
  const app = useAppData();
  const act = useTaskActions();
  const { openTask } = useTaskPanel();
  const { year, month } = dateParts(app.today);
  const [first, setFirst] = useState<IsoDate>(makeDate(year, month, 1));
  const [showDone, setShowDone] = useState(false);
  const [overDay, setOverDay] = useState<IsoDate | "none" | null>(null);
  const weeks = monthGrid(first);
  const { month: shownMonth, year: shownYear } = dateParts(first);

  const visible = tasks.filter((t) => showDone || !isClosed(t.status));
  const byDay = new Map<IsoDate, TaskView[]>();
  for (const t of visible) {
    if (!t.dueDate) continue;
    const list = byDay.get(t.dueDate) ?? [];
    list.push(t);
    byDay.set(t.dueDate, list);
  }
  for (const list of byDay.values())
    list.sort((a, b) => ((a.dueTime ?? "99") < (b.dueTime ?? "99") ? -1 : 1));
  const undated = tasks.filter((t) => !t.dueDate && !isClosed(t.status));

  const redate = (id: ID, date: IsoDate) => {
    const task = tasks.find((t) => t.id === id);
    if (task && task.dueDate !== date) void act.setDue(id, date);
  };

  const chip = (t: TaskView) => (
    <li key={t.id}>
      <button
        type="button"
        draggable
        className={"cal-chip" + (isClosed(t.status) ? " closed" : "")}
        style={
          project.color ? { ["--tile" as string]: project.color } : undefined
        }
        title={`${t.title}${t.dueTime ? ` at ${t.dueTime}` : ""}. Drag to another day to re-date.`}
        onDragStart={(e) => startTaskDrag(e, t.id)}
        onDragEnd={() => {
          endTaskDrag();
          setOverDay(null);
        }}
        onClick={() => openTask(t.id)}
      >
        {t.dueTime && <span className="cal-time">{t.dueTime}</span>}
        <span className="cal-title">{t.title}</span>
      </button>
    </li>
  );

  return (
    <div className="calendar-wrap">
      <div className="toolbar cal-toolbar">
        <IconButton
          label="Previous month"
          onClick={() => setFirst(addMonths(first, -1))}
        >
          <Icon name="chevronLeft" size={16} />
        </IconButton>
        <h2 className="cal-month" aria-live="polite">
          {MONTH_NAMES[shownMonth - 1]} {shownYear}
        </h2>
        <IconButton
          label="Next month"
          onClick={() => setFirst(addMonths(first, 1))}
        >
          <Icon name="chevronRight" size={16} />
        </IconButton>
        <Button small onClick={() => setFirst(makeDate(year, month, 1))}>
          Today
        </Button>
        <span className="spacer" />
        <Button
          small
          variant="ghost"
          aria-pressed={showDone}
          onClick={() => setShowDone((s) => !s)}
        >
          {showDone ? "Hide done" : "Show done"}
        </Button>
      </div>
      <div className="calendar-layout">
        <table
          className="calendar"
          aria-label={`${MONTH_NAMES[shownMonth - 1]} ${shownYear}`}
        >
          <thead>
            <tr>
              {WEEKDAY_NAMES.map((d) => (
                <th key={d} scope="col">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((day) => {
                  const p = dateParts(day);
                  const list = byDay.get(day) ?? [];
                  return (
                    <td
                      key={day}
                      className={
                        "cal-day" +
                        (p.month !== shownMonth ? " other-month" : "") +
                        (day === app.today ? " today" : "") +
                        (isoWeekday(day) >= 6 ? " weekend" : "") +
                        (overDay === day ? " drop-target" : "")
                      }
                      aria-label={`${longDate(day)}, ${list.length} tasks`}
                      onDragOver={(e) => {
                        if (acceptTaskDrop(e) && overDay !== day)
                          setOverDay(day);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setOverDay(null);
                        const id = droppedTask(e);
                        if (id) redate(id, day);
                      }}
                    >
                      <div className="cal-date">{p.day}</div>
                      {list.length > 0 && (
                        <ul className="cal-list">{list.map(chip)}</ul>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <aside
          className={"cal-undated" + (overDay === "none" ? " drop-target" : "")}
          aria-label="Tasks without a date"
          onDragOver={(e) => {
            if (acceptTaskDrop(e) && overDay !== "none") setOverDay("none");
          }}
          onDrop={(e) => {
            e.preventDefault();
            setOverDay(null);
            const id = droppedTask(e);
            if (id && tasks.find((t) => t.id === id)?.dueDate)
              void act.setDue(id, null);
          }}
        >
          <h3>No date</h3>
          {undated.length === 0 ? (
            <p className="muted">Every open task has a date.</p>
          ) : (
            <ul className="cal-list">{undated.map(chip)}</ul>
          )}
        </aside>
      </div>
    </div>
  );
}
