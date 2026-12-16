import { openNodeDatabase } from "./node";
import { MIGRATIONS, SCHEMA_VERSION, migrate } from "./schema";
import { StoreError } from "./context";
import type { Store } from "./store";
import { makeTestStore, TEST_NOW, type TestStore } from "./testing";

let t: TestStore;
let store: Store;
let maya: string;
let jess: string;

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
  maya = store.createPerson({ name: "Maya" }).id;
  jess = store.createPerson({ name: "Jess" }).id;
});

const events = (taskId: string, limit = 20) =>
  store.history({ taskId, limit }).events;
const lastWaitingChange = (taskId: string) =>
  events(taskId).find((e) => e.kind === "waiting_on_changed")!;

describe("waiting on: migration", () => {
  it("upgrades a version 4 database: waiting tasks count from their last change", () => {
    const db = openNodeDatabase(":memory:");
    migrate(db, MIGRATIONS.slice(0, 4));
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    for (const [id, status] of [
      ["a", "waiting"],
      ["b", "todo"],
    ]) {
      db.run(
        "INSERT INTO tasks (id, project_id, title, status, due_date, created_at, updated_at) VALUES (?, 'p', 'T', ?, '2026-12-14', 'c', '2026-12-10T08:00:00.000Z')",
        [id, status],
      );
    }
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(6);
    expect(
      db.all("SELECT id, waiting_on, waiting_since FROM tasks ORDER BY id"),
    ).toEqual([
      { id: "a", waiting_on: null, waiting_since: "2026-12-10T08:00:00.000Z" },
      { id: "b", waiting_on: null, waiting_since: null },
    ]);
  });
});

describe("waiting on: rules", () => {
  it("setting a person makes the task waiting, links them and logs it", () => {
    const task = store.createTask({ title: "Get the build" });
    const after = store.updateTask(task.id, { waitingOn: maya });
    expect(after).toMatchObject({
      status: "waiting",
      waitingOn: maya,
      waitingSince: TEST_NOW,
    });
    expect(after.personIds).toEqual([maya]);
    const kinds = events(task.id).map((e) => e.kind);
    expect(kinds).toContain("status_changed");
    expect(kinds).toContain("person_added");
    const changed = events(task.id).find(
      (e) => e.kind === "waiting_on_changed",
    )!;
    expect(changed).toMatchObject({
      summary: "Waiting on @maya",
      before: null,
      after: maya,
    });
  });

  it("changing the person keeps the start; leaving waiting clears both", () => {
    const task = store.createTask({ title: "Get the build" });
    store.updateTask(task.id, { waitingOn: maya });
    t.setNow("2026-12-16T09:00:00.000Z");
    const moved = store.updateTask(task.id, { waitingOn: jess });
    expect(moved).toMatchObject({ waitingOn: jess, waitingSince: TEST_NOW });
    expect(lastWaitingChange(task.id).summary).toBe(
      "Waiting on @jess instead of @maya",
    );
    const done = store.completeTask(task.id);
    expect(done).toMatchObject({
      status: "done",
      waitingOn: null,
      waitingSince: null,
    });
  });

  it("allows waiting without a person, and clearing the person keeps waiting", () => {
    const task = store.createTask({ title: "Hear back", status: "waiting" });
    expect(task).toMatchObject({ waitingOn: null, waitingSince: TEST_NOW });
    store.updateTask(task.id, { waitingOn: maya });
    const cleared = store.updateTask(task.id, { waitingOn: null });
    expect(cleared).toMatchObject({
      status: "waiting",
      waitingOn: null,
      waitingSince: TEST_NOW,
    });
  });

  it("creates a task already waiting on someone", () => {
    const task = store.createTask({ title: "Contract", waitingOn: maya });
    expect(task).toMatchObject({ status: "waiting", waitingOn: maya });
    expect(task.personIds).toEqual([maya]);
  });

  it("refuses an unknown person and a status that contradicts the person", () => {
    const task = store.createTask({ title: "x" });
    expect(() => store.updateTask(task.id, { waitingOn: "nobody" })).toThrow(
      StoreError,
    );
    expect(() =>
      store.updateTask(task.id, { waitingOn: maya, status: "doing" }),
    ).toThrow(/status waiting/);
    expect(store.taskView(task.id).status).toBe("todo");
  });

  it("removing the person from the task, or deleting them, clears it", () => {
    const a = store.createTask({ title: "a", waitingOn: maya });
    store.removePerson(a.id, maya);
    expect(store.taskView(a.id)).toMatchObject({
      status: "waiting",
      waitingOn: null,
      personIds: [],
    });
    const b = store.createTask({ title: "b", waitingOn: jess });
    store.deletePerson(jess);
    expect(store.taskView(b.id)).toMatchObject({
      status: "waiting",
      waitingOn: null,
    });
    expect(events(b.id).map((e) => e.summary)).toContain(
      "No longer waiting on @jess (person deleted)",
    );
  });

  it("undoes a change of person", () => {
    const task = store.createTask({ title: "x", waitingOn: maya });
    store.updateTask(task.id, { waitingOn: jess });
    store.undoHistory(lastWaitingChange(task.id).id);
    expect(store.taskView(task.id).waitingOn).toBe(maya);
  });

  it("lists, filters and shows them on the person", () => {
    const a = store.createTask({ title: "a", waitingOn: maya });
    store.createTask({ title: "b", waitingOn: jess });
    const c = store.createTask({ title: "c", handles: ["maya"] });
    expect(store.listTasks({ waitingOn: maya }).map((x) => x.id)).toEqual([
      a.id,
    ]);
    const detail = store.getPerson(maya);
    expect(detail.waitingOn.map((x) => x.id)).toEqual([a.id]);
    expect(detail.openTasks.map((x) => x.id).sort()).toEqual(
      [a.id, c.id].sort(),
    );
    expect(
      store
        .agenda()
        .waiting.map((x) => x.title)
        .sort(),
    ).toEqual(["a", "b"]);
  });
});

