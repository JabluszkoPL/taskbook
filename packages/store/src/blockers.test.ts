import type { ChangeEvent } from "@taskbook/contracts";
import { openNodeDatabase } from "./node";
import { MIGRATIONS, SCHEMA_VERSION, migrate } from "./schema";
import { StoreError } from "./context";
import type { Store } from "./store";
import { makeTestStore } from "./testing";

let store: Store;

beforeEach(() => {
  store = makeTestStore().store;
});

const kinds = (taskId: string) =>
  store.history({ taskId }).events.map((e) => e.kind);
const historyCount = () =>
  Number(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM history")?.n);
const make = (title: string, extra = {}) =>
  store.createTask({ title, ...extra }).id;

describe("blocker links: migration", () => {
  it("adds the table to an older database, keeping its tasks", () => {
    const db = openNodeDatabase(":memory:");
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version < 7),
    );
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    db.run(
      "INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('t', 'p', 'old', 'c', 'u')",
    );
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(db.get("SELECT COUNT(*) AS n FROM task_blockers")).toEqual({ n: 0 });
    expect(db.get("SELECT title FROM tasks WHERE id = 't'")).toEqual({
      title: "old",
    });
  });
});

describe("blocker links", () => {
  it("links two tasks, in any projects, with history on the blocked task", () => {
    const other = store.createProject({ name: "Beta" }).id;
    const a = make("Ship the build");
    const b = make("Fix the crash", { projectId: other });
    const view = store.addBlocker(a, b);
    expect(view.openBlockers).toEqual([
      { id: b, title: "Fix the crash", status: "todo" },
    ]);
    const detail = store.getTask(a);
    expect(detail.blockedBy.map((r) => r.id)).toEqual([b]);
    expect(store.getTask(b).blocking.map((r) => r.id)).toEqual([a]);
    const [event] = store.history({ taskId: a, limit: 1 }).events;
    expect(event).toMatchObject({
      kind: "blocker_added",
      actor: "user",
      summary: 'Blocked by "Fix the crash"',
      after: { blockerId: b, blockerTitle: "Fix the crash" },
    });
  });

  it("lets subtasks block and be blocked", () => {
    const parent = make("Release");
    const sub = make("Write notes", { parentId: parent });
    const other = make("Get sign-off");
    store.addBlocker(sub, other);
    store.addBlocker(other, parent);
    expect(store.taskView(sub).openBlockers).toHaveLength(1);
    expect(store.taskView(other).openBlockers).toHaveLength(1);
  });

  it("treats adding a link again as a no-op", () => {
    const a = make("A");
    const b = make("B");
    store.addBlocker(a, b);
    const before = historyCount();
    store.addBlocker(a, b);
    expect(historyCount()).toBe(before);
    expect(store.getTask(a).blockedBy).toHaveLength(1);
  });

  it("refuses a self-link and loops, naming the loop", () => {
    const a = make("Ship the build");
    const b = make("Fix the crash");
    const c = make("Get the logs");
    expect(() => store.addBlocker(a, a)).toThrow("A task can't block itself.");
    store.addBlocker(a, b);
    store.addBlocker(b, c);
    let err: unknown;
    try {
      store.addBlocker(c, a);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(StoreError);
    expect((err as StoreError).code).toBe("bad_request");
    expect((err as StoreError).message).toBe(
      'That would make a loop: "Get the logs" waits for "Ship the build" waits for "Fix the crash" waits for "Get the logs". Remove one of those links first.',
    );
    expect(store.getTask(c).blockedBy).toEqual([]);
  });

  it("refuses unknown tasks", () => {
    const a = make("A");
    expect(() => store.addBlocker(a, "nope")).toThrow(/No task/);
    expect(() => store.addBlocker("nope", a)).toThrow(/No task/);
    expect(() => store.addBlocker(a, 42)).toThrow(/blockedById/);
  });

  it("removes a link with history, and refuses one that is not there", () => {
    const a = make("A");
    const b = make("B");
    store.addBlocker(a, b);
    const view = store.removeBlocker(a, b);
    expect(view.openBlockers).toEqual([]);
    expect(store.history({ taskId: a, limit: 1 }).events[0]).toMatchObject({
      kind: "blocker_removed",
      summary: 'No longer blocked by "B"',
      before: { blockerId: b, blockerTitle: "B" },
    });
    expect(() => store.removeBlocker(a, b)).toThrow(/No blocker/);
  });

  it("is blocked only while a blocker is open", () => {
    const a = make("A");
    const b = make("B");
    const c = make("C");
    store.addBlocker(a, b);
    store.addBlocker(a, c);
    expect(store.taskView(a).openBlockers.map((r) => r.id)).toEqual([b, c]);
    store.completeTask(b);
    expect(store.taskView(a).openBlockers.map((r) => r.id)).toEqual([c]);
    // Every link stays, closed or not.
    expect(store.getTask(a).blockedBy.map((r) => r.status)).toEqual([
      "done",
      "todo",
    ]);
    store.updateTask(c, { status: "cancelled" });
    expect(store.taskView(a).openBlockers).toEqual([]);
    store.reopenTask(b);
    expect(store.taskView(a).openBlockers.map((r) => r.id)).toEqual([b]);
  });

  it("filters tasks by blocked", () => {
    const a = make("A");
    const b = make("B");
    store.addBlocker(a, b);
    expect(store.listTasks({ blocked: true }).map((t) => t.id)).toEqual([a]);
    expect(store.listTasks({ blocked: false }).map((t) => t.id)).toEqual([b]);
    store.completeTask(b);
    expect(store.listTasks({ blocked: true })).toEqual([]);
  });
});

describe("unblocking", () => {
  it("records task_unblocked when the last open blocker is done, by its actor", () => {
    const a = make("Ship the build");
    const b = make("Fix the crash");
    const c = make("Get the logs");
    store.addBlocker(a, b);
    store.addBlocker(a, c);
    store.completeTask(b);
    expect(kinds(a)).not.toContain("task_unblocked");
    store.completeTask(c, "mcp");
    const [event] = store.history({ taskId: a, limit: 1 }).events;
    expect(event).toMatchObject({
      kind: "task_unblocked",
      actor: "mcp",
      summary: 'Unblocked: "Get the logs" is done',
      after: { blockerId: c, blockerTitle: "Get the logs" },
    });
  });

  it("also when the blocker is cancelled, but not for a closed task", () => {
    const a = make("A");
    const d = make("D", { status: "done" });
    const b = make("B");
    store.addBlocker(a, b);
    store.addBlocker(d, b);
    store.updateTask(b, { status: "cancelled" });
    expect(store.history({ taskId: a, limit: 1 }).events[0].summary).toBe(
      'Unblocked: "B" is cancelled',
    );
    expect(kinds(d)).not.toContain("task_unblocked");
  });

  it("tells listeners which tasks a change unblocked", () => {
    const a = make("A");
    const b = make("B");
    const c = make("C");
    store.addBlocker(a, b);
    store.addBlocker(c, b);
    store.addBlocker(c, a);
    const events: ChangeEvent[] = [];
    store.onChange((e) => events.push(e));
    store.completeTask(b, "mcp");
    expect(events).toHaveLength(1);
    // C still waits for A.
    expect(events[0].unblocked).toEqual([{ id: a, title: "A", by: b }]);
    expect(events[0].taskIds).toEqual(expect.arrayContaining([a, b]));
    store.reopenTask(b);
    expect(events[1].unblocked).toBeUndefined();
  });

  it("bulk-completing a blocker unblocks too", () => {
    const a = make("A");
    const b = make("B");
    const c = make("C");
    store.addBlocker(a, b);
    store.bulk({ ids: [b, c], action: "status", status: "done" });
    expect(kinds(a)).toContain("task_unblocked");
  });

  it("a repeating task's next occurrence does not inherit its blockers", () => {
    const r = make("Weekly report", { recurrence: { kind: "daily" } });
    const b = make("Collect numbers");
    store.addBlocker(r, b);
    store.completeTask(r);
    const next = store
      .listTasks()
      .find((t) => t.title === "Weekly report" && t.id !== r)!;
    expect(next).toBeTruthy();
    expect(next.openBlockers).toEqual([]);
    expect(store.getTask(next.id).blockedBy).toEqual([]);
    // The done occurrence keeps its link.
    expect(store.getTask(r).blockedBy.map((x) => x.id)).toEqual([b]);
  });

  it("a link to a repeating blocker resolves when that occurrence is done", () => {
    const r = make("Daily build", { recurrence: { kind: "daily" } });
    const a = make("Playtest");
    store.addBlocker(a, r);
    store.completeTask(r);
    expect(store.taskView(a).openBlockers).toEqual([]);
    expect(kinds(a)).toContain("task_unblocked");
  });
});

describe("deleting linked tasks", () => {
  it("drops the links (cascade) and says so on the blocked task", () => {
    const a = make("A");
    const b = make("B");
    store.addBlocker(a, b);
    store.deleteTask(b);
    store.deleteTaskForever(b);
    expect(store.getTask(a).blockedBy).toEqual([]);
    expect(store.history({ taskId: a, limit: 1 }).events[0]).toMatchObject({
      kind: "blocker_removed",
      summary: 'No longer blocked by "B": it was deleted',
    });
    expect(store.db.get("SELECT COUNT(*) AS n FROM task_blockers")).toEqual({
      n: 0,
    });
  });

  it("deleting the blocked task drops its links quietly", () => {
    const a = make("A");
    const b = make("B");
    store.addBlocker(a, b);
    const before = store.history({ taskId: b }).events.length;
    store.deleteTask(a);
    store.deleteTaskForever(a);
    expect(store.getTask(b).blocking).toEqual([]);
    expect(store.history({ taskId: b }).events.length).toBe(before);
  });

  it("a parent going with its subtasks records nothing between them", () => {
    const p = make("Parent");
    const s = make("Sub", { parentId: p });
    const outside = make("Outside");
    store.addBlocker(p, s);
    store.addBlocker(outside, s);
    store.deleteTask(p);
    store.deleteTaskForever(p);
    expect(kinds(outside)[0]).toBe("blocker_removed");
    expect(kinds(p).filter((k) => k === "blocker_removed")).toEqual([]);
  });
});

describe("backup", () => {
  it("round-trips the links", () => {
    const a = make("A");
    const b = make("B");
    store.addBlocker(a, b);
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
    expect(backup.data.taskBlockers).toEqual([
      { taskId: a, blockedById: b, createdAt: expect.any(String) },
    ]);
    const other = makeTestStore().store;
    const counts = other.restoreBackup(backup);
    expect(counts.taskBlockers).toBe(1);
    expect(other.getTask(a).blockedBy.map((r) => r.id)).toEqual([b]);
  });

  it("restores an older backup without links", () => {
    make("A");
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
    delete backup.data.taskBlockers;
    const other = makeTestStore().store;
    expect(other.restoreBackup(backup).tasks).toBe(1);
    expect(other.listTasks({ blocked: true })).toEqual([]);
  });

  it("drops links to missing tasks, self-links, duplicates and loops", () => {
    const a = make("A");
    const b = make("B");
    store.addBlocker(a, b);
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
    const at = "2026-12-14T09:00:00.000Z";
    backup.data.taskBlockers.push(
      { taskId: a, blockedById: "missing", createdAt: at },
      { taskId: "missing", blockedById: a, createdAt: at },
      { taskId: a, blockedById: a, createdAt: at },
      { taskId: a, blockedById: b, createdAt: at },
      { taskId: b, blockedById: a, createdAt: at },
    );
    const other = makeTestStore().store;
    expect(other.restoreBackup(backup).taskBlockers).toBe(1);
    expect(other.getTask(a).blockedBy.map((r) => r.id)).toEqual([b]);
    expect(other.getTask(b).blockedBy).toEqual([]);
  });
});
