import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeEvent } from "@taskbook/contracts";
import { StoreError } from "./context";
import { openNodeDatabase } from "./node";
import { MIGRATIONS, migrate } from "./schema";
import { Store } from "./store";
import { makeTestStore, type TestStore } from "./testing";

let t: TestStore;
let store: Store;

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
});

const lastEvent = () => store.history({ limit: 1 }).events[0];
const texts = (personId: string) => {
  const l = store.talkingPoints(personId);
  return {
    open: l.open.map((p) => p.text),
    discussed: l.discussed.map((p) => p.text),
  };
};

describe("talking points", () => {
  it("adds, edits, reorders and deletes, with history and change events", () => {
    const events: ChangeEvent[] = [];
    store.onChange((e) => events.push(e));
    const jess = store.createPerson({ name: "Jess" });
    const a = store.addTalkingPoint(jess.id, {
      text: "  Promotion\n timeline ",
    });
    expect(a).toMatchObject({
      personId: jess.id,
      text: "Promotion timeline",
      taskId: null,
      done: false,
      doneAt: null,
      sortOrder: 0,
    });
    expect(lastEvent()).toMatchObject({
      kind: "talking_point_added",
      entity: "person",
      entityId: jess.id,
      summary: 'Added "Promotion timeline" to the 1:1 with Jess',
    });
    expect(events.at(-1)?.entities).toContain("talkingPoints");

    const b = store.addTalkingPoint(jess.id, { text: "Holidays" });
    const c = store.addTalkingPoint(jess.id, { text: "Team offsite" });
    expect(b.sortOrder).toBe(1);
    expect(store.listPeople()[0].openPointCount).toBe(3);

    store.updateTalkingPoint(b.id, { text: "Holiday plans" });
    expect(lastEvent()).toMatchObject({
      kind: "talking_point_changed",
      summary: '1:1 point with Jess changed to "Holiday plans"',
      before: { text: "Holidays", taskId: null },
    });

    store.reorderTalkingPoints(jess.id, [c.id, a.id, b.id]);
    expect(texts(jess.id).open).toEqual([
      "Team offsite",
      "Promotion timeline",
      "Holiday plans",
    ]);
    expect(lastEvent().kind).toBe("talking_points_reordered");

    store.deleteTalkingPoint(c.id);
    expect(lastEvent()).toMatchObject({
      kind: "talking_point_deleted",
      summary: 'Removed "Team offsite" from the 1:1 with Jess',
    });
    expect(texts(jess.id).open).toEqual([
      "Promotion timeline",
      "Holiday plans",
    ]);
  });

  it("checks off into Discussed for 30 days; reopening puts it last", () => {
    const jess = store.createPerson({ name: "Jess" });
    const a = store.addTalkingPoint(jess.id, { text: "One" });
    store.addTalkingPoint(jess.id, { text: "Two" });
    const done = store.updateTalkingPoint(a.id, { done: true });
    expect(done).toMatchObject({
      done: true,
      doneAt: "2026-12-14T09:00:00.000Z",
    });
    expect(lastEvent()).toMatchObject({
      kind: "talking_point_discussed",
      summary: 'Discussed "One" with Jess',
    });
    expect(texts(jess.id)).toEqual({ open: ["Two"], discussed: ["One"] });
    expect(store.listPeople()[0].openPointCount).toBe(1);

    t.setNow("2027-01-14T09:00:00.000Z");
    expect(texts(jess.id).discussed).toEqual([]);
    expect(store.talkingPoints(jess.id, true).discussed).toHaveLength(1);

    store.updateTalkingPoint(a.id, { done: false });
    expect(lastEvent().kind).toBe("talking_point_reopened");
    expect(texts(jess.id).open).toEqual(["Two", "One"]);
    expect(store.talkingPoints(jess.id).open[1].doneAt).toBeNull();
  });

  it("links a task: text defaults to its title, no duplicates, shows in the task's history", () => {
    const jess = store.createPerson({ name: "Jess" });
    const task = store.createTask({ title: "Budget for Q1" });
    const p = store.addTalkingPoint(jess.id, { taskId: task.id });
    expect(p).toMatchObject({ text: "Budget for Q1", taskId: task.id });
    expect(store.talkingPoints(jess.id).open[0].task).toEqual({
      id: task.id,
      title: "Budget for Q1",
      status: "todo",
    });
    expect(lastEvent()).toMatchObject({
      taskId: task.id,
      projectId: task.projectId,
    });
    expect(
      store.history({ taskId: task.id }).events.map((e) => e.kind),
    ).toContain("talking_point_added");
    expect(() => store.addTalkingPoint(jess.id, { taskId: task.id })).toThrow(
      /already on the 1:1 list with Jess/,
    );
    // Once discussed, the same task can come back.
    store.updateTalkingPoint(p.id, { done: true });
    expect(store.addTalkingPoint(jess.id, { taskId: task.id }).taskId).toBe(
      task.id,
    );

    // Relinking or reopening another point onto it is refused too.
    const other = store.addTalkingPoint(jess.id, { text: "Other" });
    expect(() =>
      store.updateTalkingPoint(other.id, { taskId: task.id }),
    ).toThrow(/already on the 1:1 list with Jess/);
    expect(() => store.updateTalkingPoint(p.id, { done: false })).toThrow(
      /already on the 1:1 list with Jess/,
    );
    store.updateTalkingPoint(other.id, { taskId: null });

    // Deleting the task keeps the point, unlinked.
    store.deleteTask(task.id);
    const l = store.talkingPoints(jess.id);
    expect(l.open[0]).toMatchObject({
      text: "Budget for Q1",
      taskId: null,
      task: null,
    });
  });

  it("reorders by touching only the points that moved", () => {
    const jess = store.createPerson({ name: "Jess" });
    const a = store.addTalkingPoint(jess.id, { text: "A" });
    const b = store.addTalkingPoint(jess.id, { text: "B" });
    const c = store.addTalkingPoint(jess.id, { text: "C" });
    t.setNow("2026-12-14T10:00:00.000Z");
    store.reorderTalkingPoints(jess.id, [b.id, a.id, c.id]);
    const open = store.talkingPoints(jess.id).open;
    expect(open.map((p) => p.text)).toEqual(["B", "A", "C"]);
    expect(open.map((p) => p.updatedAt)).toEqual([
      "2026-12-14T10:00:00.000Z",
      "2026-12-14T10:00:00.000Z",
      c.updatedAt,
    ]);
  });

  it("refuses bad input", () => {
    const jess = store.createPerson({ name: "Jess" });
    const bad = (fn: () => unknown) => expect(fn).toThrow(StoreError);
    bad(() => store.addTalkingPoint(jess.id, { text: "   " }));
    bad(() => store.addTalkingPoint(jess.id, {}));
    bad(() => store.addTalkingPoint("nobody", { text: "x" }));
    bad(() => store.addTalkingPoint(jess.id, { taskId: "missing" }));
    const p = store.addTalkingPoint(jess.id, { text: "x" });
    bad(() =>
      store.updateTalkingPoint(p.id, { done: "yes" as unknown as boolean }),
    );
    bad(() => store.updateTalkingPoint("missing", { text: "y" }));
    bad(() => store.reorderTalkingPoints(jess.id, []));
    bad(() => store.reorderTalkingPoints(jess.id, [p.id, p.id]));
  });

  it("go with their person", () => {
    const jess = store.createPerson({ name: "Jess" });
    const maya = store.createPerson({ name: "Maya" });
    store.addTalkingPoint(jess.id, { text: "One" });
    store.addTalkingPoint(jess.id, { text: "Two" });
    store.addTalkingPoint(maya.id, { text: "Three" });
    store.deletePerson(jess.id);
    expect(lastEvent().summary).toBe(
      "Person Jess (@jess) deleted, and their 2 talking points",
    );
    expect(store.exportBackup("1.0.0").data.talkingPoints).toHaveLength(1);
  });

  it("travel in backups; an older backup keeps the points here", () => {
    const jess = store.createPerson({ name: "Jess" });
    const task = store.createTask({ title: "Budget" });
    const a = store.addTalkingPoint(jess.id, { text: "One" });
    store.addTalkingPoint(jess.id, { text: "Two", taskId: task.id });
    store.updateTalkingPoint(a.id, { done: true });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    expect(backup.data.talkingPoints).toHaveLength(2);

    const other = makeTestStore().store;
    const counts = other.restoreBackup(backup);
    expect(counts.talkingPoints).toBe(2);
    const l = other.talkingPoints(jess.id);
    expect(l.open.map((p) => [p.text, p.task?.title])).toEqual([
      ["Two", "Budget"],
    ]);
    expect(l.discussed.map((p) => p.text)).toEqual(["One"]);

    // An older backup (no talkingPoints) keeps what is here, for the
    // people it restores.
    const old = structuredClone(backup);
    delete old.data.talkingPoints;
    other.addTalkingPoint(jess.id, { text: "Added later" });
    const restored = other.restoreBackup(old);
    expect(restored).not.toHaveProperty("talkingPoints");
    expect(other.talkingPoints(jess.id).open.map((p) => p.text)).toEqual([
      "Two",
      "Added later",
    ]);
  });

  it("restores odd points: unknown person or task, no text, repeated id", () => {
    const jess = store.createPerson({ name: "Jess" });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    const base = {
      personId: jess.id,
      done: false,
      doneAt: null,
      taskId: null,
      sortOrder: 0,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    };
    backup.data.talkingPoints = [
      { ...base, id: "a", text: "Kept", taskId: "gone", sortOrder: 5 },
      { ...base, id: "a", text: "Same id" },
      { ...base, id: "b", text: "   " },
      { ...base, id: "c", text: "Nobody", personId: "nobody" },
      { ...base, text: "No id", sortOrder: 1 },
      null,
    ];
    const other = makeTestStore().store;
    expect(other.restoreBackup(backup).talkingPoints).toBe(2);
    const open = other.talkingPoints(jess.id).open;
    expect(open.map((p) => [p.text, p.taskId, p.sortOrder])).toEqual([
      ["No id", null, 0],
      ["Kept", null, 1],
    ]);
  });

  it("migrates a database from before talking points", () => {
    const dir = mkdtempSync(join(tmpdir(), "taskbook-points-"));
    try {
      const file = join(dir, "t.sqlite");
      const old = openNodeDatabase(file);
      migrate(old, MIGRATIONS.slice(0, 9));
      old.close();
      const a = new Store(openNodeDatabase(file));
      const jess = a.createPerson({ name: "Jess" });
      a.addTalkingPoint(jess.id, { text: "Hello" });
      expect(a.listPeople()[0].openPointCount).toBe(1);
      a.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
