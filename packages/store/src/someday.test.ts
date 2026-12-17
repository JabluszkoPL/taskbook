import { openNodeDatabase } from "./node";
import { MIGRATIONS, SCHEMA_VERSION, migrate } from "./schema";
import type { Store } from "./store";
import { makeTestStore, type TestStore } from "./testing";

let t: TestStore;
let store: Store;
let alpha: string;
let beta: string;

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
  const p = store.createProject({ name: "Alpha", stages: ["Beta"] });
  alpha = p.id;
  beta = p.stages[0].id;
});

const events = (taskId: string) =>
  store.history({ taskId, limit: 50 }).events.map((e) => e.kind);

describe("someday: migration", () => {
  it("upgrades a version 10 database with nothing parked", () => {
    const db = openNodeDatabase(":memory:");
    migrate(db, MIGRATIONS.slice(0, 10));
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    db.run(
      "INSERT INTO tasks (id, project_id, title, status, due_date, created_at, updated_at) VALUES ('a', 'p', 'T', 'todo', '2026-12-14', 'c', 'u')",
    );
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(db.all("SELECT id, someday FROM tasks")).toEqual([
      { id: "a", someday: 0 },
    ]);
  });
});

describe("someday: parking and scheduling", () => {
  it("parks a task with its date and logs it", () => {
    const task = store.createTask({ title: "Learn the piano" });
    const parked = store.updateTask(task.id, { someday: true });
    expect(parked).toMatchObject({ someday: true, dueDate: "2026-12-14" });
    expect(events(task.id)[0]).toBe("moved_to_someday");
  });

  it("creates a parked task, and refuses a non-boolean", () => {
    const task = store.createTask({ title: "Read a book", someday: true });
    expect(task.someday).toBe(true);
    expect(() =>
      store.createTask({ title: "x", someday: "yes" as never }),
    ).toThrow("someday must be true or false.");
  });

  it("any due date change brings it back", () => {
    const task = store.createTask({ title: "Read a book", someday: true });
    const back = store.updateTask(task.id, { dueDate: "2026-12-20" });
    expect(back).toMatchObject({ someday: false, dueDate: "2026-12-20" });
    // Newest first.
    expect(events(task.id).slice(0, 2)).toEqual([
      "due_changed",
      "task_scheduled",
    ]);
    const again = store.updateTask(task.id, { someday: true });
    const postponed = store.postponeTask(again.id, { days: 1 });
    expect(postponed.someday).toBe(false);
  });

  it("keeps it parked when a new date comes with someday: true", () => {
    const task = store.createTask({ title: "Read a book" });
    const parked = store.updateTask(task.id, {
      someday: true,
      dueDate: "2027-01-10",
    });
    expect(parked).toMatchObject({ someday: true, dueDate: "2027-01-10" });
  });

  it("other edits leave it parked", () => {
    const task = store.createTask({ title: "Read a book", someday: true });
    const renamed = store.updateTask(task.id, {
      title: "Read two books",
      dueDate: task.dueDate,
    });
    expect(renamed.someday).toBe(true);
  });

  it("takes the open subtasks along, and brings them back none due before it", () => {
    const parent = store.createTask({
      title: "Plan the offsite",
      dueDate: "2026-12-10",
    });
    const early = store.createTask({
      title: "Book a room",
      parentId: parent.id,
      dueDate: "2026-12-09",
    });
    const late = store.createTask({
      title: "Send the agenda",
      parentId: parent.id,
      dueDate: "2027-02-01",
    });
    const done = store.createTask({
      title: "Ask around",
      parentId: parent.id,
      status: "done",
    });
    store.updateTask(parent.id, { someday: true });
    expect(store.getTask(early.id).task.someday).toBe(true);
    expect(store.getTask(late.id).task.someday).toBe(true);
    expect(store.getTask(done.id).task.someday).toBe(false);
    // A new subtask of a parked task is parked too.
    const added = store.createTask({
      title: "Order food",
      parentId: parent.id,
    });
    expect(added.someday).toBe(true);

    store.updateTask(parent.id, { dueDate: "2027-01-15", someday: false });
    expect(store.getTask(early.id).task).toMatchObject({
      someday: false,
      dueDate: "2027-01-15",
    });
    expect(store.getTask(late.id).task).toMatchObject({
      someday: false,
      dueDate: "2027-02-01",
    });
  });

  it("is undone from history", () => {
    const task = store.createTask({ title: "Read a book" });
    store.updateTask(task.id, { someday: true });
    const event = store
      .history({ taskId: task.id })
      .events.find((e) => e.kind === "moved_to_someday")!;
    store.undoHistory(event.id);
    expect(store.getTask(task.id).task.someday).toBe(false);
  });

  it("bulk parks and schedules", () => {
    const a = store.createTask({ title: "A" });
    const b = store.createTask({ title: "B" });
    store.bulk({ ids: [a.id, b.id], action: "someday" });
    expect(store.listTasks({ someday: true }).map((x) => x.id)).toEqual([
      a.id,
      b.id,
    ]);
    store.bulk({
      ids: [a.id, b.id],
      action: "schedule",
      dueDate: "2026-12-16",
    });
    expect(store.listTasks({ someday: true })).toEqual([]);
    expect(store.getTask(a.id).task.dueDate).toBe("2026-12-16");
    expect(() =>
      store.bulk({ ids: [a.id], action: "schedule", dueDate: "soon" }),
    ).toThrow("dueDate must be a date");
  });

  it("quick add parks a line ending in someday", () => {
    const res = store.quickAdd({ line: "Learn the piano someday #alpha" });
    expect(res.task).toMatchObject({
      title: "Learn the piano",
      projectId: alpha,
      someday: true,
    });
    const kept = store.quickAdd({ line: "Someday report" });
    expect(kept.task).toMatchObject({
      title: "Someday report",
      someday: false,
    });
  });
});

