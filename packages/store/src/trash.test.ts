import type { ChangeEvent } from "@taskbook/contracts";
import { openNodeDatabase } from "./node";
import { MIGRATIONS, SCHEMA_VERSION, migrate } from "./schema";
import type { Store } from "./store";
import { makeTestStore, type TestStore } from "./testing";

let t: TestStore;
let store: Store;

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
});

const make = (title: string, extra = {}) =>
  store.createTask({ title, ...extra }).id;
const kinds = (taskId: string) =>
  store.history({ taskId }).events.map((e) => e.kind);
const trashIds = () => store.trash().items.map((i) => i.task.id);

describe("trash: migration", () => {
  it("adds deleted_at to an older database, its tasks live", () => {
    const db = openNodeDatabase(":memory:");
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version < 9),
    );
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    db.run(
      "INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('t', 'p', 'old', 'c', 'u')",
    );
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(db.get("SELECT deleted_at FROM tasks WHERE id = 't'")).toEqual({
      deleted_at: null,
    });
  });
});

describe("moving to the trash", () => {
  it("hides the task and its subtasks everywhere, keeping the rows", () => {
    const project = store.createProject({ name: "Alpha", stages: ["Beta"] });
    const stageId = project.stages[0].id;
    const a = make("Ship it", {
      projectId: project.id,
      stageId,
      dueDate: "2026-12-10",
      handles: ["maya"],
    });
    const sub = make("Sub", { parentId: a });
    const keep = make("Keep", { projectId: project.id, stageId });
    store.deleteTask(a);

    expect(store.listTasks({ includeDone: true }).map((x) => x.id)).toEqual([
      keep,
    ]);
    expect(() => store.getTask(a)).toThrow(/No task/);
    expect(() => store.getTask(sub)).toThrow(/No task/);
    expect(store.search("ship").tasks).toEqual([]);
    expect(store.agenda().overdue).toEqual([]);
    expect(store.getProject(project.id).counts).toMatchObject({
      total: 1,
      open: 1,
      overdue: 0,
    });
    expect(store.listPeople()[0].openTaskCount).toBe(0);
    // Only "Keep" (due today) dates the stage now.
    expect(store.stageSpans(project.id)[0].span).toMatchObject({
      start: "2026-12-14",
      end: "2026-12-14",
    });
    expect(store.openTasks().map((x) => x.id)).toEqual([keep]);
    expect(store.scheduleTimes().has(a)).toBe(false);
    expect(
      store.db.get(
        "SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NOT NULL",
      ),
    ).toEqual({ n: 2 });
    expect(kinds(a)[0]).toBe("task_trashed");
    expect(store.history({ taskId: a, limit: 1 }).events[0].summary).toBe(
      'Moved "Ship it" to the trash',
    );
    expect(store.history({ taskId: sub, limit: 1 }).events[0].summary).toBe(
      'Moved "Sub" to the trash with "Ship it"',
    );
  });

  it("refuses edits to a trashed task", () => {
    const a = make("x");
    store.deleteTask(a);
    expect(() => store.updateTask(a, { title: "y" })).toThrow(/No task/);
    expect(() => store.completeTask(a)).toThrow(/No task/);
    expect(() => store.deleteTask(a)).toThrow(/No task/);
    expect(() => make("child", { parentId: a })).toThrow(/No parent task/);
  });

  it("a repeating task in the trash makes no next occurrence", () => {
    const a = make("Weekly", { recurrence: { kind: "weekly", weekdays: [1] } });
    store.deleteTask(a);
    expect(store.listTasks({ includeDone: true })).toEqual([]);
    expect(
      store.db.get("SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL"),
    ).toEqual({ n: 0 });
    // Nor does catching up move it.
    t.setNow("2026-12-30T09:00:00.000Z");
    expect(store.catchUpRecurring()).toEqual([]);
  });

  it("a trashed blocker blocks nothing; restoring it brings the link back", () => {
    const a = make("A");
    const b = make("B");
    store.addBlocker(a, b);
    store.deleteTask(b);
    expect(store.taskView(a).openBlockers).toEqual([]);
    expect(store.getTask(a).blockedBy).toEqual([]);
    expect(store.listTasks({ blocked: true })).toEqual([]);
    store.restoreTask(b);
    expect(store.taskView(a).openBlockers.map((r) => r.id)).toEqual([b]);
    expect(store.getTask(b).blocking.map((r) => r.id)).toEqual([a]);
  });

  it("bulk delete trashes too, subtasks with their parent", () => {
    const a = make("a");
    const sub = make("sub", { parentId: a });
    const b = make("b");
    // The subtask goes with its parent, whatever the order.
    expect(store.bulk({ ids: [sub, a, b], action: "delete" })).toEqual([a, b]);
    expect(trashIds().sort()).toEqual([a, b].sort());
    expect(store.trash().items.find((i) => i.task.id === a)?.subtaskCount).toBe(
      1,
    );
  });

  it("subtask counts leave trashed subtasks out", () => {
    const a = make("a");
    const s1 = make("s1", { parentId: a });
    make("s2", { parentId: a });
    store.deleteTask(s1);
    expect(store.taskView(a)).toMatchObject({ subtaskCount: 1 });
    expect(store.getTask(a).subtasks.map((s) => s.title)).toEqual(["s2"]);
  });

  it("a trashed open task stands in the way of no badge", () => {
    const ids = ["a", "b", "c"].map((x) => make(x));
    store.deleteTask(make("left behind"));
    for (const id of ids) store.completeTask(id);
    const unlocked = store
      .achievements()
      .achievements.filter((x) => x.unlockedAt)
      .map((x) => x.id);
    expect(unlocked).toEqual(
      expect.arrayContaining(["all-clear", "inbox-zero"]),
    );
  });

  it("broadcasts a tasks change", () => {
    const a = make("a");
    const events: ChangeEvent[] = [];
    store.onChange((e) => events.push(e));
    store.deleteTask(a);
    expect(events[0]).toMatchObject({
      entities: expect.arrayContaining(["tasks", "projects", "history"]),
      taskIds: [a],
    });
  });
});

