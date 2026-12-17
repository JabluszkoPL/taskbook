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

const GROUP_ORDER: readonly MiniGroup[] = ["overdue", "today", "tomorrow"];

/**
 * The list with the rows just checked here kept where they were (the check
 * gets to sparkle before the row goes): each kept row goes back at its old
 * place within its own group, once the fresh list no longer has it, so the
 * groups stay whole. The rows it brings back push the fresh list's last
 * open rows out rather than go past MINI_LIMIT. Pure, for tests.
 */
export function keepJustDone(
  items: readonly MiniItem[],
  previous: readonly MiniItem[],
  kept: ReadonlyMap<ID, TaskView>,
): MiniItem[] {
  const ids = new Set(items.map((i) => i.task.id));
  const groups = new Map<MiniGroup, MiniItem[]>(
    GROUP_ORDER.map((g) => [g, items.filter((i) => i.group === g)]),
  );
  const before = new Map<MiniGroup, number>();
  for (const item of previous) {
    const at = before.get(item.group) ?? 0;
    before.set(item.group, at + 1);
    const task = kept.get(item.task.id);
    if (!task || ids.has(task.id)) continue;
    const list = groups.get(item.group)!;
    list.splice(Math.min(at, list.length), 0, { task, group: item.group });
    ids.add(task.id);
  }
  const out = GROUP_ORDER.flatMap((g) => groups.get(g)!).map((item) => {
    const task = kept.get(item.task.id);
    return task ? { ...item, task } : item;
  });
  for (let i = out.length - 1; out.length > MINI_LIMIT && i >= 0; i--)
    if (!kept.has(out[i]!.task.id)) out.splice(i, 1);
  return out;
}