describe("someday: left out of what is due", () => {
  it("leaves the agenda, project counts, next deadline and stage spans", () => {
    const parked = store.createTask({
      title: "Overdue but parked",
      projectId: alpha,
      stageId: beta,
      dueDate: "2026-12-01",
      someday: true,
    });
    store.createTask({
      title: "Parked today",
      projectId: alpha,
      stageId: beta,
      someday: true,
    });
    const real = store.createTask({
      title: "Due friday",
      projectId: alpha,
      stageId: beta,
      dueDate: "2026-12-18",
    });

    const agenda = store.agenda(7);
    expect(agenda.overdue).toEqual([]);
    expect(agenda.dueToday).toEqual([]);
    expect(agenda.upcoming.flatMap((d) => d.tasks.map((x) => x.id))).toEqual([
      real.id,
    ]);

    const project = store.getProject(alpha);
    expect(project.counts).toMatchObject({
      open: 3,
      overdue: 0,
      dueToday: 0,
      someday: 2,
    });
    expect(project.nextDue?.taskId).toBe(real.id);
    expect(store.stageSpans(alpha)[0].span).toMatchObject({
      start: "2026-12-18",
      end: "2026-12-18",
    });
    expect(store.listTasks({ overdue: true })).toEqual([]);
    expect(store.listTasks({ someday: true }).length).toBe(2);
    expect(store.listTasks({ someday: false }).map((x) => x.id)).toEqual([
      real.id,
    ]);
    expect(store.somedayCount()).toBe(2);
    expect(store.openTasks().map((x) => x.id)).toEqual([real.id]);
    expect(store.getTask(parked.id).task.someday).toBe(true);
  });

  it("does not catch up a parked repeating task", () => {
    const task = store.createTask({
      title: "Water the plants",
      dueDate: "2026-12-01",
      recurrence: { kind: "daily" },
      someday: true,
    });
    expect(store.catchUpRecurring()).toEqual([]);
    expect(store.getTask(task.id).task.dueDate).toBe("2026-12-01");
  });

  it("does not park the next occurrence of a repeating task", () => {
    const task = store.createTask({
      title: "Water the plants",
      recurrence: { kind: "daily" },
      someday: true,
    });
    store.completeTask(task.id);
    const next = store
      .listTasks({ text: "Water the plants" })
      .find((x) => x.id !== task.id)!;
    expect(next.someday).toBe(false);
  });
});

describe("someday: review fixes", () => {
  it("a parked overdue task does not block All Clear", () => {
    store.createTask({
      title: "Parked",
      projectId: alpha,
      dueDate: "2026-12-01",
      someday: true,
    });
    const tasks = [1, 2, 3].map((n) =>
      store.createTask({ title: `T${n}`, projectId: alpha }),
    );
    for (const x of tasks) store.completeTask(x.id);
    const unlocked = store
      .achievements()
      .achievements.filter((a) => a.unlockedAt)
      .map((a) => a.id);
    expect(unlocked).toContain("all-clear");
  });

  it("counts a subtask parked with its parent once, with the parent", () => {
    const parent = store.createTask({ title: "Plan a trip", someday: true });
    store.createTask({ title: "Book flights", parentId: parent.id });
    store.createTask({ title: "Pack", parentId: parent.id });
    const live = store.createTask({ title: "Live parent" });
    store.createTask({
      title: "Parked alone",
      parentId: live.id,
      someday: true,
    });
    expect(store.somedayCount()).toBe(2);
  });

  it("bulk parks only open tasks and returns those it parked", () => {
    const open = store.createTask({ title: "Open" });
    const done = store.createTask({ title: "Done", status: "done" });
    expect(store.bulk({ ids: [open.id, done.id], action: "someday" })).toEqual([
      open.id,
    ]);
    expect(store.getTask(done.id).task.someday).toBe(false);
  });

  it("parks an open task made a subtask of a parked task", () => {
    const parent = store.createTask({ title: "Parked", someday: true });
    const child = store.createTask({ title: "Child" });
    expect(store.updateTask(child.id, { parentId: parent.id }).someday).toBe(
      true,
    );
  });
});

describe("someday: backups", () => {
  it("keeps the flag, and reads an older backup as not parked", () => {
    const task = store.createTask({ title: "Learn the piano", someday: true });
    const file = store.exportBackup("test");
    expect(file.data.tasks.find((x) => x.id === task.id)?.someday).toBe(true);

    const other = makeTestStore().store;
    other.restoreBackup(file);
    expect(other.getTask(task.id).task.someday).toBe(true);

    const old = structuredClone(file);
    for (const x of old.data.tasks) delete (x as { someday?: boolean }).someday;
    other.restoreBackup(old);
    expect(other.getTask(task.id).task.someday).toBe(false);
  });
});