describe("the trash list", () => {
  it("lists entries newest first, with subtasks folded into their parent", () => {
    const a = make("a");
    make("a1", { parentId: a });
    make("a2", { parentId: a });
    const b = make("b");
    const bsub = make("b1", { parentId: b });
    store.deleteTask(a);
    t.setNow("2026-12-14T10:00:00.000Z");
    store.deleteTask(bsub);
    const { items, retentionDays } = store.trash();
    expect(retentionDays).toBe(30);
    expect(
      items.map((i) => [
        i.task.title,
        i.subtaskCount,
        i.parentTitle,
        i.deletedAt,
        i.daysLeft,
      ]),
    ).toEqual([
      ["b1", 0, "b", "2026-12-14T10:00:00.000Z", 30],
      ["a", 2, null, "2026-12-14T09:00:00.000Z", 30],
    ]);
  });
});

describe("restore", () => {
  it("brings the task back with its subtasks in the trash", () => {
    const a = make("a", { handles: ["maya"] });
    const early = make("early", { parentId: a });
    make("with", { parentId: a });
    store.deleteTask(early);
    t.setNow("2026-12-14T10:00:00.000Z");
    store.deleteTask(a);
    // The one trashed before is folded into its parent's entry.
    expect(store.trash().items.map((i) => [i.task.id, i.subtaskCount])).toEqual(
      [[a, 2]],
    );
    const back = store.restoreTask(a);
    expect(back).toMatchObject({ id: a, subtaskCount: 2 });
    expect(back.personIds).toHaveLength(1);
    expect(store.getTask(a).subtasks.map((s) => s.title)).toEqual([
      "early",
      "with",
    ]);
    expect(trashIds()).toEqual([]);
    expect(kinds(a)[0]).toBe("task_restored");
    expect(store.history({ taskId: a, limit: 1 }).events[0].summary).toBe(
      'Restored "a" from the trash',
    );
  });

  it("puts a subtask back under its parent, wherever the parent went", () => {
    const alpha = store.createProject({ name: "Alpha" });
    const a = make("a");
    const sub = make("sub", { parentId: a });
    store.deleteTask(sub);
    store.moveTask(a, { projectId: alpha.id });
    store.restoreTask(sub);
    expect(store.taskView(sub)).toMatchObject({
      projectId: alpha.id,
      parentId: a,
    });
  });

  it("restores a subtask as a task of its own when its parent became a subtask", () => {
    const alpha = store.createProject({ name: "Alpha" });
    const p = make("P");
    const s = make("S", { parentId: p });
    const q = make("Q", { projectId: alpha.id });
    store.deleteTask(s);
    // P has no live subtasks now, so it may become one.
    store.updateTask(p, { parentId: q });
    store.restoreTask(s);
    expect(store.taskView(s)).toMatchObject({
      parentId: null,
      projectId: alpha.id,
    });
    expect(store.history({ taskId: s, limit: 1 }).events[0].summary).toBe(
      'Restored "S" from the trash as a task of its own: "P" is a subtask now',
    );
    // Nothing two levels deep: deleting Q forever logs each task it takes.
    store.deleteTask(q);
    expect(store.deleteTaskForever(q)).toBe(2);
    expect(store.listTasks().map((x) => x.id)).toEqual([s]);
  });

  it("leaves a trashed subtask's own trashed subtasks behind, as entries", () => {
    const p = make("P");
    const s = make("S", { parentId: p });
    const q = make("Q");
    store.deleteTask(s);
    store.updateTask(p, { parentId: q });
    store.deleteTask(p);
    // P is an entry under live Q; S waits under it.
    expect(
      store.trash().items.map((i) => [i.task.title, i.subtaskCount]),
    ).toEqual([["P", 0]]);
    store.restoreTask(p);
    expect(store.taskView(p).parentId).toBe(q);
    expect(store.trash().items.map((i) => i.task.title)).toEqual(["S"]);
    store.restoreTask(s);
    expect(store.taskView(s).parentId).toBeNull();
  });

  it("deletes forever everything under a task, two levels included", () => {
    const p = make("P");
    const s = make("S", { parentId: p });
    const q = make("Q");
    store.deleteTask(s);
    store.updateTask(p, { parentId: q });
    store.deleteTask(q);
    expect(store.deleteTaskForever(q)).toBe(3);
    for (const id of [q, p, s])
      expect(store.history({ taskId: id, limit: 1 }).events[0].kind).toBe(
        "task_deleted",
      );
    expect(store.db.get("SELECT COUNT(*) AS n FROM tasks")).toEqual({ n: 0 });
  });

  it("refuses a subtask whose parent is in the trash, and a live task", () => {
    const a = make("Parent");
    const sub = make("sub", { parentId: a });
    store.deleteTask(a);
    expect(() => store.restoreTask(sub)).toThrow(
      /subtask of "Parent", which is in the trash too/,
    );
    expect(() => store.restoreTask(make("live"))).toThrow(/not in the trash/);
    expect(() => store.restoreTask("nope")).toThrow(/No task in the trash/);
  });
});

