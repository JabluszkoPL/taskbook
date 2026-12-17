import { useState } from "react";
import {
  addDays,
  isWeekend,
  nextMonday,
  type IsoDate,
  type PostponeBy,
} from "@taskbook/core";
import type { TaskView } from "@taskbook/contracts";
import { useAppData } from "../../lib/appData";
import { useTaskActions } from "../../lib/taskActions";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { DatePickModal } from "./DatePickModal";

/** The quick postpone choices, in menu and button order. */
export function postponeChoices(
  today: IsoDate,
): { label: string; by: PostponeBy }[] {
  return [
    { label: "Today", by: { to: today } },
    { label: "+1 day", by: { days: 1 } },
    { label: "+1 week", by: { weeks: 1 } },
    { label: "Next Monday", by: { nextMonday: true } },
  ];
}

/**
 * A clock button with Today / +1 day / +1 week / Next Monday / Pick date.
 * Shift+S on a focused row opens it (the `postpone-trigger` class).
 */
export function PostponeMenu({
  task,
}: {
  task: Pick<TaskView, "id" | "title" | "dueDate">;
}) {
  const actions = useTaskActions();
  const { today } = useAppData();
  const [picking, setPicking] = useState(false);
  return (
    <>
      <Menu
        label={`Postpone "${task.title}"`}
        title="Postpone"
        className="icon-btn postpone-trigger"
        trigger={<Icon name="clock" size={15} />}
        items={[
          ...postponeChoices(today).map((c) => ({
            label: c.label,
            onSelect: () => void actions.postpone(task.id, c.by),
          })),
          {
            label: "Pick date…",
            icon: "calendar" as const,
            separator: true,
            onSelect: () => setPicking(true),
          },
        ]}
      />
      <DatePickModal
        open={picking}
        title="Postpone to"
        initial={task.dueDate}
        onClose={() => setPicking(false)}
        onPick={(to) => void actions.postpone(task.id, { to })}
      />
    </>
  );
}

/**
 * For a task parked in Someday, in place of the postpone menu: bring it
 * back today, tomorrow, next Monday or on a picked date.
 */
export function ScheduleMenu({
  task,
}: {
  task: Pick<TaskView, "id" | "title" | "dueDate">;
}) {
  const actions = useTaskActions();
  const { today } = useAppData();
  const [picking, setPicking] = useState(false);
  return (
    <>
      <Menu
        label={`Schedule "${task.title}"`}
        title="Schedule"
        trigger={<Icon name="calendar" size={15} />}
        items={[
          ...scheduleChoices(today).map((c) => ({
            label: c.label,
            onSelect: () => void actions.schedule(task.id, c.date),
          })),
          {
            label: "Pick date…",
            icon: "calendar" as const,
            separator: true,
            onSelect: () => setPicking(true),
          },
        ]}
      />
      <DatePickModal
        open={picking}
        title="Schedule for"
        initial={today}
        confirmLabel="Schedule"
        onClose={() => setPicking(false)}
        onPick={(date) => void actions.schedule(task.id, date)}
      />
    </>
  );
}

/**
 * The quick schedule choices, in menu order: Today, Tomorrow (unless it is
 * a weekend day) and Next Monday (unless that is tomorrow). Each label says
 * the day it means.
 */
export function scheduleChoices(
  today: IsoDate,
): { label: string; date: IsoDate }[] {
  const tomorrow = addDays(today, 1);
  const monday = nextMonday(today);
  return [
    { label: "Today", date: today },
    ...(isWeekend(tomorrow) ? [] : [{ label: "Tomorrow", date: tomorrow }]),
    ...(monday === tomorrow ? [] : [{ label: "Next Monday", date: monday }]),
  ];
}

/** "Schedule today", "Schedule next Monday": a choice as a button label. */
export function scheduleLabel(choice: { label: string }): string {
  return `Schedule ${choice.label.charAt(0).toLowerCase()}${choice.label.slice(1)}`;
}
