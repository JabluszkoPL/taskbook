import { useState } from "react";
import type { IsoDate, PostponeBy } from "@taskbook/core";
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
            label: "Next Monday",
            onSelect: () =>
              void actions.postpone(task.id, { nextMonday: true }),
          },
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
