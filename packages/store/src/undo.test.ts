import { StoreError } from "./context";
import type { Store } from "./store";
import { makeTestStore, type TestStore } from "./testing";

let t0: TestStore;
let store: Store;

beforeEach(() => {
  t0 = makeTestStore();
  store = t0.store;
});

const make = (title: string, extra = {}) =>
  store.createTask({ title, ...extra }).id;

/** Run a write through `undoable` and return its token. */
function token(write: () => unknown): string {
  const { token: t } = store.undoable(write);
  if (!t) throw new Error("no undo token");
  return t;
}

describe("undoable", () => {
  it("gives no token when nothing that can be undone was written", () => {
    const id = make("a");
    expect(store.undoable(() => store.taskView(id)).token).toBeNull();
    // Postponing to the date it has already changes nothing.
    const due = store.taskView(id).dueDate!;
    expect(
      store.undoable(() => store.postponeTask(id, { to: due })).token,
    ).toBeNull();
    expect(
      store.undoable(() => store.addComment(id, "hello")).token,
    ).toBeNull();
  });

  it("returns what the write returned", () => {
    const id = make("a");
    const { result } = store.undoable(() => store.completeTask(id));
    expect(result.status).toBe("done");
  });
});

describe("undo", () => {
  it("undoes a completion and a reopen", () => {
    const id = make("a", { status: "doing" });
    store.undo([token(() => store.completeTask(id))]);
    expect(store.taskView(id)).toMatchObject({
      status: "doing",
      completedAt: null,
    });
    store.completeTask(id);
    store.undo([token(() => store.reopenTask(id))]);
    expect(store.taskView(id).status).toBe("done");
  });

  it("puts a waiting task back to waiting on the same person", () => {
    const person = store.createPerson({ name: "Maya" });
    const id = make("a", { status: "waiting", waitingOn: person.id });
    store.undo([token(() => store.completeTask(id))]);
    expect(store.taskView(id)).toMatchObject({
      status: "waiting",
      waitingOn: person.id,
    });
  });

  it("undoes a status change, a postpone and a due date change", () => {
    const id = make("a", { dueDate: "2026-12-14", dueTime: "10:00" });
    store.undo([token(() => store.updateTask(id, { status: "cancelled" }))]);
    expect(store.taskView(id).status).toBe("todo");
    store.undo([token(() => store.postponeTask(id, { days: 1 }))]);
    expect(store.taskView(id).dueDate).toBe("2026-12-14");
    store.undo([
      token(() =>
        store.updateTask(id, { dueDate: "2026-12-30", dueTime: null }),
      ),
    ]);
    expect(store.taskView(id)).toMatchObject({
      dueDate: "2026-12-14",
      dueTime: "10:00",
    });
  });

  it("moves a task (and its subtasks) back to its project and stage", () => {
    const a = store.createProject({ name: "A", stages: ["One"] });
    const b = store.createProject({ name: "B", stages: ["Two"] });
    const id = make("t", { projectId: a.id, stageId: a.stages[0].id });
    const sub = make("s", { parentId: id });
    store.undo([
      token(() =>
        store.moveTask(id, { projectId: b.id, stageId: b.stages[0].id }),
      ),
    ]);
    expect(store.taskView(id)).toMatchObject({
      projectId: a.id,
      stageId: a.stages[0].id,
    });
    expect(store.taskView(sub)).toMatchObject({
      projectId: a.id,
      stageId: a.stages[0].id,
    });
  });

  it("brings a deleted task back from the trash with its subtasks", () => {
    const id = make("t");
    const sub = make("s", { parentId: id });
    store.undo([token(() => store.deleteTask(id))]);
    expect(store.taskView(id).title).toBe("t");
    expect(store.taskView(sub).parentId).toBe(id);
    expect(store.trash().items).toEqual([]);
  });

  it("undoes every kind of bulk action in one go", () => {
    const p = store.createProject({ name: "P" });
    const ids = [make("a"), make("b")];
    const before = ids.map((id) => store.taskView(id));
    for (const req of [
      { action: "postpone", by: { days: 3 } },
      { action: "move", projectId: p.id },
      { action: "status", status: "done" },
      { action: "delete" },
    ] as const) {
      store.undo([token(() => store.bulk({ ids, ...req }))]);
      for (const [i, id] of ids.entries())
        expect(store.taskView(id)).toMatchObject({
          status: before[i]!.status,
          dueDate: before[i]!.dueDate,
          projectId: before[i]!.projectId,
        });
    }
  });

  it("undoes several tokens newest first, as one change", () => {
    const id = make("a", { dueDate: "2026-12-14" });
    const t1 = token(() => store.postponeTask(id, { days: 1 }));
    const t2 = token(() => store.postponeTask(id, { days: 1 }));
    store.undo([t1, t2]);
    expect(store.taskView(id).dueDate).toBe("2026-12-14");
  });

  it("refuses when the task changed since, and leaves everything as it was", () => {
    const id = make("a", { dueDate: "2026-12-14" });
    const t = token(() => store.postponeTask(id, { days: 1 }));
    store.postponeTask(id, { days: 1 });
    expect(() => store.undo([t])).toThrow(/changed since/);
    expect(store.taskView(id).dueDate).toBe("2026-12-16");
  });

  it("refuses a task trashed again, or deleted for good", () => {
    const id = make("a");
    const t = token(() => store.deleteTask(id));
    store.restoreTask(id);
    t0.setNow("2026-12-14T09:05:00.000Z");
    store.deleteTask(id);
    expect(() => store.undo([t])).toThrow(/trash again/);
    store.deleteTaskForever(id);
    expect(() => store.undo([t])).toThrow(/deleted for good/);
  });

  it("refuses a token it does not know", () => {
    expect(() => store.undo(["nonsense"])).toThrow(StoreError);
    expect(() => store.undo(["1.999.x"])).toThrow(/no longer/);
    expect(() => store.undo([])).toThrow(/tokens/);
  });

  it("refuses a token whose history was partly pruned", () => {
    const ids = [make("a"), make("b")];
    const t = token(() =>
      store.bulk({ ids, action: "status", status: "done" }),
    );
    const [from] = t.split(".").map(Number);
    store.db.run("DELETE FROM history WHERE seq = ?", [from]);
    expect(() => store.undo([t])).toThrow(/no longer/);
    expect(store.taskView(ids[1]!).status).toBe("done");
  });

  it("refuses when the field was changed since, even back to the same value", () => {
    const id = make("a", { dueDate: "2026-12-14" });
    const t = token(() => store.postponeTask(id, { days: 1 }));
    store.updateTask(id, { dueDate: "2026-12-20" });
    store.updateTask(id, { dueDate: "2026-12-15" });
    expect(() => store.undo([t])).toThrow(/changed since/);
    expect(store.taskView(id).dueDate).toBe("2026-12-15");
    // Another field changing is fine.
    const t2 = token(() => store.postponeTask(id, { days: 1 }));
    store.updateTask(id, { title: "renamed" });
    store.undo([t2]);
    expect(store.taskView(id).dueDate).toBe("2026-12-15");
  });

  it("undoes tokens newest first whatever order they come in", () => {
    const id = make("a", { dueDate: "2026-12-14" });
    const t1 = token(() => store.postponeTask(id, { days: 1 }));
    const t2 = token(() => store.postponeTask(id, { days: 1 }));
    store.undo([t2, t1]);
    expect(store.taskView(id).dueDate).toBe("2026-12-14");
  });

  it("undoes nothing when one of several tokens is refused", () => {
    const a = make("a", { dueDate: "2026-12-14" });
    const b = make("b", { dueDate: "2026-12-14" });
    const ta = token(() => store.postponeTask(a, { days: 1 }));
    const tb = token(() => store.postponeTask(b, { days: 1 }));
    store.updateTask(a, { dueDate: "2026-12-30" });
    expect(() => store.undo([ta, tb])).toThrow(/changed since/);
    expect(store.taskView(b).dueDate).toBe("2026-12-15");
    expect(store.taskView(a).dueDate).toBe("2026-12-30");
  });

  it("closes a reopened task again with its old completion time, not counted as done today", () => {
    const id = make("a");
    store.completeTask(id);
    const was = store.taskView(id).completedAt;
    // The next day: reopen, then undo that.
    t0.setNow("2026-12-15T09:00:00.000Z");
    expect(store.bootstrap("t").doneToday).toBe(0);
    const t = token(() => store.reopenTask(id));
    const events: string[] = [];
    store.onChange((e) => {
      if (e.completed?.length) events.push("completed");
      if (e.achievements?.length) events.push("achievements");
    });
    store.undo([t]);
    expect(store.taskView(id)).toMatchObject({
      status: "done",
      completedAt: was,
    });
    expect(store.bootstrap("t").doneToday).toBe(0);
    expect(events).toEqual([]);
    expect(store.history({ taskId: id, limit: 1 }).events[0]).toMatchObject({
      kind: "status_changed",
    });
  });
});

