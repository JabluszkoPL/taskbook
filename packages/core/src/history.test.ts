import { buildAgenda, isOverdue, matchesFilter, sortTasks } from "./agenda";
import { diffPerson, diffProject, diffStage, diffTask } from "./history";
import type { Person, Project, Task } from "./types";

const base: Task = {
  id: "t1",
  projectId: "p1",
  stageId: null,
  parentId: null,
  title: "Write brief",
  notes: "",
  draft: "",
  starred: false,
  status: "todo",
  waitingOn: null,
  waitingSince: null,
  someday: false,
  dueDate: "2026-12-01",
  dueTime: null,
  reminderAt: null,
  recurrence: null,
  sortOrder: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  completedAt: null,
};

const names = {
  projectName: (id: string) => ({ p1: "Alpha", p2: "Beta" })[id] ?? id,
  stageName: (id: string) => ({ s1: "Pre", s2: "Release" })[id] ?? id,
  taskTitle: (id: string) => (id === "t0" ? "Parent" : id),
};

const diff = (patch: Partial<Task>, from: Partial<Task> = {}) =>
  diffTask({ ...base, ...from }, { ...base, ...from, ...patch }, names);

describe("diffTask", () => {
  it("reports nothing for no change or a reorder", () => {
    expect(diff({})).toEqual([]);
    expect(diff({ sortOrder: 5, updatedAt: "x" })).toEqual([]);
  });

  it("renames", () => {
    expect(diff({ title: "Write spec" })).toEqual([
      {
        kind: "task_renamed",
        summary: 'Renamed from "Write brief" to "Write spec"',
        before: "Write brief",
        after: "Write spec",
      },
    ]);
  });

  it("tells completion, reopening and other status changes apart", () => {
    expect(diff({ status: "done" })[0]).toMatchObject({
      kind: "task_completed",
      summary: "Completed",
    });
    expect(diff({ status: "todo" }, { status: "done" })[0]).toMatchObject({
      kind: "task_reopened",
      summary: "Reopened (was done)",
    });
    expect(diff({ status: "waiting" })[0]).toMatchObject({
      kind: "status_changed",
      summary: "Status changed from todo to waiting",
    });
    expect(diff({ status: "cancelled" })[0].kind).toBe("status_changed");
  });

  it("describes due date changes from X to Y", () => {
    // Tasks had no date before every task needed one: old rows still read.
    const none = null as unknown as string;
    expect(diff({ dueDate: "2026-12-14" }, { dueDate: none })[0].summary).toBe(
      "Due date set to 2026-12-14",
    );
    expect(
      diff(
        { dueDate: "2026-12-15", dueTime: "15:00" },
        { dueDate: "2026-12-14" },
      )[0],
    ).toMatchObject({
      kind: "due_changed",
      summary: "Due date changed from 2026-12-14 to 2026-12-15 15:00",
      before: { dueDate: "2026-12-14", dueTime: null },
      after: { dueDate: "2026-12-15", dueTime: "15:00" },
    });
    expect(diff({ dueDate: none }, { dueDate: "2026-12-14" })[0].summary).toBe(
      "Due date removed (was 2026-12-14)",
    );
  });

  it("describes moves, reminders, recurrence, parent and notes", () => {
    expect(diff({ projectId: "p2" })[0].summary).toBe(
      'Moved from project "Alpha" to "Beta"',
    );
    expect(diff({ stageId: "s1" })[0].summary).toBe('Moved to stage "Pre"');
    expect(diff({ stageId: "s2" }, { stageId: "s1" })[0].summary).toBe(
      'Moved from stage "Pre" to "Release"',
    );
    expect(diff({ stageId: null }, { stageId: "s1" })[0].summary).toBe(
      'Removed from stage "Pre"',
    );
    expect(diff({ reminderAt: "2026-12-14T08:30" })[0].summary).toBe(
      "Reminder set for 2026-12-14 08:30",
    );
    expect(diff({ recurrence: { kind: "daily" } })[0].summary).toBe(
      "Repeat changed from none to Every day",
    );
    expect(diff({ parentId: "t0" })[0].summary).toBe(
      'Made a subtask of "Parent"',
    );
    expect(diff({ notes: "hi" })[0].summary).toBe("Notes added");
    expect(diff({ notes: "" }, { notes: "hi" })[0].summary).toBe(
      "Notes cleared",
    );
  });

  it("reports several changes at once", () => {
    expect(
      diff({ title: "x", dueDate: "2026-12-20", stageId: "s1" }).map(
        (c) => c.kind,
      ),
    ).toEqual(["task_renamed", "due_changed", "moved_stage"]);
  });
});

