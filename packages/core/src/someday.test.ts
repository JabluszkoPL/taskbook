import { buildAgenda, isOverdue, matchesFilter } from "./agenda";
import { diffTask, undoPlan } from "./history";
import { parseQuickAdd, type QuickAddContext } from "./quickAdd";
import {
  findSomedayWord,
  firstMondayOfMonth,
  isSomeday,
  isSomedayReviewDay,
  notificationPath,
  somedayReviewTitle,
} from "./someday";
import { oneOnOneContext } from "./talkingPoints";
import { canNudge } from "./waiting";
import { taskDateRanges } from "./timeline";
import type { HistoryEvent, Task } from "./types";

// Monday.
const TODAY = "2026-12-14";

const base: Task = {
  id: "t1",
  projectId: "p1",
  stageId: "s1",
  parentId: null,
  title: "Learn the piano",
  notes: "",
  draft: "",
  starred: false,
  status: "todo",
  waitingOn: null,
  waitingSince: null,
  someday: false,
  dueDate: "2026-12-10",
  dueTime: null,
  reminderAt: null,
  recurrence: null,
  sortOrder: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  completedAt: null,
};

const task = (patch: Partial<Task>): Task => ({ ...base, ...patch });

describe("someday: never due", () => {
  it("is not overdue", () => {
    expect(isOverdue(base, TODAY)).toBe(true);
    expect(isOverdue(task({ someday: true }), TODAY)).toBe(false);
  });

  it("stays out of every part of the agenda", () => {
    const parked = [
      task({ id: "a", someday: true, dueDate: "2026-12-01" }),
      task({ id: "b", someday: true, dueDate: TODAY }),
      task({ id: "c", someday: true, dueDate: "2026-12-16" }),
      task({ id: "d", someday: true, status: "waiting" }),
    ];
    const kept = task({ id: "e", dueDate: TODAY });
    const a = buildAgenda([...parked, kept], TODAY, 7);
    expect(a.overdue).toEqual([]);
    expect(a.dueToday.map((t) => t.id)).toEqual(["e"]);
    expect(a.upcoming).toEqual([]);
    expect(a.waiting).toEqual([]);
  });

  it("filters on the flag, both ways", () => {
    const parked = task({ someday: true });
    expect(matchesFilter(parked, [], { someday: true }, TODAY)).toBe(true);
    expect(matchesFilter(parked, [], { someday: false }, TODAY)).toBe(false);
    expect(matchesFilter(base, [], { someday: true }, TODAY)).toBe(false);
    expect(matchesFilter(base, [], {}, TODAY)).toBe(true);
    expect(matchesFilter(parked, [], {}, TODAY)).toBe(true);
    // A parked task is never "overdue".
    expect(matchesFilter(parked, [], { overdue: true }, TODAY)).toBe(false);
  });

  it("does not stretch a stage's span", () => {
    const ranges = taskDateRanges([
      task({ dueDate: "2026-12-10" }),
      task({ dueDate: "2027-06-01", someday: true }),
    ]);
    expect(ranges.get("s1")).toEqual({ min: "2026-12-10", max: "2026-12-10" });
  });

  it("is not worth raising at a 1:1", () => {
    const row = (p: Partial<Task>) => ({ ...task(p), openBlockers: [] });
    const ctx = oneOnOneContext(
      [row({ id: "a", someday: true }), row({ id: "b" })],
      [row({ id: "c", status: "waiting", someday: true })],
      TODAY,
    );
    expect(ctx.waitingOn).toEqual([]);
    expect(ctx.dueSoon.map((t) => t.id)).toEqual(["b"]);
  });

  it("reads a record from before the flag as not parked", () => {
    expect(isSomeday({})).toBe(false);
    expect(isSomeday({ someday: null })).toBe(false);
    expect(isSomeday({ someday: true })).toBe(true);
  });
});

describe("someday: nudging", () => {
  it("never offers to nudge a parked waiting task", () => {
    const waiting = task({ status: "waiting", dueDate: "2026-12-10" });
    expect(canNudge(waiting, TODAY)).toBe(true);
    expect(canNudge({ ...waiting, someday: true }, TODAY)).toBe(false);
  });
});

describe("someday: history", () => {
  const names = {
    projectName: (id: string) => id,
    stageName: (id: string) => id,
  };

  it("logs parking and scheduling", () => {
    expect(diffTask(base, task({ someday: true }), names)).toEqual([
      {
        kind: "moved_to_someday",
        summary: "Moved to Someday",
        before: false,
        after: true,
      },
    ]);
    const back = diffTask(
      task({ someday: true }),
      task({ dueDate: "2026-12-20" }),
      names,
    );
    expect(back.map((c) => c.kind)).toEqual(["task_scheduled", "due_changed"]);
    expect(back[0].summary).toBe("Scheduled from Someday for 2026-12-20");
  });

  it("can be undone", () => {
    const event = (
      kind: HistoryEvent["kind"],
      before: unknown,
      after: unknown,
    ) =>
      ({
        id: "h1",
        seq: 1,
        at: "2026-12-14T10:00:00.000Z",
        actor: "user",
        kind,
        entity: "task",
        entityId: "t1",
        projectId: "p1",
        taskId: "t1",
        summary: "",
        before,
        after,
      }) satisfies HistoryEvent;
    expect(undoPlan(event("moved_to_someday", false, true))).toEqual({
      entity: "task",
      id: "t1",
      patch: { someday: false },
      expect: { someday: true },
    });
    expect(undoPlan(event("task_scheduled", true, false))).toMatchObject({
      patch: { someday: true },
    });
  });
});

