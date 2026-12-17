import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeEvent } from "@taskbook/contracts";
import { StoreError } from "./context";
import { openNodeDatabase } from "./node";
import { MIGRATIONS, migrate, setMeta } from "./schema";
import { Store } from "./store";
import { makeTestStore } from "./testing";

let store: Store;

beforeEach(() => {
  store = makeTestStore().store;
});

const lastEvent = () => store.history({ limit: 1 }).events[0];

describe("checklists", () => {
  it("seeds the example once; deleting it sticks", () => {
    const dir = mkdtempSync(join(tmpdir(), "taskbook-checklists-"));
    try {
      const file = join(dir, "t.sqlite");
      const a = makeTestStore(undefined, file).store;
      const [seeded] = a.listChecklists();
      expect(seeded.name).toBe("Release checklist");
      expect(seeded.items.map((i) => i.title)).toEqual([
        "Smoke test",
        "Update changelog",
        "Tag build",
        "Announce release",
      ]);
      a.deleteChecklist(seeded.id);
      a.close();
      const b = makeTestStore(undefined, file).store;
      expect(b.listChecklists()).toEqual([]);
      b.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("seeds the example once into a database from before checklists", () => {
    const dir = mkdtempSync(join(tmpdir(), "taskbook-checklists-"));
    try {
      const file = join(dir, "t.sqlite");
      const old = openNodeDatabase(file);
      migrate(old, MIGRATIONS.slice(0, 8));
      setMeta(old, "seeded_example_template", "2026-01-01T00:00:00.000Z");
      old.close();
      const a = new Store(openNodeDatabase(file));
      expect(a.listChecklists().map((c) => c.name)).toEqual([
        "Release checklist",
      ]);
      expect(a.listTemplates()).toEqual([]);
      a.close();
      const b = new Store(openNodeDatabase(file));
      expect(b.listChecklists()).toHaveLength(1);
      expect(b.listTemplates()).toEqual([]);
      b.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("creates, renames, edits and deletes, with history", () => {
    const events: ChangeEvent[] = [];
    store.onChange((e) => events.push(e));
    const c = store.createChecklist({
      name: "  Code   review ",
      items: [{ title: "Read the diff" }, { title: "Run it", notes: "local" }],
    });
    expect(c.name).toBe("Code review");
    expect(lastEvent()).toMatchObject({
      kind: "checklist_saved",
      entity: "checklist",
      entityId: c.id,
      summary: 'Checklist "Code review" created',
    });
    expect(events.at(-1)?.entities).toContain("checklists");

    const renamed = store.updateChecklist(c.id, {
      name: "Review",
      items: [{ title: "Run it", notes: "local" }, { title: "Read the diff" }],
    });
    expect(renamed.items.map((i) => i.title)).toEqual([
      "Run it",
      "Read the diff",
    ]);
    expect(lastEvent()).toMatchObject({
      kind: "checklist_changed",
      summary: 'Checklist "Code review" renamed to "Review"',
    });
    expect(store.getChecklist(c.id).name).toBe("Review");

    store.deleteChecklist(c.id);
    expect(lastEvent()).toMatchObject({
      kind: "checklist_deleted",
      summary: 'Checklist "Review" deleted',
    });
    expect(() => store.getChecklist(c.id)).toThrow(StoreError);
  });

  it("refuses a missing name or a bad item", () => {
    expect(() => store.createChecklist({ name: " " })).toThrow(/name/);
    expect(() =>
      store.createChecklist({ name: "x", items: [{ title: "" }] }),
    ).toThrow(/items\[0\] needs a title/);
    const c = store.createChecklist({ name: "x" });
    expect(c.items).toEqual([]);
    expect(() =>
      store.updateChecklist(c.id, { items: "nope" as never }),
    ).toThrow(/items must be a list/);
  });

  it("applies as subtasks due with the task, skipping titles already there", () => {
    const task = store.createTask({ title: "Ship 1.2", dueDate: "2026-12-20" });
    store.createTask({ title: "smoke TEST", parentId: task.id });
    const [release] = store.listChecklists();
    const res = store.applyChecklist(release.id, task.id);
    expect(res.skipped).toEqual(["Smoke test"]);
    expect(res.taskIds).toHaveLength(3);
    const subs = store.getTask(task.id).subtasks;
    expect(subs.map((s) => s.title)).toEqual([
      "smoke TEST",
      "Update changelog",
      "Tag build",
      "Announce release",
    ]);
    expect(subs.slice(1).every((s) => s.dueDate === "2026-12-20")).toBe(true);
    expect(lastEvent()).toMatchObject({
      kind: "checklist_applied",
      entity: "task",
      taskId: task.id,
      summary:
        'Checklist "Release checklist" applied: 3 subtasks added, 1 already there',
    });

    // Again: everything is there already.
    const again = store.applyChecklist(release.id, task.id);
    expect(again.taskIds).toEqual([]);
    expect(again.skipped).toHaveLength(4);
  });

  it("keeps item notes, and refuses a subtask as the target", () => {
    const c = store.createChecklist({
      name: "N",
      items: [{ title: "With notes", notes: "Line" }],
    });
    const task = store.createTask({ title: "Parent" });
    const [id] = store.applyChecklist(c.id, task.id).taskIds;
    expect(store.getTask(id).task.notes).toBe("Line");
    expect(() => store.applyChecklist(c.id, id)).toThrow(/one level deep/);
    expect(() => store.applyChecklist(c.id, "nope")).toThrow(StoreError);
  });

  it("saves a task's subtasks as a checklist, without cancelled ones", () => {
    const task = store.createTask({ title: "Onboard" });
    store.createTask({ title: "Laptop", parentId: task.id, notes: "Order" });
    const done = store.createTask({ title: "Accounts", parentId: task.id });
    store.updateTask(done.id, { status: "done" });
    const gone = store.createTask({ title: "Desk", parentId: task.id });
    store.updateTask(gone.id, { status: "cancelled" });

    const c = store.saveChecklistFromTask(task.id, { name: "Onboarding" });
    expect(c.items).toEqual([
      { title: "Laptop", notes: "Order" },
      { title: "Accounts" },
    ]);
    expect(lastEvent()).toMatchObject({
      kind: "checklist_saved",
      taskId: task.id,
      summary: 'Saved the subtasks of "Onboard" as checklist "Onboarding"',
    });
    expect(
      store.saveChecklistFromTask(task.id, {
        name: "Open only",
        includeDone: false,
      }).items,
    ).toEqual([{ title: "Laptop", notes: "Order" }]);

    expect(() =>
      store.saveChecklistFromTask(task.id, {
        name: "x",
        includeDone: "false" as never,
      }),
    ).toThrow(/includeDone must be true or false/);

    const lone = store.createTask({ title: "Lone" });
    expect(() =>
      store.saveChecklistFromTask(lone.id, { name: "Empty" }),
    ).toThrow(/no subtasks/);
  });

  it("restores odd checklists: no id, repeated id, messy name", () => {
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    const [seed] = backup.data.checklists;
    backup.data.checklists = [
      { name: "  No   id ", items: [] },
      { name: "Also no id", items: [{ title: "a" }] },
      seed,
      { ...seed, name: "Same id" },
      { id: "x", name: "   ", items: [] },
      { id: "y", name: "Bad items", items: [{ title: "" }] },
    ];
    const other = makeTestStore().store;
    expect(other.restoreBackup(backup).checklists).toBe(3);
    expect(other.listChecklists().map((c) => c.name)).toEqual([
      "Also no id",
      "No id",
      "Release checklist",
    ]);
  });

  it("travel in backups; an older backup keeps the checklists here", () => {
    store.createChecklist({ name: "Extra", items: [{ title: "One" }] });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    expect(backup.data.checklists.map((c: { name: string }) => c.name)).toEqual(
      ["Release checklist", "Extra"],
    );

    const other = makeTestStore().store;
    other.deleteChecklist(other.listChecklists()[0].id);
    const counts = other.restoreBackup(backup);
    expect(counts.checklists).toBe(2);
    expect(other.listChecklists().map((c) => c.name)).toEqual([
      "Extra",
      "Release checklist",
    ]);

    const old = structuredClone(backup);
    delete old.data.checklists;
    const third = makeTestStore().store;
    third.createChecklist({ name: "Mine", items: [] });
    third.restoreBackup(old);
    expect(third.listChecklists().map((c) => c.name)).toEqual([
      "Mine",
      "Release checklist",
    ]);
  });
});
