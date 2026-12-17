import { openNodeDatabase } from "./node";
import { MIGRATIONS, migrate } from "./schema";
import { Store } from "./store";
import { makeTestStore } from "./testing";

let store: Store;

beforeEach(() => {
  store = makeTestStore().store;
});

const lastEvents = (n = 1) => store.history({ limit: n }).events;

describe("priority star", () => {
  it("adds a column that defaults to not starred", () => {
    const db = openNodeDatabase(":memory:");
    const before = MIGRATIONS.findIndex((m) => m.name === "task star");
    migrate(db, MIGRATIONS.slice(0, before));
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    db.run(
      "INSERT INTO tasks (id, project_id, title, due_date, created_at, updated_at) VALUES ('t', 'p', 'old', '2026-12-14', 'c', 'u')",
    );
    migrate(db);
    expect(db.get("SELECT starred FROM tasks WHERE id = 't'")).toEqual({
      starred: 0,
    });
  });

  it("is set on create and toggled on update, with history", () => {
    const plain = store.createTask({ title: "Plain" });
    expect(plain.starred).toBe(false);
    const task = store.createTask({ title: "Hot", starred: true });
    expect(task.starred).toBe(true);
    expect(store.taskView(task.id).starred).toBe(true);

    store.updateTask(task.id, { starred: false });
    expect(lastEvents()[0]).toMatchObject({
      kind: "task_unstarred",
      summary: "Unstarred",
      before: true,
      after: false,
    });
    store.updateTask(task.id, { starred: true });
    expect(lastEvents()[0]).toMatchObject({
      kind: "task_starred",
      summary: "Starred",
    });
    expect(store.getTask(task.id).task.starred).toBe(true);
    // Setting it again changes nothing.
    const count = store.history({ limit: 100 }).events.length;
    store.updateTask(task.id, { starred: true });
    expect(store.history({ limit: 100 }).events.length).toBe(count);
  });

  it("must be true or false", () => {
    expect(() =>
      store.createTask({ title: "x", starred: "yes" as unknown as boolean }),
    ).toThrow(/starred must be true or false/);
    const task = store.createTask({ title: "x" });
    expect(() =>
      store.updateTask(task.id, { starred: 1 as unknown as boolean }),
    ).toThrow(/starred must be true or false/);
  });

  it("can be undone from history", () => {
    const task = store.createTask({ title: "Hot" });
    store.updateTask(task.id, { starred: true });
    store.undoHistory(lastEvents()[0].id);
    expect(store.getTask(task.id).task.starred).toBe(false);
  });

  it("stars and unstars in bulk, returning the tasks that changed", () => {
    const a = store.createTask({ title: "A" });
    const b = store.createTask({ title: "B", starred: true });
    expect(
      store.bulk({ ids: [a.id, b.id], action: "star", starred: true }),
    ).toEqual([a.id]);
    expect(store.getTask(a.id).task.starred).toBe(true);
    expect(
      store.bulk({ ids: [a.id, b.id], action: "star", starred: false }),
    ).toEqual([a.id, b.id]);
    expect(store.listTasks({ starred: true })).toEqual([]);
    expect(() =>
      store.bulk({
        ids: [a.id],
        action: "star",
        starred: "x" as unknown as boolean,
      }),
    ).toThrow(/starred must be true or false/);
  });

  it("filters and sorts lists, and comes first in each agenda day", () => {
    const today = store.today();
    const a = store.createTask({
      title: "A",
      dueDate: today,
      dueTime: "09:00",
    });
    const b = store.createTask({
      title: "B",
      dueDate: today,
      dueTime: "17:00",
      starred: true,
    });
    const c = store.createTask({ title: "C", dueDate: "2026-12-20" });
    const d = store.createTask({
      title: "D",
      dueDate: "2026-12-30",
      starred: true,
    });
    const ids = (list: { id: string }[]) => list.map((x) => x.id);
    expect(ids(store.listTasks({ starred: true }))).toEqual([b.id, d.id]);
    expect(ids(store.listTasks({ starred: false }))).toEqual([a.id, c.id]);
    expect(ids(store.listTasks({}, "starred"))).toEqual([
      b.id,
      d.id,
      a.id,
      c.id,
    ]);
    expect(ids(store.agenda(7).dueToday)).toEqual([b.id, a.id]);
  });

  it("carries over to the next occurrence and through templates", () => {
    const task = store.createTask({
      title: "Weekly report",
      dueDate: "2026-12-14",
      recurrence: { kind: "weekly", weekdays: [1] },
      starred: true,
    });
    store.completeTask(task.id);
    const next = store.listTasks({ parentId: null })[0];
    expect(next.id).not.toBe(task.id);
    expect(next.starred).toBe(true);

    const p = store.createProject({ name: "P" });
    store.createTask({ title: "Ping", projectId: p.id, starred: true });
    store.createTask({ title: "Pong", projectId: p.id });
    const tpl = store.saveTemplateFromProject(p.id, {
      name: "T",
      anchorDate: "2026-12-14",
    });
    expect(tpl.stages[0].tasks[0]).toMatchObject({ starred: true });
    expect(tpl.stages[0].tasks[1]).not.toHaveProperty("starred");
    const res = store.createProjectFromTemplate(tpl.id, {
      anchorDate: "2027-01-04",
      name: "Q",
    });
    const made = store.listTasks({ projectId: res.projectId }, "manual");
    expect(made.map((x) => [x.title, x.starred])).toEqual([
      ["Ping", true],
      ["Pong", false],
    ]);
  });

  it("is read from a quick-add line", () => {
    const res = store.quickAdd({ line: "Fix crash ! tomorrow" });
    expect(res.task).toMatchObject({ title: "Fix crash", starred: true });
    expect(store.quickAdd({ line: "Wow! nice" }).task).toMatchObject({
      title: "Wow! nice",
      starred: false,
    });
  });

  it("goes into backups, and old backups restore without it", () => {
    const task = store.createTask({ title: "Hot", starred: true });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    expect(
      backup.data.tasks.find((r: { id: string }) => r.id === task.id).starred,
    ).toBe(true);
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.getTask(task.id).task.starred).toBe(true);

    for (const row of backup.data.tasks) delete row.starred;
    const old = makeTestStore().store;
    old.restoreBackup(backup);
    expect(old.getTask(task.id).task.starred).toBe(false);
  });
});
