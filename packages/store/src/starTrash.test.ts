/**
 * Where the trash, undo and the priority star / readiness / health meet:
 * trashed tasks count for nothing, star changes can be undone, and backups
 * keep both.
 */
import type { Store } from "./store";
import { makeTestStore } from "./testing";

let store: Store;

beforeEach(() => {
  store = makeTestStore().store;
});

/** Run a write through `undoable` and return its token. */
function token(write: () => unknown): string {
  const { token: t } = store.undoable(write);
  if (!t) throw new Error("no undo token");
  return t;
}

describe("trashed tasks in readiness and health", () => {
  it("leave a stage's readiness and the project's health", () => {
    const p = store.createProject({ name: "Alpha", stages: ["Pre"] });
    const [pre] = p.stages;
    store.updateStage(pre.id, { endDate: "2026-12-12" });
    const late = store.createTask({
      title: "late",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-10",
    });
    const done = store.createTask({
      title: "done",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-01",
    });
    store.completeTask(done.id);
    const waiting = store.createTask({
      title: "waiting",
      projectId: p.id,
      dueDate: "2026-12-20",
    });
    store.updateTask(waiting.id, { status: "waiting" });
    const before = store.getProject(p.id);
    expect(before.readiness[0]).toMatchObject({ done: 1, open: 1 });
    expect(before.health?.level).toBe("off_track");

    store.deleteTask(late.id);
    store.deleteTask(done.id);
    store.deleteTask(waiting.id);
    const after = store.getProject(p.id);
    expect(after.readiness[0]).toMatchObject({
      done: 0,
      open: 0,
      total: 0,
      percent: null,
      warnings: [],
    });
    expect(after.health).toMatchObject({ level: "on_track", reasons: [] });
    const tl = store.timeline().projects.find((x) => x.id === p.id)!;
    expect(tl.health).toEqual(after.health);
  });

  it("a trashed blocker blocks nothing for health", () => {
    const p = store.createProject({ name: "Alpha" });
    const blocked = store.createTask({
      title: "blocked",
      projectId: p.id,
      dueDate: "2026-12-20",
    });
    const blocker = store.createTask({
      title: "blocker",
      projectId: p.id,
      dueDate: "2026-12-21",
    });
    store.addBlocker(blocked.id, blocker.id);
    // Linked long ago, so a live blocker would count.
    store.db.run("UPDATE task_blockers SET created_at = ?", [
      "2026-12-01T09:00:00.000Z",
    ]);
    expect(store.getProject(p.id).health?.level).toBe("at_risk");
    store.deleteTask(blocker.id);
    expect(store.getProject(p.id).health?.level).toBe("on_track");
  });
});

describe("starred tasks in the trash", () => {
  it("are left out of starred-first lists", () => {
    const a = store.createTask({ title: "a", starred: true });
    const b = store.createTask({ title: "b" });
    store.deleteTask(a.id);
    expect(
      store.listTasks({ starred: true }, "starred").map((t) => t.id),
    ).toEqual([]);
    expect(store.listTasks({}, "starred").map((t) => t.id)).toContain(b.id);
  });
});

describe("undoing a star", () => {
  it("takes back a single toggle", () => {
    const id = store.createTask({ title: "a" }).id;
    store.undo([token(() => store.updateTask(id, { starred: true }))]);
    expect(store.taskView(id).starred).toBe(false);
    store.updateTask(id, { starred: true });
    store.undo([token(() => store.updateTask(id, { starred: false }))]);
    expect(store.taskView(id).starred).toBe(true);
  });

  it("takes back a bulk star as one change, leaving stars it did not set", () => {
    const a = store.createTask({ title: "a" }).id;
    const b = store.createTask({ title: "b", starred: true }).id;
    const t = token(() =>
      store.bulk({ ids: [a, b], action: "star", starred: true }),
    );
    expect(store.taskView(a).starred).toBe(true);
    store.undo([t]);
    expect(store.taskView(a).starred).toBe(false);
    expect(store.taskView(b).starred).toBe(true);
  });

  it("refuses when the star changed since", () => {
    const id = store.createTask({ title: "a" }).id;
    const t = token(() => store.updateTask(id, { starred: true }));
    store.updateTask(id, { starred: false });
    store.updateTask(id, { starred: true });
    expect(() => store.undo([t])).toThrow(/changed since/);
  });
});