describe("someday: quick add", () => {
  const ctx: QuickAddContext = {
    today: TODAY,
    projects: [
      { id: "p-inbox", name: "Inbox" },
      { id: "p-alpha", name: "Alpha" },
    ],
    stages: [],
    people: [{ id: "u-jess", handle: "jess", name: "Jess" }],
    nowTime: "08:00",
  };
  const parse = (line: string) => parseQuickAdd(line, ctx);

  it.each([
    ["Learn the piano someday", "Learn the piano"],
    ["Learn the piano Someday", "Learn the piano"],
    ["Learn the piano SOMEDAY", "Learn the piano"],
    ["Nauczyć się gry kiedyś", "Nauczyć się gry"],
    ["Nauczyć się gry kiedys", "Nauczyć się gry"],
    ["Nauczyć się gry KIEDYŚ", "Nauczyć się gry"],
    ["Learn the piano someday #alpha", "Learn the piano"],
    ["Learn the piano someday https://example.com/piano", "Learn the piano"],
    ["Ask @jess about it someday", "Ask @jess about it"],
    ["Someday report someday", "Someday report"],
    ["Learn the piano   someday  ", "Learn the piano"],
  ])("%s parks the task", (line, title) => {
    const r = parse(line);
    expect(r.someday).toBe(true);
    expect(r.title).toBe(title);
    expect(r.tokens).toContainEqual({
      kind: "someday",
      text: expect.stringMatching(/^(someday|kiedy[sś])$/i),
      label: "Someday",
    });
    // The date is still set: today unless one is typed.
    expect(r.dueDate).toBe(TODAY);
  });

  it.each([
    ["Someday report", "Someday report"],
    ["Write the someday report", "Write the someday report"],
    ["Someday", "Someday"],
    ["someday tomorrow", "someday"],
    ["Write somedays", "Write somedays"],
    ["Write nonsomeday", "Write nonsomeday"],
    ["Ping @someday", "Ping @someday"],
    ["Tag pre-someday", "Tag pre-someday"],
    ["Kiedyś tam", "Kiedyś tam"],
    ["Buy milk #someday", "Buy milk #someday"],
    ["Fix /someday", "Fix /someday"],
  ])("%s keeps its title", (line, title) => {
    const r = parse(line);
    expect(r.someday).toBe(false);
    expect(r.title).toBe(title);
    expect(r.tokens.some((t) => t.kind === "someday")).toBe(false);
  });

  it("keeps a typed date and repeat alongside", () => {
    const dated = parse("Book a trip someday friday");
    expect(dated).toMatchObject({
      title: "Book a trip",
      someday: true,
      dueDate: "2026-12-18",
    });
    const before = parse("Book a trip friday someday");
    expect(before).toMatchObject({ title: "Book a trip", someday: true });
    const repeat = parse("Water the plants weekly someday");
    expect(repeat.someday).toBe(true);
    expect(repeat.recurrence).toEqual({ kind: "weekly", weekdays: [1] });
    expect(repeat.title).toBe("Water the plants");
  });

  it("finds the word only at the end", () => {
    expect(findSomedayWord("a someday")).toEqual({ start: 2, end: 9 });
    expect(findSomedayWord("someday a")).toBeNull();
    expect(findSomedayWord("a someday \u0001 ", "\u0001")).toEqual({
      start: 2,
      end: 9,
    });
    expect(findSomedayWord("a someday \u0001 ")).toBeNull();
  });
});

describe("someday: the monthly review", () => {
  it.each([
    ["2026-12-14", "2026-12-07"],
    ["2026-12-01", "2026-12-07"],
    ["2027-02-28", "2027-02-01"],
    ["2027-03-01", "2027-03-01"],
    ["2027-08-31", "2027-08-02"],
  ])("the first Monday of %s's month is %s", (date, monday) => {
    expect(firstMondayOfMonth(date)).toBe(monday);
  });

  it("falls on the first Monday only", () => {
    expect(isSomedayReviewDay("2026-12-07")).toBe(true);
    expect(isSomedayReviewDay("2026-12-14")).toBe(false);
    expect(isSomedayReviewDay("2027-03-01")).toBe(true);
  });

  it("counts the parked tasks", () => {
    expect(somedayReviewTitle(1)).toBe("1 task in Someday - worth a look?");
    expect(somedayReviewTitle(4)).toBe("4 tasks in Someday - worth a look?");
  });

  it("opens the Someday view when clicked", () => {
    expect(notificationPath({ kind: "someday_review", taskId: null })).toBe(
      "/someday",
    );
    expect(notificationPath({ kind: "daily_digest", taskId: null })).toBeNull();
    expect(notificationPath({ kind: "due", taskId: "t1" })).toBeNull();
  });
});
