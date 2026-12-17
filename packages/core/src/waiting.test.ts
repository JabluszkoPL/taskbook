import { matchesFilter } from "./agenda";
import { diffTask, undoPlan } from "./history";
import type { HistoryEvent, Task } from "./types";
import {
  addWorkingDays,
  applyWaiting,
  canNudge,
  groupWaiting,
  nudgeDate,
  waitingDays,
  type WaitingFields,
} from "./waiting";

const NOW = "2026-12-14T09:00:00.000Z";
const EARLIER = "2026-12-10T08:00:00.000Z";

const todo: WaitingFields = {
  status: "todo",
  waitingOn: null,
  waitingSince: null,
};
const waitingOnMaya: WaitingFields = {
  status: "waiting",
  waitingOn: "p-maya",
  waitingSince: EARLIER,
};

describe("applyWaiting", () => {
  it("setting a person makes the task waiting since now", () => {
    expect(applyWaiting(todo, { waitingOn: "p-maya" }, NOW)).toEqual({
      status: "waiting",
      waitingOn: "p-maya",
      waitingSince: NOW,
    });
  });

  it("changing the person keeps when the wait started", () => {
    expect(applyWaiting(waitingOnMaya, { waitingOn: "p-jess" }, NOW)).toEqual({
      status: "waiting",
      waitingOn: "p-jess",
      waitingSince: EARLIER,
    });
  });

  it("leaving waiting clears both, done included", () => {
    for (const status of ["todo", "doing", "done", "cancelled"] as const) {
      expect(applyWaiting(waitingOnMaya, { status }, NOW)).toEqual({
        status,
        waitingOn: null,
        waitingSince: null,
      });
    }
  });

  it("allows waiting on nobody named", () => {
    expect(applyWaiting(todo, { status: "waiting" }, NOW)).toEqual({
      status: "waiting",
      waitingOn: null,
      waitingSince: NOW,
    });
    expect(applyWaiting(waitingOnMaya, { waitingOn: null }, NOW)).toEqual({
      status: "waiting",
      waitingOn: null,
      waitingSince: EARLIER,
    });
  });

  it("an explicit status wins over the person", () => {
    expect(
      applyWaiting(todo, { status: "doing", waitingOn: "p-maya" }, NOW),
    ).toEqual({ status: "doing", waitingOn: null, waitingSince: null });
  });

  it("stamps a waiting task that has no start time yet", () => {
    expect(
      applyWaiting(
        { ...waitingOnMaya, waitingSince: null },
        { waitingOn: "p-jess" },
        NOW,
      ).waitingSince,
    ).toBe(NOW);
  });
});

describe("waiting days and nudges", () => {
  it("counts Warsaw days since the wait started", () => {
    expect(waitingDays(EARLIER, "2026-12-14")).toBe(4);
    expect(waitingDays(NOW, "2026-12-14")).toBe(0);
    // 23:30 UTC on the 13th is already the 14th in Warsaw.
    expect(waitingDays("2026-12-13T23:30:00.000Z", "2026-12-14")).toBe(0);
    expect(waitingDays(null, "2026-12-14")).toBeNull();
  });

  it("adds working days, skipping weekends", () => {
    expect(addWorkingDays("2026-12-14", 2)).toBe("2026-12-16"); // Mon -> Wed
    expect(addWorkingDays("2026-12-17", 2)).toBe("2026-12-21"); // Thu -> Mon
    expect(addWorkingDays("2026-12-18", 2)).toBe("2026-12-22"); // Fri -> Tue
    expect(addWorkingDays("2026-12-19", 2)).toBe("2026-12-22"); // Sat -> Tue
  });

  it("nudges two working days from today when overdue", () => {
    expect(nudgeDate("2026-12-10", "2026-12-14")).toBe("2026-12-16");
    expect(nudgeDate("2026-12-18", "2026-12-14")).toBe("2026-12-22");
  });

  it("offers a nudge for waiting tasks due today or before", () => {
    const today = "2026-12-14";
    expect(canNudge({ status: "waiting", dueDate: today }, today)).toBe(true);
    expect(canNudge({ status: "waiting", dueDate: "2026-12-01" }, today)).toBe(
      true,
    );
    expect(canNudge({ status: "waiting", dueDate: "2026-12-15" }, today)).toBe(
      false,
    );
    expect(canNudge({ status: "todo", dueDate: today }, today)).toBe(false);
  });
});

describe("groupWaiting", () => {
  const names: Record<string, string> = { a: "maya", b: "Jess" };
  it("groups by person by name, nobody last", () => {
    const tasks = [
      { id: "1", waitingOn: null },
      { id: "2", waitingOn: "a" },
      { id: "3", waitingOn: "b" },
      { id: "4", waitingOn: "a" },
    ];
    expect(
      groupWaiting(tasks, (id) => names[id]!).map((g) => [
        g.personId,
        g.tasks.map((t) => t.id),
      ]),
    ).toEqual([
      ["b", ["3"]],
      ["a", ["2", "4"]],
      [null, ["1"]],
    ]);
  });
});

const base: Task = {
  id: "t1",
  projectId: "p1",
  stageId: null,
  parentId: null,
  title: "Ask for the build",
  notes: "",
  draft: "",
  starred: false,
  status: "waiting",
  waitingOn: null,
  waitingSince: EARLIER,
  someday: false,
  dueDate: "2026-12-14",
  dueTime: null,
  reminderAt: null,
  recurrence: null,
  sortOrder: 0,
  createdAt: EARLIER,
  updatedAt: EARLIER,
  completedAt: null,
};
const names = {
  projectName: (id: string) => id,
  stageName: (id: string) => id,
  personHandle: (id: string) => ({ a: "maya", b: "jess" })[id] ?? id,
};

describe("waiting on in history", () => {
  it("logs setting, changing and clearing the person", () => {
    const diff = (from: string | null, to: string | null) =>
      diffTask({ ...base, waitingOn: from }, { ...base, waitingOn: to }, names);
    expect(diff(null, "a")).toEqual([
      {
        kind: "waiting_on_changed",
        summary: "Waiting on @maya",
        before: null,
        after: "a",
      },
    ]);
    expect(diff("a", "b")[0]!.summary).toBe(
      "Waiting on @jess instead of @maya",
    );
    expect(diff("a", null)[0]!.summary).toBe("No longer waiting on @maya");
  });

  it("can be undone", () => {
    const event: HistoryEvent = {
      id: "h1",
      seq: 1,
      at: NOW,
      actor: "user",
      kind: "waiting_on_changed",
      entity: "task",
      entityId: "t1",
      projectId: "p1",
      taskId: "t1",
      summary: "Waiting on @jess instead of @maya",
      before: "a",
      after: "b",
    };
    expect(undoPlan(event)).toEqual({
      entity: "task",
      id: "t1",
      patch: { waitingOn: "a" },
      expect: { waitingOn: "b" },
    });
  });

  it("filters by the person waited on", () => {
    const t = { ...base, waitingOn: "a" };
    expect(matchesFilter(t, [], { waitingOn: "a" }, "2026-12-14")).toBe(true);
    expect(matchesFilter(t, [], { waitingOn: "b" }, "2026-12-14")).toBe(false);
  });
});
