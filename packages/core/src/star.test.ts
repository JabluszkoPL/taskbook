import {
  buildAgenda,
  compareStarredThenDue,
  matchesFilter,
  sortTasks,
} from "./agenda";
import { diffTask, undoPlan } from "./history";
import {
  instantiateTemplate,
  templateFromProject,
  validateTemplateStages,
} from "./templates";
import type { HistoryEvent, Task } from "./types";

const TODAY = "2026-12-14";

const base: Task = {
  id: "t",
  projectId: "p1",
  stageId: null,
  parentId: null,
  title: "Task",
  notes: "",
  draft: "",
  starred: false,
  status: "todo",
  waitingOn: null,
  waitingSince: null,
  someday: false,
  dueDate: TODAY,
  dueTime: null,
  reminderAt: null,
  recurrence: null,
  sortOrder: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  completedAt: null,
};
const t = (id: string, patch: Partial<Task> = {}): Task => ({
  ...base,
  id,
  title: id,
  ...patch,
});
const ids = (list: readonly Task[]) => list.map((x) => x.id);

describe("priority star: agenda order", () => {
  it("puts starred tasks first within each day, keeping the due order", () => {
    const tasks = [
      t("late-old", { dueDate: "2026-12-01" }),
      t("late-star", { dueDate: "2026-12-10", starred: true }),
      t("today-9", { dueTime: "09:00" }),
      t("today-star-15", { dueTime: "15:00", starred: true }),
      t("today-star-10", { dueTime: "10:00", starred: true }),
      t("tomorrow", { dueDate: "2026-12-15" }),
      t("tomorrow-star", { dueDate: "2026-12-15", starred: true }),
      t("friday", { dueDate: "2026-12-18" }),
    ];
    const a = buildAgenda(tasks, TODAY, 7);
    expect(ids(a.overdue)).toEqual(["late-star", "late-old"]);
    expect(ids(a.dueToday)).toEqual([
      "today-star-10",
      "today-star-15",
      "today-9",
    ]);
    expect(a.upcoming.map((d) => [d.date, ids(d.tasks)])).toEqual([
      ["2026-12-15", ["tomorrow-star", "tomorrow"]],
      ["2026-12-18", ["friday"]],
    ]);
  });
});

describe("priority star: filter and sort", () => {
  const tasks = [
    t("a", { dueDate: "2026-12-20" }),
    t("b", { dueDate: "2026-12-22", starred: true }),
    t("c", { dueDate: "2026-12-16" }),
    t("d", { dueDate: "2026-12-18", starred: true }),
  ];

  it("filters starred and unstarred", () => {
    const by = (starred: boolean) =>
      ids(tasks.filter((x) => matchesFilter(x, [], { starred }, TODAY)));
    expect(by(true)).toEqual(["b", "d"]);
    expect(by(false)).toEqual(["a", "c"]);
  });

  it("sorts starred first, then by due", () => {
    expect(ids(sortTasks(tasks, "starred"))).toEqual(["d", "b", "c", "a"]);
    expect(ids([...tasks].sort(compareStarredThenDue))).toEqual([
      "d",
      "b",
      "c",
      "a",
    ]);
    expect(ids(sortTasks(tasks, "due"))).toEqual(["c", "d", "a", "b"]);
  });
});

describe("priority star: history", () => {
  const names = {
    projectName: (id: string) => id,
    stageName: (id: string) => id,
  };

  it("records starred and unstarred", () => {
    expect(diffTask(base, { ...base, starred: true }, names)).toEqual([
      {
        kind: "task_starred",
        summary: "Starred",
        before: false,
        after: true,
      },
    ]);
    expect(
      diffTask({ ...base, starred: true }, base, names).map((c) => c.kind),
    ).toEqual(["task_unstarred"]);
    expect(diffTask(base, { ...base }, names)).toEqual([]);
  });

  it("can be undone", () => {
    const event: HistoryEvent = {
      id: "h1",
      seq: 1,
      at: "2026-12-14T10:00:00.000Z",
      actor: "user",
      kind: "task_starred",
      entity: "task",
      entityId: "t1",
      projectId: "p1",
      taskId: "t1",
      summary: "Starred",
      before: false,
      after: true,
    };
    expect(undoPlan(event)).toEqual({
      entity: "task",
      id: "t1",
      patch: { starred: false },
      expect: { starred: true },
    });
  });
});

describe("priority star: templates", () => {
  it("carries the star through save and apply", () => {
    const tpl = templateFromProject({
      name: "T",
      kind: "project",
      anchor: TODAY,
      stages: [
        {
          name: "S",
          note: "",
          tasks: [
            {
              title: "Hot",
              notes: "",
              starred: true,
              dueDate: TODAY,
              dueTime: null,
              people: [],
              attachments: [],
            },
            {
              title: "Calm",
              notes: "",
              dueDate: TODAY,
              dueTime: null,
              people: [],
              attachments: [],
            },
          ],
        },
      ],
    });
    expect(tpl.stages[0]!.tasks[0]).toMatchObject({ starred: true });
    expect(tpl.stages[0]!.tasks[1]).not.toHaveProperty("starred");
    const planned = instantiateTemplate(tpl, "2027-01-04");
    expect(planned[0]!.tasks.map((x) => x.starred)).toEqual([true, false]);
  });

  it("refuses a star that is not true or false", () => {
    expect(
      validateTemplateStages([
        { name: "S", tasks: [{ title: "x", starred: "yes" as never }] },
      ]),
    ).toMatch(/starred must be true or false/);
  });
});
