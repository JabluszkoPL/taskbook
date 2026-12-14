import { useState } from "react";
import type { PostponeBy } from "@taskbook/core";
import type { TaskView } from "@taskbook/contracts";
import { useTaskActions } from "../../lib/taskActions";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { DatePickModal } from "./DatePickModal";

/** The quick postpone choices, in menu and button order. */
export const POSTPONE_CHOICES: { label: string; by: PostponeBy }[] = [
  { label: "+1 day", by: { days: 1 } },
  { label: "+1 week", by: { weeks: 1 } },
  { label: "Next Monday", by: { nextMonday: true } },
];

/** A clock button with +1 day / +1 week / Next Monday / Pick date. */
export function PostponeMenu({
  task,
}: {
  task: Pick<TaskView, "id" | "title" | "dueDate">;
}) {
  const actions = useTaskActions();
  const [picking, setPicking] = useState(false);
  return (
    <>
      <Menu
        label={`Postpone "${task.title}"`}
        title="Postpone"
        trigger={<Icon name="clock" size={15} />}
        items={[
          ...POSTPONE_CHOICES.map((c) => ({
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