describe("backups", () => {
  it("keep a trashed task's star and when it was trashed", () => {
    const task = store.createTask({ title: "Hot", starred: true });
    store.deleteTask(task.id);
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
    const row = backup.data.tasks.find((r: { id: string }) => r.id === task.id);
    expect(row).toMatchObject({ starred: true });
    expect(typeof row.deletedAt).toBe("string");

    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.trash().items.map((i) => i.task.id)).toEqual([task.id]);
    other.restoreTask(task.id);
    expect(other.taskView(task.id).starred).toBe(true);
  });
});

describe("Jira done suggestions and the trash", () => {
  function jiraTask(title: string, key: string) {
    const task = store.createTask({ title, attachments: [{ text: key }] });
    store.setAttachmentStatuses(
      task.attachments.filter((a) => a.kind === "jira").map((a) => a.id),
      "To Do",
      "user",
    );
    return task;
  }

  it("suggests nothing for a trashed task, and lists leave it out", () => {
    const live = jiraTask("Live", "ABC-1");
    const gone = jiraTask("Gone", "ABC-2");
    store.deleteTask(gone.id);
    store.applyJiraStatuses({ "ABC-1": "Done", "ABC-2": "Done" }, "system");
    expect(
      store
        .undeliveredNotifications()
        .filter((n) => n.kind === "jira_done")
        .map((n) => n.taskId),
    ).toEqual([live.id]);
    expect(store.listTasks({ jiraDone: true }, "due").map((t) => t.id)).toEqual(
      [live.id],
    );
    // Restored, it shows no suggestion: its Jira turned done while trashed.
    store.restoreTask(gone.id);
    expect(store.taskView(gone.id).jiraDoneSuggested).toBe(false);
  });
});

describe("quick add batches, duplicates and the star / trash", () => {
  it("stars each batch line with a standalone !", () => {
    const res = store.quickAddBatch({
      lines: ["- Fix crash ! tomorrow", "- Write notes", "- [x] Wow! done"],
    });
    expect(res.tasks!.map((t) => [t.title, t.starred])).toEqual([
      ["Fix crash", true],
      ["Write notes", false],
      ["Wow! done", false],
    ]);
    expect(res.items[0]!.parsed.starred).toBe(true);
  });

  it("names no trashed task as a duplicate", () => {
    const live = store.createTask({ title: "Renew the domain" });
    const gone = store.createTask({ title: "Renew the domain name" });
    store.deleteTask(gone.id);
    const [item] = store.similarTasks({
      items: [{ title: "Renew the domain" }],
    }).items;
    expect(item!.similar.map((s) => s.id)).toEqual([live.id]);
  });

  it("reads Jira keys in titles only for projects linked from live tasks", () => {
    const gone = store.createTask({
      title: "Old ticket",
      attachments: [{ text: "ABC-1" }],
    });
    store.createTask({ title: "Look at ABC-7" });
    expect(
      store
        .similarTasks({ items: [{ title: "Fix ABC-7 now please" }] })
        .items[0]!.similar.map((s) => s.reason),
    ).toEqual(["jira"]);
    store.deleteTask(gone.id);
    expect(
      store.similarTasks({ items: [{ title: "Fix ABC-7 now please" }] })
        .items[0]!.similar,
    ).toEqual([]);
  });
});

describe("focus sessions and the trash", () => {
  it("moving the task to the trash ends its session, logged; restoring starts nothing", () => {
    const t = makeTestStore();
    const s = t.store;
    const id = s.createTask({ title: "Write the spec" }).id;
    s.startFocus(id);
    t.setNow(
      new Date(Date.parse(s.now().toISOString()) + 20 * 60_000).toISOString(),
    );
    s.deleteTask(id);
    expect(s.focusState().active).toBeNull();
    s.restoreTask(id);
    expect(s.focusState()).toMatchObject({ active: null, finished: null });
    const focused = s
      .history({ taskId: id, limit: 20 })
      .events.filter((e) => e.kind === "task_focused");
    expect(focused.map((e) => e.summary)).toEqual(["Focused 20 min"]);
  });

  it("a trashed subtask's session ends with its parent", () => {
    const parent = store.createTask({ title: "Parent" });
    const sub = store.createTask({ title: "Sub", parentId: parent.id });
    store.startFocus(sub.id);
    store.deleteTask(parent.id);
    expect(store.focusState().active).toBeNull();
  });

  it("refuses to start focus on a trashed task", () => {
    const id = store.createTask({ title: "Gone" }).id;
    store.deleteTask(id);
    expect(() => store.startFocus(id)).toThrow();
  });
});