describe("diffProject / diffStage / diffPerson", () => {
  const project: Project = {
    id: "p1",
    name: "Alpha",
    color: "",
    emoji: "",
    description: "",
    status: "active",
    isInbox: false,
    sortOrder: 0,
    createdAt: "",
    updatedAt: "",
  };

  it("diffs projects", () => {
    expect(
      diffProject(project, {
        ...project,
        name: "Alpha 2",
        status: "archived",
      }).map((c) => c.summary),
    ).toEqual([
      'Name changed from "Alpha" to "Alpha 2"',
      "Status changed from active to archived",
    ]);
    expect(
      diffProject(project, { ...project, description: "long text" })[0].summary,
    ).toBe("Description changed");
    expect(diffProject(project, { ...project, sortOrder: 3 })).toEqual([]);
  });

  it("diffs stage dates with the stage's name", () => {
    const s0 = {
      id: "s",
      projectId: "p",
      name: "Beta",
      note: "",
      sortOrder: 0,
      startDate: null,
      endDate: "2026-12-20",
    };
    expect(
      diffStage(s0, { ...s0, startDate: "2026-12-01", endDate: null }),
    ).toEqual([
      {
        kind: "stage_changed",
        summary: 'Stage "Beta" start date set to 2026-12-01',
        before: { startDate: null },
        after: { startDate: "2026-12-01" },
      },
      {
        kind: "stage_changed",
        summary: 'Stage "Beta" end date cleared (was 2026-12-20)',
        before: { endDate: "2026-12-20" },
        after: { endDate: null },
      },
    ]);
    expect(diffStage(s0, { ...s0, endDate: "2026-12-24" })[0].summary).toBe(
      'Stage "Beta" end date changed from 2026-12-20 to 2026-12-24',
    );
    expect(diffStage(s0, { ...s0 })).toEqual([]);
  });

  it("diffs stages and people", () => {
    const s0 = {
      id: "s",
      projectId: "p",
      name: "A",
      note: "",
      sortOrder: 0,
      startDate: null,
      endDate: null,
    };
    expect(diffStage(s0, { ...s0, name: "B", sortOrder: 1 })).toHaveLength(1);
    const person: Person = {
      id: "u",
      name: "Jess",
      handle: "jess",
      slackHandle: "",
      email: "",
      note: "",
      createdAt: "",
      updatedAt: "",
    };
    expect(
      diffPerson(person, { ...person, email: "jess@example.com" })[0],
    ).toMatchObject({
      kind: "person_changed",
      summary: "Email changed from  to jess@example.com",
    });
  });
});

describe("agenda and filters", () => {
  const TODAY = "2026-12-14";
  const t = (id: string, patch: Partial<Task>): Task => ({
    ...base,
    dueDate: "2027-06-01",
    id,
    title: id,
    ...patch,
  });
  const tasks = [
    t("late", { dueDate: "2026-12-10" }),
    t("lateDone", { dueDate: "2026-12-10", status: "done" }),
    t("today2", { dueDate: TODAY, dueTime: "15:00" }),
    t("today1", { dueDate: TODAY, dueTime: "09:00" }),
    t("tomorrow", { dueDate: "2026-12-15" }),
    t("week", { dueDate: "2026-12-21" }),
    t("far", { dueDate: "2026-12-22" }),
    t("wait", { status: "waiting" }),
    t("later", {}),
  ];

  it("knows overdue", () => {
    expect(isOverdue(tasks[0], TODAY)).toBe(true);
    expect(isOverdue(tasks[1], TODAY)).toBe(false);
    expect(isOverdue(tasks[2], TODAY)).toBe(false);
  });

  it("builds the agenda", () => {
    const a = buildAgenda(tasks, TODAY, 7);
    expect(a.overdue.map((x) => x.id)).toEqual(["late"]);
    expect(a.dueToday.map((x) => x.id)).toEqual(["today1", "today2"]);
    expect(a.upcoming).toEqual([
      {
        date: "2026-12-15",
        tasks: [expect.objectContaining({ id: "tomorrow" })],
      },
      { date: "2026-12-21", tasks: [expect.objectContaining({ id: "week" })] },
    ]);
    expect(a.waiting.map((x) => x.id)).toEqual(["wait"]);
  });

  it("filters", () => {
    const ids = (
      f: Parameters<typeof matchesFilter>[2],
      people: string[] = [],
    ) =>
      tasks.filter((x) => matchesFilter(x, people, f, TODAY)).map((x) => x.id);
    expect(ids({ overdue: true })).toEqual(["late"]);
    expect(ids({ dueAfter: "2027-01-01" })).toEqual(["wait", "later"]);
    expect(ids({ dueAfter: "2026-12-15", dueBefore: "2026-12-21" })).toEqual([
      "tomorrow",
      "week",
    ]);
    expect(ids({ status: ["done"] })).toEqual(["lateDone"]);
    expect(ids({ includeDone: true }).length).toBe(9);
    expect(ids({ text: "TOMOR" })).toEqual(["tomorrow"]);
    expect(ids({ personId: "u1" }, ["u1"]).length).toBe(8);
    expect(ids({ personId: "u1" }, [])).toEqual([]);
  });

  it("sorts by due", () => {
    expect(sortTasks(tasks.slice(0, 5), "due").map((x) => x.id)).toEqual([
      "late",
      "lateDone",
      "today1",
      "today2",
      "tomorrow",
    ]);
    expect(
      sortTasks([t("b", {}), t("a", {})], "title").map((x) => x.id),
    ).toEqual(["a", "b"]);
    expect(
      sortTasks([t("u", {}), t("d", { dueDate: "2026-12-30" })], "due").map(
        (x) => x.id,
      ),
    ).toEqual(["d", "u"]);
  });
});