describe("undoing a repeating task's completion", () => {
  const weekly = () =>
    make("Weekly", {
      dueDate: "2026-12-14",
      recurrence: { kind: "weekly", weekdays: [1] },
    });
  const occurrences = () =>
    store.listTasks({ parentId: null, includeDone: true });

  it("reopens it and removes the next occurrence it made", () => {
    const id = weekly();
    make("Agenda", { parentId: id });
    const t = token(() => store.completeTask(id));
    expect(occurrences()).toHaveLength(2);
    store.undo([t]);
    expect(occurrences().map((x) => x.id)).toEqual([id]);
    expect(store.taskView(id).status).toBe("todo");
    expect(
      store.history({ limit: 5 }).events.some((e) => e.kind === "task_deleted"),
    ).toBe(true);
    // Completing it again makes a new next occurrence.
    store.completeTask(id);
    expect(occurrences()).toHaveLength(2);
  });

  it("keeps a next occurrence that was touched since", () => {
    const id = weekly();
    const t = token(() => store.completeTask(id));
    const next = occurrences().find((x) => x.id !== id)!;
    store.updateTask(next.id, { title: "Weekly, renamed" });
    store.undo([t]);
    expect(store.taskView(id).status).toBe("todo");
    expect(store.taskView(next.id).title).toBe("Weekly, renamed");
    // Still its next occurrence: completing again makes no second one.
    store.completeTask(id);
    expect(occurrences()).toHaveLength(2);
  });

  it("keeps it when a subtask of it got a comment", () => {
    const id = weekly();
    make("Agenda", { parentId: id });
    const t = token(() => store.completeTask(id));
    const next = occurrences().find((x) => x.id !== id)!;
    const sub = store.listTasks({ parentId: next.id })[0]!;
    store.addComment(sub.id, "noted");
    store.undo([t]);
    expect(store.taskView(next.id).id).toBe(next.id);
  });

  it("keeps it when another task was linked to it as a blocker", () => {
    const id = weekly();
    const other = make("Other");
    const t = token(() => store.completeTask(id));
    const next = occurrences().find(
      (x) => x.id !== id && x.title === "Weekly",
    )!;
    store.addBlocker(other, next.id);
    store.undo([t]);
    expect(store.taskView(next.id).id).toBe(next.id);
    expect(store.taskView(other).openBlockers.map((b) => b.id)).toEqual([
      next.id,
    ]);
  });

  it("keeps an occurrence an earlier completion made", () => {
    const id = weekly();
    store.completeTask(id);
    store.reopenTask(id);
    const t = token(() => store.completeTask(id));
    store.undo([t]);
    expect(occurrences()).toHaveLength(2);
  });
});