describe("nudge", () => {
  it("comments and moves the follow-up two working days", () => {
    // Thursday: two working days on is Monday.
    t.setNow("2026-12-17T09:00:00.000Z");
    const task = store.createTask({
      title: "Ping vendor",
      waitingOn: maya,
      dueDate: "2026-12-15",
    });
    const nudged = store.nudgeTask(task.id);
    expect(nudged.dueDate).toBe("2026-12-21");
    expect(nudged.commentCount).toBe(1);
    expect(store.getTask(task.id).comments[0].text).toBe("Nudged");
    expect(nudged).toMatchObject({ status: "waiting", waitingOn: maya });
    const kinds = events(task.id, 2).map((e) => e.kind);
    expect(kinds).toEqual(["due_changed", "comment_added"]);
  });

  it("refuses a task that is not waiting, writing nothing", () => {
    const task = store.createTask({ title: "x" });
    expect(() => store.nudgeTask(task.id)).toThrow(/waiting/);
    expect(store.getTask(task.id).comments).toEqual([]);
  });
});

describe("waiting on: backup", () => {
  it("round-trips the fields", () => {
    const task = store.createTask({ title: "x", waitingOn: maya });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.taskView(task.id)).toMatchObject({
      waitingOn: maya,
      waitingSince: TEST_NOW,
    });
  });

  it("restores a backup made before waiting on", () => {
    const task = store.createTask({ title: "x", status: "waiting" });
    const todo = store.createTask({ title: "y" });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    for (const row of backup.data.tasks) {
      delete row.waitingOn;
      delete row.waitingSince;
    }
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.taskView(task.id)).toMatchObject({
      waitingOn: null,
      waitingSince: task.updatedAt,
    });
    expect(other.taskView(todo.id).waitingSince).toBeNull();
  });

  it("drops a person the backup does not have", () => {
    const task = store.createTask({ title: "x", waitingOn: maya });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    backup.data.people = backup.data.people.filter(
      (p: { id: string }) => p.id !== maya,
    );
    backup.data.taskPeople = [];
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.taskView(task.id).waitingOn).toBeNull();
  });
});
