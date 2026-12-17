/**
 * Mini Today (the Mac app's menu-bar popover, route `/mini`): which tasks it
 * lists. Overdue first, then today, then tomorrow only while that leaves
 * fewer than MINI_FILL rows, never more than MINI_LIMIT in all. Pure, for
 * tests; the agenda (core buildAgenda, sorted by due) decides each group's
 * order.
 */
import type { AgendaView, TaskView } from "@taskbook/contracts";
import { addDays, type ID } from "@taskbook/core";

export const MINI_LIMIT = 8;
export const MINI_FILL = 5;

export type MiniGroup = "overdue" | "today" | "tomorrow";

export const MINI_GROUP_LABEL: Record<MiniGroup, string> = {
  overdue: "Overdue",
  today: "Today",
  tomorrow: "Tomorrow",
};

export interface MiniItem {
  task: TaskView;
  group: MiniGroup;
}

export function miniItems(agenda: AgendaView): MiniItem[] {
  const out: MiniItem[] = [];
  const take = (tasks: readonly TaskView[], group: MiniGroup) => {
    for (const task of tasks) {
      if (out.length >= MINI_LIMIT) return;
      out.push({ task, group });
    }
  };
  take(agenda.overdue, "overdue");
  take(agenda.dueToday, "today");
  if (out.length < MINI_FILL) {
    const tomorrow = addDays(agenda.today, 1);
    take(
      agenda.upcoming.find((d) => d.date === tomorrow)?.tasks ?? [],
      "tomorrow",
    );
  }
  return out;
}

/**
 * The list with the rows just checked here kept where they were (the check
 * gets to sparkle before the row goes): each kept row goes back at its old
 * place, once the fresh list no longer has it. Pure, for tests.
 */
export function keepJustDone(
  items: readonly MiniItem[],
  previous: readonly MiniItem[],
  kept: ReadonlyMap<ID, TaskView>,
): MiniItem[] {
  const out = [...items];
  const ids = new Set(items.map((i) => i.task.id));
  previous.forEach((item, i) => {
    const task = kept.get(item.task.id);
    if (!task || ids.has(task.id)) return;
    out.splice(Math.min(i, out.length), 0, { task, group: item.group });
  });
  return out.map((item) => {
    const task = kept.get(item.task.id);
    return task ? { ...item, task } : item;
  });
}