describe("delete forever", () => {
  it("deletes a trashed task and its subtasks for good", () => {
    const a = make("a");
    make("sub", { parentId: a });
    store.deleteTask(a);
    expect(store.deleteTaskForever(a)).toBe(2);
    expect(store.trash().items).toEqual([]);
    expect(store.db.get("SELECT COUNT(*) AS n FROM tasks")).toEqual({ n: 0 });
    expect(store.history({ taskId: a, limit: 1 }).events[0]).toMatchObject({
      kind: "task_deleted",
      summary: 'Deleted "a" forever',
    });
  });

  it("only takes tasks that are in the trash", () => {
    const a = make("a");
    expect(() => store.deleteTaskForever(a)).toThrow(/not in the trash/);
    expect(store.listTasks()).toHaveLength(1);
  });

  it("empties the trash", () => {
    const a = make("a");
    make("a1", { parentId: a });
    const b = make("b");
    const c = make("c");
    const csub = make("c1", { parentId: c });
    store.deleteTask(a);
    store.deleteTask(b);
    store.deleteTask(csub);
    expect(store.emptyTrash()).toBe(4);
    expect(store.trash().items).toEqual([]);
    expect(store.listTasks().map((x) => x.id)).toEqual([c]);
    expect(store.emptyTrash()).toBe(0);
  });

  it("purges what was trashed more than 30 days ago, as the system", () => {
    const old = make("old");
    const fresh = make("fresh");
    store.deleteTask(old);
    t.setNow("2026-12-20T09:00:00.000Z");
    store.deleteTask(fresh);
    t.setNow("2027-01-13T09:00:00.000Z");
    expect(store.purgeTrash()).toBe(0);
    t.setNow("2027-01-13T09:00:01.000Z");
    expect(store.purgeTrash()).toBe(1);
    expect(trashIds()).toEqual([fresh]);
    expect(store.history({ taskId: old, limit: 1 }).events[0]).toMatchObject({
      kind: "task_deleted",
      actor: "system",
      summary: 'Deleted "old" forever after 30 days in the trash',
    });
  });
});

describe("trash: blocker links", () => {
  it("names a task in the trash in a loop, and lets its link go", () => {
    const a = make("A");
    const b = make("B");
    const c = make("C");
    store.addBlocker(a, b);
    store.addBlocker(b, c);
    store.deleteTask(b);
    expect(() => store.addBlocker(c, a)).toThrow(/"B \(in the trash\)"/);
    store.removeBlocker(a, b);
    store.restoreTask(b);
    expect(store.getTask(a).blockedBy).toEqual([]);
  });
});

describe("trash: backup", () => {
  it("carries trashed tasks with when they were trashed", () => {
    const a = make("a");
    make("sub", { parentId: a });
    const live = make("live");
    store.deleteTask(a);
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
    const rows = backup.data.tasks as { id: string; deletedAt?: string }[];
    expect(rows.find((r) => r.id === a)?.deletedAt).toBe(
      "2026-12-14T09:00:00.000Z",
    );
    expect(rows.find((r) => r.id === live)).not.toHaveProperty("deletedAt");
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.listTasks().map((x) => x.id)).toEqual([live]);
    expect(other.trash().items.map((i) => [i.task.id, i.subtaskCount])).toEqual(
      [[a, 1]],
    );
    other.restoreTask(a);
    expect(other.listTasks()).toHaveLength(3);
  });

  it("reads a deletedAt that is not an instant as the restore time", () => {
    const a = make("a");
    const b = make("b");
    const live = make("live");
    store.deleteTask(a);
    store.deleteTask(b);
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
    for (const r of backup.data.tasks as { id: string; deletedAt?: string }[]) {
      if (r.id === a) r.deletedAt = "garbage";
      if (r.id === live) r.deletedAt = "";
    }
    const other = makeTestStore("2026-12-20T09:00:00.000Z").store;
    other.restoreBackup(backup);
    expect(
      other.trash().items.map((i) => [i.task.id, i.deletedAt, i.daysLeft]),
    ).toEqual([
      [a, "2026-12-20T09:00:00.000Z", 30],
      [b, "2026-12-14T09:00:00.000Z", 24],
    ]);
    expect(other.listTasks().map((x) => x.id)).toEqual([live]);
  });
});