describe("Someday with the star, batches, readiness, health and the trash", () => {
  it("parks and stars from one quick-add line, and per batch line", () => {
    const one = store.quickAdd({ line: "Buy milk someday !" }).task!;
    expect(one).toMatchObject({
      title: "Buy milk",
      someday: true,
      starred: true,
    });
    const res = store.quickAddBatch({
      lines: ["- Learn the piano someday", "- Call vendor ! tomorrow"],
    });
    expect(res.tasks!.map((t) => [t.title, t.someday, t.starred])).toEqual([
      ["Learn the piano", true, false],
      ["Call vendor", false, true],
    ]);
  });

  it("leaves parked tasks out of readiness and health", () => {
    const p = store.createProject({ name: "Alpha", stages: ["Pre"] });
    const [pre] = p.stages;
    store.updateStage(pre.id, { endDate: "2026-12-12" });
    const late = store.createTask({
      title: "late",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-10",
    });
    expect(store.getProject(p.id).health?.level).toBe("off_track");
    store.updateTask(late.id, { someday: true });
    const view = store.getProject(p.id);
    expect(view.readiness[0]).toMatchObject({ open: 0, warnings: [] });
    expect(view.health).toMatchObject({ level: "on_track", reasons: [] });
  });

  it("counts no trashed task in Someday", () => {
    const a = store.createTask({ title: "Parked", someday: true });
    store.createTask({ title: "Also parked", someday: true });
    expect(store.somedayCount()).toBe(2);
    store.deleteTask(a.id);
    expect(store.somedayCount()).toBe(1);
  });

  it("names a parked task as a duplicate, marked so", () => {
    const parked = store.createTask({
      title: "Renew the domain",
      someday: true,
    });
    const [item] = store.similarTasks({
      items: [{ title: "Renew the domain" }],
    }).items;
    expect(item!.similar).toEqual([
      expect.objectContaining({ id: parked.id, someday: true }),
    ]);
  });

  it("undoes parking and scheduling, single and bulk", () => {
    const a = store.createTask({ title: "a" }).id;
    const b = store.createTask({ title: "b" }).id;
    store.undo([token(() => store.updateTask(a, { someday: true }))]);
    expect(store.taskView(a).someday).toBe(false);
    const t = token(() => store.bulk({ ids: [a, b], action: "someday" }));
    expect(store.taskView(b).someday).toBe(true);
    store.undo([t]);
    expect([store.taskView(a).someday, store.taskView(b).someday]).toEqual([
      false,
      false,
    ]);
    store.updateTask(a, { someday: true });
    const due = store.taskView(a).dueDate;
    store.undo([
      token(() =>
        store.bulk({ ids: [a], action: "schedule", dueDate: "2026-12-20" }),
      ),
    ]);
    expect(store.taskView(a)).toMatchObject({ someday: true, dueDate: due });
  });
});

describe("checklists, talking points and the trash", () => {
  it("refuses to apply a checklist to a trashed task", () => {
    const c = store.createChecklist({
      name: "Release",
      items: [{ title: "Tag" }],
    });
    const task = store.createTask({ title: "Ship" });
    store.deleteTask(task.id);
    expect(() => store.applyChecklist(c.id, task.id)).toThrow();
  });

  it("shows a point's trashed task as no link, and links it again on restore", () => {
    const jess = store.createPerson({ name: "Jess" });
    const task = store.createTask({ title: "Budget for Q1" });
    store.addTalkingPoint(jess.id, { taskId: task.id });
    store.deleteTask(task.id);
    expect(store.talkingPoints(jess.id).open[0]).toMatchObject({
      taskId: null,
      task: null,
    });
    store.restoreTask(task.id);
    expect(store.talkingPoints(jess.id).open[0]).toMatchObject({
      taskId: task.id,
      task: { id: task.id },
    });
    store.deleteTask(task.id);
    store.deleteTaskForever(task.id);
    expect(store.talkingPoints(jess.id).open[0]).toMatchObject({
      text: "Budget for Q1",
      taskId: null,
    });
  });
});
