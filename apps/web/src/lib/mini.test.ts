import type { AgendaView, TaskView } from "@taskbook/contracts";
import { task, TODAY } from "../test/fixtures";
import { keepJustDone, MINI_LIMIT, miniItems } from "./mini";

const TOMORROW = "2026-12-15";

const many = (prefix: string, n: number, dueDate: string): TaskView[] =>
  Array.from({ length: n }, (_, i) =>
    task({ id: `${prefix}${i}`, title: `${prefix} ${i}`, dueDate }),
  );

function agenda(over: Partial<AgendaView>): AgendaView {
  return {
    today: TODAY,
    overdue: [],
    dueToday: [],
    upcoming: [],
    waiting: [],
    days: 1,
    ...over,
  };
}

const ids = (a: AgendaView) => miniItems(a).map((i) => i.task.id);

describe("Mini Today's list", () => {
  it("puts overdue first, then today", () => {
    const items = miniItems(
      agenda({
        overdue: many("o", 1, "2026-12-10"),
        dueToday: many("t", 2, TODAY),
        upcoming: [{ date: TOMORROW, tasks: many("n", 3, TOMORROW) }],
      }),
    );
    expect(items.map((i) => [i.task.id, i.group])).toEqual([
      ["o0", "overdue"],
      ["t0", "today"],
      ["t1", "today"],
      ["n0", "tomorrow"],
      ["n1", "tomorrow"],
      ["n2", "tomorrow"],
    ]);
  });

  it("adds tomorrow only while there are fewer than 5", () => {
    expect(
      ids(
        agenda({
          dueToday: many("t", 5, TODAY),
          upcoming: [{ date: TOMORROW, tasks: many("n", 2, TOMORROW) }],
        }),
      ),
    ).toEqual(["t0", "t1", "t2", "t3", "t4"]);
    expect(
      ids(
        agenda({
          dueToday: many("t", 4, TODAY),
          upcoming: [{ date: TOMORROW, tasks: many("n", 9, TOMORROW) }],
        }),
      ),
    ).toHaveLength(MINI_LIMIT);
  });

  it("never shows more than 8", () => {
    expect(
      ids(
        agenda({
          overdue: many("o", 6, "2026-12-01"),
          dueToday: many("t", 6, TODAY),
        }),
      ),
    ).toEqual(["o0", "o1", "o2", "o3", "o4", "o5", "t0", "t1"]);
  });

  it("skips days after tomorrow", () => {
    expect(
      ids(
        agenda({
          upcoming: [{ date: "2026-12-16", tasks: many("x", 2, "2026-12-16") }],
        }),
      ),
    ).toEqual([]);
  });
});

describe("rows just checked here", () => {
  it("stay where they were, done, until they are let go", () => {
    const a = task({ id: "a", title: "A", dueDate: TODAY });
    const b = task({ id: "b", title: "B", dueDate: TODAY });
    const c = task({ id: "c", title: "C", dueDate: TODAY });
    const before = miniItems(agenda({ dueToday: [a, b, c] }));
    const after = miniItems(agenda({ dueToday: [a, c] }));
    const doneB = { ...b, status: "done" as const };
    const kept = keepJustDone(after, before, new Map([["b", doneB]]));
    expect(kept.map((i) => [i.task.id, i.task.status])).toEqual([
      ["a", "todo"],
      ["b", "done"],
      ["c", "todo"],
    ]);
    expect(keepJustDone(after, before, new Map())).toHaveLength(2);
  });

  it("go back into their own group, and the list stays at 8", () => {
    const today = many("t", 2, TODAY);
    const tomorrow = many("n", 6, TOMORROW);
    const before = miniItems(
      agenda({
        dueToday: today,
        upcoming: [{ date: TOMORROW, tasks: tomorrow }],
      }),
    );
    expect(before.map((i) => i.task.id)).toEqual([
      "t0",
      "t1",
      "n0",
      "n1",
      "n2",
      "n3",
      "n4",
      "n5",
    ]);
    // t1 done: the fresh list has one today row, so tomorrow fills up again.
    const after = miniItems(
      agenda({
        dueToday: [today[0]!],
        upcoming: [
          { date: TOMORROW, tasks: [...tomorrow, ...many("m", 2, TOMORROW)] },
        ],
      }),
    );
    const kept = keepJustDone(
      after,
      before,
      new Map([["t1", { ...today[1]!, status: "done" as const }]]),
    );
    expect(kept.map((i) => [i.task.id, i.group])).toEqual([
      ["t0", "today"],
      ["t1", "today"],
      ["n0", "tomorrow"],
      ["n1", "tomorrow"],
      ["n2", "tomorrow"],
      ["n3", "tomorrow"],
      ["n4", "tomorrow"],
      ["n5", "tomorrow"],
    ]);
  });

  it("keep a group that the fresh list no longer has", () => {
    const o = task({ id: "o", title: "O", dueDate: "2026-12-10" });
    const t = task({ id: "t", title: "T", dueDate: TODAY });
    const before = miniItems(agenda({ overdue: [o], dueToday: [t] }));
    const after = miniItems(agenda({ dueToday: [t] }));
    const kept = keepJustDone(
      after,
      before,
      new Map([["o", { ...o, status: "done" as const }]]),
    );
    expect(kept.map((i) => [i.task.id, i.group])).toEqual([
      ["o", "overdue"],
      ["t", "today"],
    ]);
  });

  it("show the done copy while the fresh list still has the open one", () => {
    const a = task({ id: "a", title: "A", dueDate: TODAY });
    const items = miniItems(agenda({ dueToday: [a] }));
    const kept = keepJustDone(
      items,
      items,
      new Map([["a", { ...a, status: "done" as const }]]),
    );
    expect(kept.map((i) => i.task.status)).toEqual(["done"]);
  });
});
