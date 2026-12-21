import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeEvent } from "@taskbook/contracts";
import { GOOGLE_DOC_FIXTURE } from "@taskbook/core/fixtures";
import { openNodeDatabase } from "./node";
import { MIGRATIONS, SCHEMA_VERSION, migrate } from "./schema";
import { StoreError } from "./context";
import { readinessInputs } from "./reads";
import { Store } from "./store";
import { makeTestStore, TEST_NOW, type TestStore } from "./testing";

let t: TestStore;
let store: Store;

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
});

const historyCount = () =>
  Number(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM history")?.n);
const lastEvents = (n = 1) => store.history({ limit: n }).events;

describe("migrations", () => {
  it("brings a new database to the latest version and is idempotent", () => {
    const db = openNodeDatabase(":memory:");
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(
      db.get<{ user_version: number }>("PRAGMA user_version")?.user_version,
    ).toBe(SCHEMA_VERSION);
    const tables = db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )
      .map((r) => r.name);
    for (const name of [
      "projects",
      "stages",
      "tasks",
      "people",
      "task_people",
      "attachments",
      "comments",
      "history",
      "templates",
      "notifications",
      "settings",
      "meta",
    ]) {
      expect(tables).toContain(name);
    }
  });

  it("applies only the migrations a database has not seen", () => {
    const db = openNodeDatabase(":memory:");
    migrate(db);
    const next = [
      ...MIGRATIONS,
      {
        version: SCHEMA_VERSION + 1,
        name: "extra",
        up: "CREATE TABLE extra (x INTEGER);",
      },
    ];
    expect(migrate(db, next)).toBe(SCHEMA_VERSION + 1);
    expect(migrate(db, next)).toBe(SCHEMA_VERSION + 1);
    expect(() => migrate(db)).toThrow(/newer Taskbook/);
  });

  it("upgrades a version 1 database, keeping its tasks", () => {
    const db = openNodeDatabase(":memory:");
    migrate(db, [MIGRATIONS[0]]);
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    db.run(
      "INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('t', 'p', 'old', '2026-01-01T00:00:00.000Z', 'u')",
    );
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(
      db.get(
        "SELECT due_changed_at, reminder_changed_at FROM tasks WHERE id = 't'",
      ),
    ).toEqual({
      due_changed_at: "2026-01-01T00:00:00.000Z",
      reminder_changed_at: "2026-01-01T00:00:00.000Z",
    });
    expect(db.get("SELECT draft FROM tasks WHERE id = 't'")).toEqual({
      draft: "",
    });
  });

  it("rolls back a failing migration", () => {
    const db = openNodeDatabase(":memory:");
    migrate(db);
    const bad = [
      ...MIGRATIONS,
      {
        version: SCHEMA_VERSION + 1,
        name: "bad",
        up: "CREATE TABLE ok (x); NOT SQL;",
      },
    ];
    expect(() => migrate(db, bad)).toThrow();
    expect(
      db.get<{ user_version: number }>("PRAGMA user_version")?.user_version,
    ).toBe(SCHEMA_VERSION);
    expect(
      db.get("SELECT name FROM sqlite_master WHERE name = 'ok'"),
    ).toBeUndefined();
  });
});

describe("seeding", () => {
  it("creates one Inbox and the example template, once", () => {
    const dir = mkdtempSync(join(tmpdir(), "taskbook-store-"));
    try {
      const file = join(dir, "t.sqlite");
      const a = makeTestStore(undefined, file).store;
      expect(a.listProjects().filter((p) => p.isInbox)).toHaveLength(1);
      const templates = a.listTemplates();
      expect(templates.map((x) => x.name)).toEqual(["Feature release"]);
      a.deleteTemplate(templates[0].id);
      a.close();
      const b = makeTestStore(undefined, file).store;
      expect(b.listProjects().filter((p) => p.isInbox)).toHaveLength(1);
      expect(b.listTemplates()).toEqual([]);
      b.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("tasks without a due date (from older builds)", () => {
  it("are dated when the store opens: open today, closed when completed", () => {
    const dir = mkdtempSync(join(tmpdir(), "taskbook-store-"));
    try {
      const file = join(dir, "t.sqlite");
      const a = makeTestStore(undefined, file).store;
      const open = a.createTask({ title: "open" });
      const sub = a.createTask({ title: "sub", parentId: open.id });
      const done = a.createTask({ title: "done", status: "done" });
      const dated = a.createTask({ title: "dated", dueDate: "2026-12-20" });
      // What an older build could leave behind.
      a.db.run(
        "UPDATE tasks SET due_date = NULL, due_time = NULL WHERE id IN (?, ?, ?)",
        [open.id, sub.id, done.id],
      );
      a.db.run("UPDATE tasks SET completed_at = ? WHERE id = ?", [
        "2026-11-03T23:30:00.000Z", // 4 Nov in Warsaw
        done.id,
      ]);
      a.close();

      const b = makeTestStore("2026-12-16T09:00:00.000Z", file).store;
      const due = (id: string) => b.getTask(id).task.dueDate;
      expect(due(open.id)).toBe("2026-12-16");
      expect(due(sub.id)).toBe("2026-12-16");
      expect(due(done.id)).toBe("2026-11-04");
      expect(due(dated.id)).toBe("2026-12-20");
      expect(b.getTask(open.id).history[0]).toMatchObject({
        actor: "system",
        kind: "due_changed",
        summary: "Due date set to 2026-12-16",
      });
      expect(
        b
          .agenda(7)
          .dueToday.map((x) => x.title)
          .sort(),
      ).toEqual(["open", "sub"]);
      // Nothing left to do on the next open.
      expect(b.fillMissingDueDates()).toBe(0);
      b.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("are dated when an old backup is restored", () => {
    const task = store.createTask({ title: "x" });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    for (const row of backup.data.tasks) {
      row.dueDate = null;
      row.dueTime = null;
    }
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.getTask(task.id).task.dueDate).toBe("2026-12-14");
  });
});

describe("every mutation writes history in the same transaction", () => {
  it.each<[string, (s: Store) => unknown, string]>([
    [
      "createProject",
      (s) => s.createProject({ name: "Alpha" }),
      "project_created",
    ],
    [
      "updateProject",
      (s) => s.updateProject(s.createProject({ name: "A" }).id, { name: "B" }),
      "project_changed",
    ],
    [
      "deleteProject",
      (s) => s.deleteProject(s.createProject({ name: "A" }).id),
      "project_deleted",
    ],
    [
      "createStage",
      (s) => s.createStage(s.inbox().id, { name: "Beta" }),
      "stage_created",
    ],
    [
      "updateStage",
      (s) =>
        s.updateStage(s.createStage(s.inbox().id, { name: "B" }).id, {
          name: "C",
        }),
      "stage_changed",
    ],
    [
      "deleteStage",
      (s) => s.deleteStage(s.createStage(s.inbox().id, { name: "B" }).id),
      "stage_deleted",
    ],
    [
      "addProjectLink",
      (s) => s.addProjectLink(s.inbox().id, { text: "QA-1" }),
      "attachment_added",
    ],
    ["createTask", (s) => s.createTask({ title: "x" }), "task_created"],
    [
      "updateTask",
      (s) => s.updateTask(s.createTask({ title: "x" }).id, { title: "y" }),
      "task_renamed",
    ],
    [
      "completeTask",
      (s) => s.completeTask(s.createTask({ title: "x" }).id),
      "task_completed",
    ],
    [
      "reopenTask",
      (s) => s.reopenTask(s.createTask({ title: "x", status: "done" }).id),
      "task_reopened",
    ],
    [
      "postponeTask",
      (s) => s.postponeTask(s.createTask({ title: "x" }).id, { days: 1 }),
      "due_changed",
    ],
    [
      "deleteTask",
      (s) => s.deleteTask(s.createTask({ title: "x" }).id),
      "task_trashed",
    ],
    [
      "restoreTask",
      (s) => {
        const id = s.createTask({ title: "x" }).id;
        s.deleteTask(id);
        return s.restoreTask(id);
      },
      "task_restored",
    ],
    [
      "deleteTaskForever",
      (s) => {
        const id = s.createTask({ title: "x" }).id;
        s.deleteTask(id);
        return s.deleteTaskForever(id);
      },
      "task_deleted",
    ],
    [
      "emptyTrash",
      (s) => {
        s.deleteTask(s.createTask({ title: "x" }).id);
        return s.emptyTrash();
      },
      "task_deleted",
    ],
    [
      "addPeople",
      (s) =>
        s.addPeople(s.createTask({ title: "x" }).id, { handles: ["jess"] }),
      "person_added",
    ],
    [
      "removePerson",
      (s) => {
        const task = s.createTask({ title: "x", handles: ["jess"] });
        return s.removePerson(task.id, task.personIds[0]);
      },
      "person_removed",
    ],
    [
      "addTaskAttachment",
      (s) =>
        s.addTaskAttachment(s.createTask({ title: "x" }).id, { text: "#beta" }),
      "attachment_added",
    ],
    [
      "removeAttachment",
      (s) =>
        s.removeAttachment(
          s.createTask({ title: "x", attachments: [{ text: "QA-1" }] })
            .attachments[0].id,
        ),
      "attachment_removed",
    ],
    [
      "setAttachmentStatus",
      (s) =>
        s.setAttachmentStatus(
          s.createTask({ title: "x", attachments: [{ text: "QA-1" }] })
            .attachments[0].id,
          "In Progress",
        ),
      "attachment_changed",
    ],
    [
      "addComment",
      (s) => s.addComment(s.createTask({ title: "x" }).id, "hello"),
      "comment_added",
    ],
    ["createPerson", (s) => s.createPerson({ name: "Maya" }), "person_created"],
    [
      "updatePerson",
      (s) =>
        s.updatePerson(s.createPerson({ name: "Maya" }).id, {
          email: "m@example.com",
        }),
      "person_changed",
    ],
    [
      "deletePerson",
      (s) => s.deletePerson(s.createPerson({ name: "Maya" }).id),
      "person_deleted",
    ],
    [
      "applyTemplate",
      (s) =>
        s.applyTemplate(s.listTemplates()[0].id, {
          projectId: s.inbox().id,
          anchorDate: "2027-03-03",
        }),
      "template_applied",
    ],
    [
      "createTemplate",
      (s) => s.createTemplate({ name: "T", kind: "stage", stages: [] }),
      "template_saved",
    ],
    [
      "updateTemplate",
      (s) => s.updateTemplate(s.listTemplates()[0].id, { name: "T2" }),
      "template_changed",
    ],
    [
      "deleteTemplate",
      (s) => s.deleteTemplate(s.listTemplates()[0].id),
      "template_deleted",
    ],
    [
      "saveTemplateFromProject",
      (s) =>
        s.saveTemplateFromProject(s.inbox().id, {
          name: "Copy",
          anchorDate: "2026-12-14",
        }),
      "template_saved",
    ],
    [
      "importMarkdown",
      (s) => s.importMarkdown("# P\n☐ a", { dryRun: false }),
      "import_applied",
    ],
    [
      "bulk",
      (s) =>
        s.bulk({
          ids: [s.createTask({ title: "x" }).id],
          action: "status",
          status: "waiting",
        }),
      "status_changed",
    ],
  ])("%s", (_name, run, kind) => {
    const before = historyCount();
    let event: ChangeEvent | null = null;
    store.onChange((e) => (event = e));
    run(store);
    expect(historyCount()).toBeGreaterThan(before);
    expect(lastEvents()[0].kind).toBe(kind);
    expect(lastEvents()[0].actor).toBe(
      kind === "import_applied" ? "import" : "user",
    );
    expect(event).not.toBeNull();
  });

  it("records the actor", () => {
    const task = store.createTask({ title: "from a model" }, "mcp");
    expect(store.getTask(task.id).history[0]).toMatchObject({
      actor: "mcp",
      kind: "task_created",
    });
  });

  it("writes nothing, history included, when a mutation fails", () => {
    const before = historyCount();
    const tasks = store.listTasks({ includeDone: true }).length;
    const events: ChangeEvent[] = [];
    store.onChange((e) => events.push(e));
    // The person is created first, then the bad date fails the whole thing.
    expect(() =>
      store.createTask({
        title: "x",
        handles: ["newbie"],
        dueDate: "2026-02-30",
      }),
    ).toThrow(StoreError);
    expect(historyCount()).toBe(before);
    expect(store.listTasks({ includeDone: true })).toHaveLength(tasks);
    expect(store.listPeople()).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe("tasks", () => {
  it("defaults to the Inbox and appends in order", () => {
    const a = store.createTask({ title: "  a   b " });
    const b = store.createTask({ title: "c" });
    expect(a).toMatchObject({
      title: "a b",
      projectId: store.inbox().id,
      status: "todo",
      sortOrder: 0,
    });
    expect(b.sortOrder).toBe(1);
  });

  it("validates fields", () => {
    expect(() => store.createTask({ title: " " })).toThrow(/title/);
    expect(() =>
      store.createTask({ title: "x", status: "nope" as never }),
    ).toThrow(/status/);
    expect(() =>
      store.createTask({ title: "x", reminderAt: "2026-12-14 10:00" }),
    ).toThrow(/reminderAt/);
    expect(() =>
      store.createTask({
        title: "x",
        recurrence: { kind: "weekly", weekdays: [] },
      }),
    ).toThrow(/weekdays/);
    expect(() => store.createTask({ title: "x", projectId: "nope" })).toThrow(
      /No project/,
    );
  });

  it("gives every new task a due date: today unless given", () => {
    const plain = store.createTask({ title: "x" });
    expect(plain.dueDate).toBe("2026-12-14");
    expect(store.createTask({ title: "y", dueDate: null }).dueDate).toBe(
      "2026-12-14",
    );
    // A time alone is today at that time.
    expect(store.createTask({ title: "z", dueTime: "16:00" })).toMatchObject({
      dueDate: "2026-12-14",
      dueTime: "16:00",
    });
    const sub = store.createTask({ title: "sub", parentId: plain.id });
    expect(sub.dueDate).toBe("2026-12-14");
    expect(store.agenda(7).dueToday.map((x) => x.title)).toEqual(
      expect.arrayContaining(["x", "y", "z", "sub"]),
    );
  });

  it("dates a task created closed the day it was completed", () => {
    const task = store.createTask({ title: "old", status: "done" });
    expect(task.dueDate).toBe("2026-12-14");
  });

  it("never removes a due date", () => {
    const task = store.createTask({ title: "x", dueDate: "2026-12-20" });
    expect(() => store.updateTask(task.id, { dueDate: null as never })).toThrow(
      /due date/,
    );
    expect(store.getTask(task.id).task.dueDate).toBe("2026-12-20");
    // Clearing only the time is fine.
    store.updateTask(task.id, { dueTime: "10:00" });
    expect(store.updateTask(task.id, { dueTime: null }).dueTime).toBeNull();
  });

  it("links @mentions in title and notes, creating people once", () => {
    const task = store.createTask({ title: "Ask @jess", notes: "cc @maya.k" });
    const people = store.listPeople();
    expect(people.map((p) => [p.handle, p.name])).toEqual([
      ["jess", "Jess"],
      ["maya.k", "Maya K"],
    ]);
    expect(task.personIds).toHaveLength(2);
    store.updateTask(task.id, { title: "Ask @jess and @bob" });
    expect(store.listPeople()).toHaveLength(3);
    expect(store.getTask(task.id).history.map((h) => h.kind)).toContain(
      "person_added",
    );
    expect(
      store.listPeople().find((p) => p.handle === "jess")?.openTaskCount,
    ).toBe(1);
  });

  it("logs due date changes from X to Y", () => {
    const task = store.createTask({ title: "x", dueDate: "2026-12-14" });
    store.updateTask(task.id, { dueDate: "2026-12-18", dueTime: "15:00" });
    expect(store.getTask(task.id).history[0].summary).toBe(
      "Due date changed from 2026-12-14 to 2026-12-18 15:00",
    );
  });

  it("does not write when nothing changed", () => {
    const task = store.createTask({ title: "x" });
    const before = historyCount();
    store.updateTask(task.id, { title: "x" });
    expect(historyCount()).toBe(before);
  });

  it("sets and clears completedAt", () => {
    const task = store.createTask({ title: "x" });
    expect(store.completeTask(task.id).completedAt).toBe(
      "2026-12-14T09:00:00.000Z",
    );
    expect(store.reopenTask(task.id).completedAt).toBeNull();
  });

  it("moving to another project clears the stage; subtasks follow", () => {
    const alpha = store.createProject({
      name: "Alpha",
      stages: ["Pre", "Beta"],
    });
    const beta = store.createProject({ name: "Beta", stages: ["Only"] });
    const parent = store.createTask({
      title: "p",
      projectId: alpha.id,
      stageId: alpha.stages[1].id,
    });
    const sub = store.createTask({ title: "s", parentId: parent.id });
    expect(sub).toMatchObject({
      projectId: alpha.id,
      stageId: alpha.stages[1].id,
    });
    store.updateTask(parent.id, { projectId: beta.id });
    expect(store.taskView(parent.id)).toMatchObject({
      projectId: beta.id,
      stageId: null,
    });
    expect(store.taskView(sub.id)).toMatchObject({
      projectId: beta.id,
      stageId: null,
    });
    expect(() =>
      store.updateTask(parent.id, { stageId: alpha.stages[0].id }),
    ).toThrow(/another project/);
    store.moveTask(parent.id, { stageId: beta.stages[0].id });
    expect(store.taskView(sub.id).stageId).toBe(beta.stages[0].id);
  });

  it("keeps subtasks one level deep", () => {
    const a = store.createTask({ title: "a" });
    const b = store.createTask({ title: "b", parentId: a.id });
    expect(() => store.createTask({ title: "c", parentId: b.id })).toThrow(
      /one level/,
    );
    expect(() => store.updateTask(a.id, { parentId: b.id })).toThrow(
      /one level/,
    );
    const c = store.createTask({ title: "c" });
    expect(() => store.updateTask(a.id, { parentId: c.id })).toThrow(
      /with subtasks/,
    );
    expect(() => store.updateTask(c.id, { parentId: c.id })).toThrow(
      /own subtask/,
    );
    expect(store.taskView(a.id)).toMatchObject({
      subtaskCount: 1,
      subtaskDoneCount: 0,
    });
  });

  it("postpones weekend-aware from today when overdue", () => {
    const late = store.createTask({ title: "x", dueDate: "2026-12-01" });
    expect(store.postponeTask(late.id, { days: 1 }).dueDate).toBe("2026-12-15");
    const fri = store.createTask({ title: "y", dueDate: "2026-12-18" });
    expect(store.postponeTask(fri.id, { days: 1 }).dueDate).toBe("2026-12-21");
    expect(store.postponeTask(fri.id, { to: "2026-12-26" }).dueDate).toBe(
      "2026-12-26",
    );
    expect(store.postponeTask(fri.id, { nextMonday: true }).dueDate).toBe(
      "2026-12-28",
    );
    expect(() => store.postponeTask(fri.id, {} as never)).toThrow(
      /days, weeks/,
    );
  });

  it("reorders within a list", () => {
    const [a, b, c] = ["a", "b", "c"].map((title) =>
      store.createTask({ title }),
    );
    store.moveTask(c.id, { index: 0 });
    expect(store.listTasks({}, "manual").map((x) => x.title)).toEqual([
      "c",
      "a",
      "b",
    ]);
    store.moveTask(c.id, { index: 99 });
    expect(store.listTasks({}, "manual").map((x) => x.title)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(lastEvents()[0].kind).toBe("reordered");
    void a;
    void b;
  });

  it("deletes a task to the trash with its subtasks, logging each", () => {
    const a = store.createTask({ title: "a" });
    store.createTask({ title: "b", parentId: a.id });
    store.deleteTask(a.id);
    expect(store.listTasks({ includeDone: true })).toEqual([]);
    expect(lastEvents(2).map((e) => e.kind)).toEqual([
      "task_trashed",
      "task_trashed",
    ]);
  });

  it("detects attachment kinds from pasted text", () => {
    const task = store.createTask({
      title: "x",
      attachments: [
        {
          text: "https://acme.slack.com/archives/C0C1SBQSPC4/p1796813696961559",
        },
        { text: "ABC-1" },
        { kind: "link", url: "https://example.com", title: "Ex" },
      ],
    });
    expect(task.attachments.map((a) => a.kind)).toEqual([
      "slack_message",
      "jira",
      "link",
    ]);
    expect(() =>
      store.addTaskAttachment(task.id, { text: "not a link" }),
    ).toThrow(/not a URL/);
  });

  it("runs bulk actions", () => {
    const ids = ["a", "b"].map(
      (title) => store.createTask({ title, dueDate: "2026-12-14" }).id,
    );
    const p = store.createProject({ name: "P" });
    store.bulk({ ids, action: "postpone", by: { days: 1 } });
    expect(store.listTasks().map((x) => x.dueDate)).toEqual([
      "2026-12-15",
      "2026-12-15",
    ]);
    store.bulk({ ids, action: "move", projectId: p.id });
    expect(store.getProject(p.id).counts.open).toBe(2);
    store.bulk({ ids, action: "status", status: "done" });
    expect(store.getProject(p.id).counts.done).toBe(2);
    expect(store.bulk({ ids, action: "delete" })).toEqual(ids);
    expect(() => store.bulk({ ids: ["nope"], action: "delete" })).toThrow(
      /No task/,
    );
  });

  it("adds comments with time and actor", () => {
    const task = store.createTask({ title: "x" });
    store.addComment(task.id, "first", "mcp");
    const detail = store.getTask(task.id);
    expect(detail.comments).toMatchObject([
      { text: "first", actor: "mcp", createdAt: "2026-12-14T09:00:00.000Z" },
    ]);
    expect(detail.task.commentCount).toBe(1);
    expect(() => store.addComment(task.id, "  ")).toThrow(/text/);
  });
});

describe("recurrence", () => {
  it("creates the next occurrence once, with people, links and subtasks", () => {
    const task = store.createTask({
      title: "Weekly sync @jess",
      dueDate: "2026-12-14",
      dueTime: "10:00",
      reminderAt: "2026-12-14T09:30",
      recurrence: { kind: "weekly", weekdays: [1] },
      attachments: [{ text: "#sync" }],
    });
    store.createTask({
      title: "Agenda",
      parentId: task.id,
      dueDate: "2026-12-13",
    });
    store.completeTask(task.id);
    const open = store.listTasks({ parentId: null });
    expect(open).toHaveLength(1);
    const next = open[0];
    expect(next).toMatchObject({
      title: "Weekly sync @jess",
      dueDate: "2026-12-21",
      dueTime: "10:00",
      reminderAt: "2026-12-21T09:30",
      status: "todo",
      recurrence: { kind: "weekly", weekdays: [1] },
      subtaskCount: 1,
    });
    expect(next.personIds).toEqual(task.personIds);
    expect(next.attachments.map((a) => a.channel)).toEqual(["#sync"]);
    expect(store.listTasks({ parentId: next.id })[0].dueDate).toBe(
      "2026-12-20",
    );

    // Reopen and complete again: no second copy.
    store.reopenTask(task.id);
    store.completeTask(task.id);
    expect(store.listTasks({ parentId: null })).toHaveLength(1);
    expect(store.listTasks({ parentId: null, includeDone: true })).toHaveLength(
      2,
    );
  });

  it("rolls a long-overdue occurrence forward to today", () => {
    const task = store.createTask({
      title: "daily",
      dueDate: "2026-12-01",
      recurrence: { kind: "daily" },
    });
    store.completeTask(task.id);
    expect(store.listTasks()[0].dueDate).toBe("2026-12-14");
  });

  it("folds missed occurrences into the latest one", () => {
    // A weekly Monday update, last due 23 Nov; away three weeks.
    t.setNow("2026-11-20T09:00:00.000Z");
    const task = store.createTask({
      title: "Wiki update",
      dueDate: "2026-11-23",
      reminderAt: "2026-11-23T08:30",
      recurrence: { kind: "weekly", weekdays: [1] },
    });
    const sub = store.createTask({
      title: "Check links",
      parentId: task.id,
      dueDate: "2026-11-22",
    });
    const changes: ChangeEvent[] = [];
    store.onChange((e) => changes.push(e));

    // Late, but the next Monday has not come yet: just overdue.
    t.setNow("2026-11-27T09:00:00.000Z");
    expect(store.catchUpRecurring()).toEqual([]);
    expect(changes).toEqual([]);

    t.setNow(TEST_NOW); // Monday 14 Dec
    expect(store.catchUpRecurring()).toEqual([task.id]);
    expect(store.catchUpRecurring()).toEqual([]);
    expect(store.listTasks({ parentId: null })).toHaveLength(1);
    expect(store.getTask(task.id).task).toMatchObject({
      dueDate: "2026-12-14",
      reminderAt: "2026-12-14T08:30",
      status: "todo",
    });
    expect(store.getTask(sub.id).task.dueDate).toBe("2026-12-13");
    const event = store.getTask(task.id).history[0];
    expect(event).toMatchObject({
      kind: "occurrences_missed",
      actor: "system",
      summary:
        "Missed 3 occurrences (2026-11-23, 2026-11-30, 2026-12-07); now due 2026-12-14",
    });
    expect(changes.map((c) => c.actor)).toEqual(["system"]);

    // Marking it done covers them all: the next one is next Monday, and it
    // knows the one before was done.
    store.completeTask(task.id);
    const [next] = store.listTasks({ parentId: null });
    expect(next.dueDate).toBe("2026-12-21");
    expect(next.previous).toEqual({
      id: task.id,
      dueDate: "2026-12-14",
      completedAt: TEST_NOW,
    });
    expect(store.getTask(task.id).task.previous).toBeNull();
  });

  it("leaves closed and non-repeating tasks alone", () => {
    t.setNow("2026-11-20T09:00:00.000Z");
    const rule = { kind: "daily" as const };
    store.createTask({ title: "plain", dueDate: "2026-11-21" });
    store.createTask({
      title: "cancelled",
      dueDate: "2026-11-21",
      status: "cancelled",
      recurrence: rule,
    });
    t.setNow(TEST_NOW);
    expect(store.catchUpRecurring()).toEqual([]);
  });

  it("dates from today when the task had no due date", () => {
    const task = store.createTask({
      title: "x",
      recurrence: { kind: "every_n_days", n: 3 },
    });
    store.completeTask(task.id);
    expect(store.listTasks()[0].dueDate).toBe("2026-12-17");
  });
  it("dates an after-done repeat from the completion day, reminder too", () => {
    // Due 1 Dec, done today (14 Dec): two weeks from today, not from the 1st.
    const task = store.createTask({
      title: "Haircut",
      dueDate: "2026-12-01",
      reminderAt: "2026-12-01T09:00",
      recurrence: { kind: "after_done", n: 2, unit: "week" },
    });
    store.completeTask(task.id);
    expect(store.listTasks()[0]).toMatchObject({
      dueDate: "2026-12-28",
      reminderAt: "2026-12-28T09:00",
      recurrence: { kind: "after_done", n: 2, unit: "week" },
    });
  });

  it("never catches up an after-done repeat, but does a last-Friday one", () => {
    t.setNow("2026-09-01T09:00:00.000Z");
    const after = store.createTask({
      title: "Water plants",
      dueDate: "2026-09-02",
      recurrence: { kind: "after_done", n: 3, unit: "day" },
    });
    const lastFriday = store.createTask({
      title: "Payroll",
      dueDate: "2026-09-25",
      recurrence: { kind: "monthly_weekday", weekday: 5, nth: -1 },
    });
    t.setNow(TEST_NOW);
    expect(store.catchUpRecurring()).toEqual([lastFriday.id]);
    expect(store.getTask(after.id).task.dueDate).toBe("2026-09-02");
    expect(store.getTask(lastFriday.id).task.dueDate).toBe("2026-11-27");
    store.completeTask(lastFriday.id);
    expect(
      store.listTasks({ parentId: null }).find((x) => x.title === "Payroll")
        ?.dueDate,
    ).toBe("2026-12-25");
  });

  it("refuses a malformed rich rule and stores a canonical one", () => {
    expect(() =>
      store.createTask({
        title: "x",
        recurrence: { kind: "monthly_weekday", weekday: 2, nth: 5 } as never,
      }),
    ).toThrow(StoreError);
    const task = store.createTask({
      title: "Close books",
      recurrence: { kind: "monthly_last_day", months: 1 },
    });
    expect(task.recurrence).toEqual({ kind: "monthly_last_day" });
    expect(
      store.quickAdd({ line: "Invoice end of every month" }).task!.recurrence,
    ).toEqual({ kind: "monthly_last_day" });
  });
});

describe("drafts", () => {
  it("are kept, changed and cleared with history, and link nobody", () => {
    const task = store.createTask({
      title: "Reply to the vendor",
      draft: "Hi @jess,\nthe build is ready.",
    });
    expect(task.draft).toBe("Hi @jess,\nthe build is ready.");
    expect(store.listPeople()).toEqual([]);
    expect(store.taskView(task.id).draft).toBe(task.draft);

    store.updateTask(task.id, { draft: "Hi, done." });
    expect(lastEvents()[0]).toMatchObject({
      kind: "draft_changed",
      summary: "Draft changed",
      before: "Hi @jess,\nthe build is ready.",
      after: "Hi, done.",
    });
    store.updateTask(task.id, { draft: "" });
    expect(lastEvents()[0].summary).toBe("Draft cleared");
    expect(store.getTask(task.id).task.draft).toBe("");
    expect(store.createTask({ title: "No draft" }).draft).toBe("");
  });

  it("must be text", () => {
    expect(() =>
      store.createTask({ title: "x", draft: 5 as unknown as string }),
    ).toThrow(/draft must be text/);
  });

  it("carry over to the next occurrence and through templates", () => {
    const task = store.createTask({
      title: "Weekly report",
      dueDate: "2026-12-14",
      recurrence: { kind: "weekly", weekdays: [1] },
      draft: "This week:",
    });
    store.completeTask(task.id);
    expect(store.listTasks({ parentId: null })[0].draft).toBe("This week:");

    const p = store.createProject({ name: "P" });
    store.createTask({ title: "Ping", projectId: p.id, draft: "Ready?" });
    const tpl = store.saveTemplateFromProject(p.id, {
      name: "T",
      anchorDate: "2026-12-14",
    });
    expect(tpl.stages[0].tasks[0]).toMatchObject({ draft: "Ready?" });
    const res = store.createProjectFromTemplate(tpl.id, {
      anchorDate: "2027-01-04",
      name: "Q",
    });
    expect(store.listTasks({ projectId: res.projectId })[0].draft).toBe(
      "Ready?",
    );
  });

  it("restore from a backup made before drafts as none", () => {
    const task = store.createTask({ title: "x" });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    for (const row of backup.data.tasks) delete row.draft;
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.getTask(task.id).task.draft).toBe("");
  });
});

describe("Jira statuses", () => {
  const jiraTask = (title = "Ship it", link = "ABC-7") =>
    store.createTask({ title, attachments: [{ text: link }] });

  it("upgrades a version 3 database: attachments have no status", () => {
    const db = openNodeDatabase(":memory:");
    migrate(db, MIGRATIONS.slice(0, 3));
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    db.run(
      "INSERT INTO attachments (id, project_id, kind, key, created_at) VALUES ('a', 'p', 'jira', 'QA-1', 'c')",
    );
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(
      db.get(
        "SELECT status, status_updated_at FROM attachments WHERE id = 'a'",
      ),
    ).toEqual({ status: "", status_updated_at: null });
  });

  it("new attachments start without one", () => {
    expect(jiraTask().attachments[0]).toMatchObject({
      key: "ABC-7",
      status: "",
      statusUpdatedAt: null,
    });
  });

  it("sets, re-confirms and clears a status, with history only on a change", () => {
    const task = jiraTask();
    const id = task.attachments[0].id;
    const before = historyCount();
    const set = store.setAttachmentStatus(id, "  In   Progress ", "mcp");
    expect(set).toMatchObject({
      status: "In Progress",
      statusUpdatedAt: TEST_NOW,
    });
    expect(lastEvents()[0]).toMatchObject({
      kind: "attachment_changed",
      actor: "mcp",
      taskId: task.id,
      summary: "ABC-7 is In Progress",
      before: { key: "ABC-7", status: "" },
      after: { key: "ABC-7", status: "In Progress" },
    });
    expect(historyCount()).toBe(before + 1);

    // The same status again: stamped, not logged.
    t.setNow("2026-12-15T08:00:00.000Z");
    expect(store.setAttachmentStatus(id, "In Progress").statusUpdatedAt).toBe(
      "2026-12-15T08:00:00.000Z",
    );
    expect(historyCount()).toBe(before + 1);
    expect(store.taskView(task.id).attachments[0].statusUpdatedAt).toBe(
      "2026-12-15T08:00:00.000Z",
    );

    store.setAttachmentStatus(id, "Done");
    expect(lastEvents()[0].summary).toBe("ABC-7 is now Done (was In Progress)");
    expect(store.setAttachmentStatus(id, null)).toMatchObject({
      status: "",
      statusUpdatedAt: null,
    });
    expect(lastEvents()[0].summary).toBe("Cleared the status of ABC-7");
  });

  it("works on a project's Jira link", () => {
    const link = store.addProjectLink(store.inbox().id, { text: "QA-1" });
    store.setAttachmentStatus(link.id, "Backlog");
    expect(store.getProject(store.inbox().id).links[0].status).toBe("Backlog");
    expect(lastEvents()[0]).toMatchObject({
      kind: "attachment_changed",
      entity: "project",
    });
  });

  it("refuses other kinds, unknown ids and non-text", () => {
    const task = store.createTask({
      title: "x",
      attachments: [{ text: "#beta" }],
    });
    expect(() =>
      store.setAttachmentStatus(task.attachments[0].id, "Done"),
    ).toThrow(/Only Jira/);
    expect(() => store.setAttachmentStatus("nope", "Done")).toThrow(StoreError);
    const jira = jiraTask().attachments[0].id;
    expect(() =>
      store.setAttachmentStatus(jira, 5 as unknown as string),
    ).toThrow(/must be text/);
    expect(
      store.setAttachmentStatus(jira, "x".repeat(100)).status,
    ).toHaveLength(60);
  });

  it("sets one ticket on several tasks in one change", () => {
    const a = jiraTask("A");
    const b = jiraTask("B");
    const changes: ChangeEvent[] = [];
    store.onChange((e) => changes.push(e));
    const ids = store.jiraLinks({ key: "ABC-7" }).map((x) => x.id);
    expect(ids).toEqual([a.attachments[0].id, b.attachments[0].id]);
    store.setAttachmentStatuses(ids, "Code Review", "mcp");
    expect(changes).toHaveLength(1);
    expect(changes[0].taskIds.sort()).toEqual([a.id, b.id].sort());
    expect(store.taskView(b.id).attachments[0].status).toBe("Code Review");
  });

  it("lists Jira links on open tasks and live projects", () => {
    const open = jiraTask("Open", "QA-1");
    const done = jiraTask("Done", "QA-2");
    store.completeTask(done.id);
    store.createTask({ title: "Plain", attachments: [{ text: "#beta" }] });
    const p = store.createProject({ name: "Old" });
    store.addProjectLink(p.id, { text: "QA-3" });
    const live = store.addProjectLink(store.inbox().id, { text: "QA-4" });
    expect(store.jiraLinks().map((x) => x.key)).toEqual([
      "QA-1",
      "QA-3",
      "QA-4",
    ]);
    store.updateProject(p.id, { status: "archived" });
    expect(store.jiraLinks().map((x) => x.id)).toEqual([
      open.attachments[0].id,
      live.id,
    ]);
    expect(store.jiraLinks({ includeClosed: true })).toHaveLength(4);
  });

  it("a repeating task's next occurrence keeps the status", () => {
    const task = store.createTask({
      title: "Weekly",
      recurrence: { kind: "daily" },
      attachments: [{ text: "QA-9" }],
    });
    store.setAttachmentStatus(task.attachments[0].id, "In Progress");
    store.completeTask(task.id);
    const next = store.listTasks({ parentId: null })[0];
    expect(next.id).not.toBe(task.id);
    expect(next.attachments[0]).toMatchObject({
      key: "QA-9",
      status: "In Progress",
      statusUpdatedAt: TEST_NOW,
    });
  });

  it("travels with a backup; an older backup restores none", () => {
    const task = jiraTask();
    store.setAttachmentStatus(task.attachments[0].id, "Done");
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.taskView(task.id).attachments[0]).toMatchObject({
      status: "Done",
      statusUpdatedAt: TEST_NOW,
    });
    for (const a of backup.data.attachments) {
      delete a.status;
      delete a.statusUpdatedAt;
    }
    const older = makeTestStore().store;
    older.restoreBackup(backup);
    expect(older.taskView(task.id).attachments[0]).toMatchObject({
      status: "",
      statusUpdatedAt: null,
    });
  });

  it("applies statuses read from Jira in one change, by Taskbook", () => {
    const a = jiraTask("A", "QA-1");
    const b = jiraTask("B", "QA-2");
    const closed = jiraTask("C", "QA-1");
    store.completeTask(closed.id);
    store.setAttachmentStatus(b.attachments[0].id, "Done");
    const changes: ChangeEvent[] = [];
    store.onChange((e) => changes.push(e));
    t.setNow("2026-12-14T10:00:00.000Z");
    expect(
      store.applyJiraStatuses({
        "QA-1": "In Progress",
        "QA-2": "Done",
        "QA-9": "x",
      }),
    ).toBe(1);
    expect(changes).toHaveLength(1);
    expect(changes[0].actor).toBe("system");
    expect(store.taskView(a.id).attachments[0].status).toBe("In Progress");
    // Unchanged: only the time moves.
    expect(store.taskView(b.id).attachments[0]).toMatchObject({
      status: "Done",
      statusUpdatedAt: "2026-12-14T10:00:00.000Z",
    });
    // Done tasks are left as they were.
    expect(store.taskView(closed.id).attachments[0].status).toBe("");
    expect(lastEvents()[0]).toMatchObject({
      kind: "attachment_changed",
      actor: "system",
    });
  });

  it("validates the Jira settings", () => {
    expect(
      store.updateSettings({
        jira: {
          site: "acme.atlassian.net/browse/QA-1",
          email: " me@example.com ",
          refreshMinutes: 60,
        },
      }).jira,
    ).toEqual({
      enabled: true,
      site: "https://acme.atlassian.net",
      email: "me@example.com",
      refreshMinutes: 60,
    });
    expect(() =>
      store.updateSettings({ jira: { site: "http://x.atlassian.net" } }),
    ).toThrow(/https/);
    expect(() => store.updateSettings({ jira: { email: "nope" } })).toThrow(
      /email/,
    );
    expect(() =>
      store.updateSettings({ jira: { refreshMinutes: 5 as 15 } }),
    ).toThrow(/15, 30, 60/);
    expect(() =>
      store.updateSettings({ jira: { token: "x" } as never }),
    ).toThrow(/own endpoint/);
  });

  it("is not undoable", () => {
    store.setAttachmentStatus(jiraTask().attachments[0].id, "Done");
    expect(() => store.undoHistory(lastEvents()[0].id)).toThrow(
      /cannot be undone/,
    );
  });
});

describe("projects and stages", () => {
  it("protects the Inbox", () => {
    const inbox = store.inbox();
    expect(() => store.updateProject(inbox.id, { status: "archived" })).toThrow(
      /Inbox/,
    );
    expect(() => store.deleteProject(inbox.id)).toThrow(/Inbox/);
  });

  it("counts tasks and finds the next deadline", () => {
    const p = store.createProject({ name: "P" });
    store.createTask({ title: "late", projectId: p.id, dueDate: "2026-12-01" });
    store.createTask({
      title: "today",
      projectId: p.id,
      dueDate: "2026-12-14",
    });
    store.createTask({
      title: "later",
      projectId: p.id,
      dueDate: "2026-12-20",
      dueTime: "10:00",
    });
    store.createTask({ title: "done", projectId: p.id, status: "done" });
    const view = store.getProject(p.id);
    expect(view.counts).toEqual({
      total: 4,
      open: 3,
      overdue: 1,
      dueToday: 1,
      someday: 0,
      done: 1,
    });
    expect(view.nextDue).toMatchObject({
      title: "today",
      dueDate: "2026-12-14",
    });
  });

  it("orders, reorders and deletes stages; tasks keep their project", () => {
    const p = store.createProject({ name: "P", stages: ["A", "B"] });
    const c = store.createStage(p.id, { name: "C", index: 0 });
    expect(store.getProject(p.id).stages.map((s) => s.name)).toEqual([
      "C",
      "A",
      "B",
    ]);
    store.reorderStages(p.id, [p.stages[1].id]);
    expect(store.getProject(p.id).stages.map((s) => s.name)).toEqual([
      "B",
      "C",
      "A",
    ]);
    const task = store.createTask({
      title: "x",
      projectId: p.id,
      stageId: c.id,
    });
    store.deleteStage(c.id);
    expect(store.taskView(task.id)).toMatchObject({
      projectId: p.id,
      stageId: null,
    });
    expect(store.getTask(task.id).history[0].summary).toBe(
      'Removed from stage "C" (stage deleted)',
    );
  });

  it("reorders projects with the Inbox always first", () => {
    const a = store.createProject({ name: "A" });
    const b = store.createProject({ name: "B" });
    store.reorderProjects([b.id, a.id]);
    expect(store.listProjects().map((p) => p.name)).toEqual([
      "Inbox",
      "B",
      "A",
    ]);
  });

  it("hides archived projects unless asked", () => {
    store.createProject({ name: "Old", status: "archived" });
    expect(store.listProjects().map((p) => p.name)).toEqual(["Inbox"]);
    expect(store.listProjects({ includeArchived: true })).toHaveLength(2);
  });
});

describe("people", () => {
  it("makes unique handles and refuses taken ones", () => {
    expect(store.createPerson({ name: "Jess Smith" }).handle).toBe("jess");
    expect(store.createPerson({ name: "Jess Brown" }).handle).toBe("jessb");
    expect(() => store.createPerson({ name: "X", handle: "@jess" })).toThrow(
      /taken/,
    );
    expect(() => store.createPerson({ name: "" })).toThrow(/name/);
  });

  it("resolves a full name given as a handle to the existing person", () => {
    const jess = store.createPerson({ name: "Jess Smith", handle: "jsmith" });
    const task = store.createTask({ title: "x", handles: ["Jess Smith"] });
    expect(task.personIds).toEqual([jess.id]);
  });

  it("lists a person's open tasks", () => {
    const task = store.createTask({ title: "Ask @jess" });
    store.createTask({ title: "Done @jess", status: "done" });
    const jess = store.listPeople()[0];
    expect(store.getPerson(jess.id).openTasks.map((x) => x.id)).toEqual([
      task.id,
    ]);
  });
});

describe("templates", () => {
  it("creates a project from the example template", () => {
    const tpl = store.listTemplates()[0];
    const res = store.createProjectFromTemplate(tpl.id, {
      anchorDate: "2027-03-03",
      name: "Launch",
    });
    const project = store.getProject(res.projectId);
    expect(project.name).toBe("Launch");
    expect(project.stages.map((s) => s.name)).toEqual([
      "Pre-production",
      "Production",
      "Beta",
      "Release",
    ]);
    expect(res.taskIds).toHaveLength(tpl.taskCount);
    const release = store
      .listTasks({ projectId: project.id, text: "Release" })
      .find((x) => x.title === "Release");
    expect(release?.dueDate).toBe("2027-03-03");
    expect(store.getTask(release!.id).history[0].summary).toBe(
      'Created from template "Feature release"',
    );
  });

  it("applies a stage template into an existing stage, and reuses stages by name", () => {
    const p = store.createProject({ name: "P", stages: ["beta"] });
    const tpl = store.createTemplate({
      name: "Beta checklist",
      kind: "stage",
      stages: [
        {
          name: "Beta",
          tasks: [
            { title: "Build", offsetDays: 1, people: ["qa"] },
            { title: "Undated" },
          ],
        },
      ],
    });
    const a = store.applyTemplate(tpl.id, {
      projectId: p.id,
      anchorDate: "2026-12-18",
    });
    expect(a.stageIds).toEqual([p.stages[0].id]);
    const build = store.taskView(a.taskIds[0]);
    // Friday + 1 = Saturday with weekend "keep" (default).
    expect(build).toMatchObject({
      dueDate: "2026-12-19",
      stageId: p.stages[0].id,
    });
    expect(store.listPeople().map((x) => x.handle)).toEqual(["qa"]);
    const other = store.createStage(p.id, { name: "Other" });
    const b = store.applyTemplate(tpl.id, {
      projectId: p.id,
      anchorDate: "2026-12-18",
      stageId: other.id,
    });
    expect(store.taskView(b.taskIds[0]).stageId).toBe(other.id);
    expect(() =>
      store.applyTemplate(tpl.id, { projectId: p.id, anchorDate: "soon" }),
    ).toThrow(/anchorDate/);
  });

  it("saves a project as a template that recreates it", () => {
    const p = store.createProject({ name: "Src", stages: ["One"] });
    const parent = store.createTask({
      title: "Parent @jess",
      projectId: p.id,
      stageId: p.stages[0].id,
      dueDate: "2026-12-16",
      dueTime: "11:00",
      attachments: [{ text: "QA-9" }],
    });
    store.createTask({ title: "Sub", parentId: parent.id });
    store.createTask({
      title: "Loose",
      projectId: p.id,
      dueDate: "2026-12-13",
    });
    store.createTask({
      title: "Dropped",
      projectId: p.id,
      status: "cancelled",
    });
    const tpl = store.saveTemplateFromProject(p.id, {
      name: "Copy",
      anchorDate: "2026-12-14",
    });
    expect(tpl.kind).toBe("project");
    expect(tpl.stages.map((s) => s.name)).toEqual(["", "One"]);
    expect(tpl.stages[1].tasks[0]).toMatchObject({
      title: "Parent @jess",
      offsetDays: 2,
      time: "11:00",
      people: ["jess"],
    });
    const res = store.createProjectFromTemplate(tpl.id, {
      anchorDate: "2027-01-04",
      name: "Dest",
    });
    const tasks = store.listTasks({ projectId: res.projectId });
    expect(tasks.map((x) => [x.title, x.dueDate])).toEqual([
      ["Loose", "2027-01-03"],
      // Created without a date, so today: the anchor day, offset 0.
      ["Sub", "2027-01-04"],
      ["Parent @jess", "2027-01-06"],
    ]);
    expect(
      tasks.find((x) => x.title.startsWith("Parent"))?.attachments[0].key,
    ).toBe("QA-9");

    const stageTpl = store.saveTemplateFromProject(p.id, {
      name: "One only",
      anchorDate: "2026-12-14",
      stageId: p.stages[0].id,
    });
    expect(stageTpl).toMatchObject({
      kind: "stage",
      stages: [{ name: "One" }],
    });
  });
});

describe("Google Doc import", () => {
  it("previews without writing", () => {
    const before = historyCount();
    const events: ChangeEvent[] = [];
    store.onChange((e) => events.push(e));
    const report = store.importMarkdown(GOOGLE_DOC_FIXTURE);
    expect(report.dryRun).toBe(true);
    expect(report.created).toMatchObject({
      projects: 4,
      stages: 1,
      tasks: 11,
      attachments: 3,
    });
    expect(historyCount()).toBe(before);
    expect(store.listProjects({ includeArchived: true })).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it("applies, and a second import creates nothing", () => {
    const first = store.importMarkdown(GOOGLE_DOC_FIXTURE, { dryRun: false });
    expect(first.created.tasks).toBe(11);
    expect(first.existingTasks).toBe(0);
    const projects = store.listProjects({ includeArchived: true });
    expect(projects.map((p) => p.name).sort()).toEqual([
      "Alpha",
      "History (imported)",
      "Inbox",
      "Ping",
      "Recurring",
    ]);
    expect(projects.find((p) => p.name === "History (imported)")?.status).toBe(
      "archived",
    );

    const alpha = projects.find((p) => p.name === "Alpha")!;
    const done = store.listTasks({ projectId: alpha.id, status: ["done"] });
    expect(done.map((x) => x.title).sort()).toEqual([
      "Ask Maya about the release date",
      "Get the build for the squad playtest",
      "Post on #alpha-squad: first playable build",
    ]);
    expect(store.getTask(done[0].id).history[0]).toMatchObject({
      actor: "import",
      summary: "Imported from the Google Doc",
    });

    const second = store.importMarkdown(GOOGLE_DOC_FIXTURE, { dryRun: false });
    expect(second.created).toEqual({
      projects: 0,
      stages: 0,
      tasks: 0,
      attachments: 0,
      people: 0,
    });
    expect(second.existingTasks).toBe(11);
    expect(store.listTasks({ includeDone: true })).toHaveLength(11);
  });

  it("merges into an existing project by name", () => {
    store.createProject({ name: "alpha" });
    const report = store.importMarkdown("# Alpha\n☐ one", { dryRun: false });
    expect(report.projects[0]).toMatchObject({
      name: "alpha",
      created: false,
      newTasks: 1,
    });
  });
});

describe("backup", () => {
  it("drops a repeat rule it cannot read, and the scheduler keeps going", () => {
    t.setNow("2026-09-01T09:00:00.000Z");
    const odd = store.createTask({
      title: "Yearly review",
      dueDate: "2026-09-02",
      recurrence: { kind: "daily" },
    });
    const fine = store.createTask({
      title: "Payroll",
      dueDate: "2026-09-25",
      recurrence: { kind: "monthly_weekday", weekday: 5, nth: -1 },
    });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    for (const task of backup.data.tasks)
      if (task.id === odd.id) task.recurrence = { kind: "yearly", month: 9 };
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.getTask(odd.id).task.recurrence).toBeNull();
    expect(other.getTask(fine.id).task.recurrence).toEqual({
      kind: "monthly_weekday",
      weekday: 5,
      nth: -1,
    });
    // A rule that got into the database anyway is skipped, not looped on.
    other.db.run("UPDATE tasks SET recurrence = ? WHERE id = ?", [
      JSON.stringify({ kind: "yearly" }),
      odd.id,
    ]);
    expect(other.catchUpRecurring()).toEqual([fine.id]);
    // Completing it works; it makes no next occurrence.
    expect(other.completeTask(odd.id).status).toBe("done");
    expect(
      other.listTasks().find((x) => x.title === "Yearly review"),
    ).toBeUndefined();
  });

  it("round-trips everything into a fresh store", () => {
    store.importMarkdown(GOOGLE_DOC_FIXTURE, { dryRun: false });
    const task = store.createTask({
      title: "With @jess",
      attachments: [{ text: "QA-1" }],
    });
    store.addComment(task.id, "hi");
    store.updateSettings({ appearance: "dark" });
    store.addNotification({
      taskId: task.id,
      kind: "due",
      title: "x",
      body: "",
      fireAt: "2026-12-14T08:00:00.000Z",
    });
    const backup = store.exportBackup("1.0.0");
    expect(Object.keys(backup.data.settings.mcp).sort()).toEqual([
      "allowWrites",
      "enabled",
    ]);

    const other = makeTestStore().store;
    other.createTask({ title: "will be replaced" });
    const counts = other.restoreBackup(JSON.parse(JSON.stringify(backup)));
    expect(counts.tasks).toBe(12);
    expect(
      other
        .listTasks({ includeDone: true })
        .map((x) => x.id)
        .sort(),
    ).toEqual(
      store
        .listTasks({ includeDone: true })
        .map((x) => x.id)
        .sort(),
    );
    expect(other.settings().appearance).toBe("dark");
    expect(other.getTask(task.id).comments[0].text).toBe("hi");
    expect(other.listProjects().filter((p) => p.isInbox)).toHaveLength(1);
    expect(other.history({ limit: 1 }).events[0].kind).toBe("backup_restored");
  });

  it("refuses a bad file and changes nothing", () => {
    store.createTask({ title: "keep me" });
    expect(() => store.restoreBackup({ format: "nope" })).toThrow(/format/);
    const backup = store.exportBackup("1");
    backup.data.tasks.push({
      ...backup.data.tasks[0],
      id: "orphan",
      projectId: "missing",
    });
    expect(() => store.restoreBackup(backup)).toThrow(/could not be restored/);
    expect(store.listTasks().map((x) => x.title)).toEqual(["keep me"]);
  });
});

describe("settings and notifications", () => {
  it("reads defaults and validates patches", () => {
    expect(store.settings().notifications.digestTime).toBe("09:00");
    expect(store.settings().mcp).toEqual({ enabled: true, allowWrites: true });
    store.updateSettings({
      notifications: { digestTime: "08:30" },
      mcp: { allowWrites: false },
    });
    expect(store.settings()).toMatchObject({
      notifications: { digestTime: "08:30", due: true },
      mcp: { allowWrites: false },
    });
    expect(() =>
      store.updateSettings({ notifications: { digestTime: "8" } }),
    ).toThrow(/HH:MM/);
    expect(() => store.updateSettings({ nope: 1 } as never)).toThrow(
      /not a setting/,
    );
    expect(() =>
      store.updateSettings({ mcp: { token: "x" } } as never),
    ).toThrow(/token/);
  });

  it("counts done tasks down 5 s, hides them over 2 s, subtly, with a sound, unless told otherwise", () => {
    expect(store.settings().doneTasks).toEqual({
      mode: "countdown",
      seconds: 5,
      hideSeconds: 2,
      highlight: "subtle",
      sound: true,
    });
    store.updateSettings({ doneTasks: { seconds: 12 } });
    store.updateSettings({ doneTasks: { seconds: 0.5, hideSeconds: 0 } });
    store.updateSettings({
      doneTasks: { mode: "untilTomorrow", highlight: "strong", seconds: 12 },
    });
    store.updateSettings({ doneTasks: { sound: false } });
    expect(store.settings().doneTasks).toEqual({
      mode: "untilTomorrow",
      seconds: 12,
      hideSeconds: 0,
      highlight: "strong",
      sound: false,
    });
    expect(() =>
      store.updateSettings({ doneTasks: { mode: "forever" } } as never),
    ).toThrow(/doneTasks.mode must be countdown or untilTomorrow/);
    for (const seconds of [0, 61, 0.3, "5"])
      expect(() =>
        store.updateSettings({ doneTasks: { seconds } } as never),
      ).toThrow(/doneTasks.seconds must be from 0.5 to 60, in steps of 0.5/);
    for (const hideSeconds of [3, -1, "1"])
      expect(() =>
        store.updateSettings({ doneTasks: { hideSeconds } } as never),
      ).toThrow(/doneTasks.hideSeconds must be one of 0, 0.5, 1, 2/);
    expect(() =>
      store.updateSettings({ doneTasks: { highlight: "loud" } } as never),
    ).toThrow(/doneTasks.highlight must be subtle, medium or strong/);
    expect(() =>
      store.updateSettings({ doneTasks: { sound: "on" } } as never),
    ).toThrow(/doneTasks.sound must be true or false/);
    expect(() =>
      store.updateSettings({ doneTasks: { colour: "red" } } as never),
    ).toThrow(/doneTasks.colour is not a setting/);
    expect(store.settings().doneTasks.seconds).toBe(12);
  });

  it("never stores the same notification twice", () => {
    const n = {
      taskId: "t1",
      kind: "due" as const,
      title: "x",
      body: "",
      fireAt: "2026-12-14T08:00:00.000Z",
    };
    const first = store.addNotification(n);
    expect(first).not.toBeNull();
    expect(store.addNotification(n)).toBeNull();
    expect(store.undeliveredNotifications()).toHaveLength(1);
    store.markNotificationDelivered(first!.id);
    expect(store.notifications().unread).toBe(1);
    expect(store.markNotificationRead(first!.id)).toBe(true);
    expect(store.notifications().unread).toBe(0);
    expect(store.markNotificationRead("nope")).toBe(false);
  });
});

describe("history queries", () => {
  it("pages and filters by project, task and date", () => {
    const p = store.createProject({ name: "P" });
    for (let i = 0; i < 5; i++)
      store.createTask({ title: `t${i}`, projectId: p.id });
    const page = store.history({ projectId: p.id, limit: 3 });
    expect(page.events).toHaveLength(3);
    expect(page.nextBefore).not.toBeNull();
    const rest = store.history({
      projectId: p.id,
      before: page.nextBefore!,
      limit: 10,
    });
    expect(rest.events).toHaveLength(3); // 2 tasks + project_created
    expect(rest.nextBefore).toBeNull();
    expect(store.history({ since: "2026-12-15" }).events).toEqual([]);
    expect(
      store.history({ since: "2026-12-14", until: "2026-12-14" }).events.length,
    ).toBeGreaterThan(5);
  });
});

describe("history retention", () => {
  it("drops events older than the retention days", () => {
    const old = store.createTask({ title: "old" });
    t.setNow("2026-12-29T09:00:00.000Z"); // 15 days on
    store.createTask({ title: "new" });
    expect(store.pruneHistory()).toBeGreaterThan(0);
    const events = store.history({ limit: 100 }).events;
    expect(events.some((e) => e.taskId === old.id)).toBe(false);
    expect(events.some((e) => e.kind === "task_created")).toBe(true);
  });

  it("keeps at most the newest maxEvents", () => {
    for (let i = 0; i < 30; i++) store.createTask({ title: `t${i}` });
    const top = Number(
      store.db.get<{ s: number }>("SELECT MAX(seq) AS s FROM history")?.s,
    );
    store.db.run("UPDATE history SET seq = seq + 5000 WHERE seq = ?", [top]);
    store.pruneHistory();
    expect(historyCount()).toBe(1);
  });
});

describe("undo", () => {
  it("puts a task field back and records the undo", () => {
    const task = store.createTask({ title: "a" });
    store.updateTask(task.id, { title: "b", dueDate: "2026-12-20" });
    const [due, renamed] = store.history({ taskId: task.id, limit: 2 }).events;
    store.undoHistory(renamed.id);
    store.undoHistory(due.id);
    const now = store.taskView(task.id);
    expect(now.title).toBe("a");
    expect(now.dueDate).toBe(task.dueDate);
    expect(lastEvents()[0].kind).toBe("due_changed");
  });

  it("undoes a completion and a project rename", () => {
    const task = store.createTask({ title: "a" });
    store.completeTask(task.id);
    store.undoHistory(lastEvents()[0].id);
    expect(store.taskView(task.id).status).toBe("todo");
    const p = store.createProject({ name: "P" });
    store.updateProject(p.id, { name: "Q" });
    store.undoHistory(lastEvents()[0].id);
    expect(store.getProject(p.id).name).toBe("P");
  });

  it("refuses when the field has changed since, or the kind is not undoable", () => {
    const task = store.createTask({ title: "a" });
    store.updateTask(task.id, { title: "b" });
    const renamed = lastEvents()[0];
    store.updateTask(task.id, { title: "c" });
    expect(() => store.undoHistory(renamed.id)).toThrow(StoreError);
    const created = store
      .history({ taskId: task.id, limit: 10 })
      .events.find((e) => e.kind === "task_created")!;
    expect(() => store.undoHistory(created.id)).toThrow(/cannot be undone/);
  });
});

describe("search and agenda", () => {
  it("finds tasks, projects and people", () => {
    store.createProject({ name: "Beta launch" });
    store.createTask({ title: "Prepare beta notes @bea" });
    const r = store.search("bE");
    expect(r.tasks.map((x) => x.title)).toEqual(["Prepare beta notes @bea"]);
    expect(r.projects.map((x) => x.name)).toEqual(["Beta launch"]);
    expect(r.people.map((x) => x.handle)).toEqual(["bea"]);
  });

  it("finds a task by its short id", () => {
    store.createTask({ title: "Other" });
    const t = store.createTask({ title: "Wanted" });
    expect(
      store.search(`#${t.id.slice(0, 8)}`).tasks.map((x) => x.title),
    ).toEqual(["Wanted"]);
  });

  it("builds the agenda", () => {
    store.createTask({ title: "late", dueDate: "2026-12-10" });
    store.createTask({ title: "today", dueDate: "2026-12-14" });
    store.createTask({ title: "soon", dueDate: "2026-12-16" });
    store.createTask({
      title: "wait",
      status: "waiting",
      dueDate: "2026-12-30",
    });
    const a = store.agenda(7);
    expect(a.overdue.map((x) => x.title)).toEqual(["late"]);
    expect(a.dueToday.map((x) => x.title)).toEqual(["today"]);
    expect(a.upcoming.map((d) => d.date)).toEqual(["2026-12-16"]);
    expect(a.waiting.map((x) => x.title)).toEqual(["wait"]);
  });

  it("quick-adds a line", () => {
    const p = store.createProject({ name: "Alpha", stages: ["Beta"] });
    const res = store.quickAdd({
      line: "Send deck @jess #alpha /beta tomorrow 15:00 ABC https://example.com/x",
    });
    expect(res.task).toMatchObject({
      title: "Send deck @jess ABC",
      projectId: p.id,
      stageId: p.stages[0].id,
      dueDate: "2026-12-15",
      dueTime: "15:00",
    });
    expect(res.task!.attachments.map((a) => a.kind)).toEqual(["link"]);
    expect(
      store.quickAdd({ line: "only #alpha", dryRun: true }).task,
    ).toBeUndefined();
    expect(() => store.quickAdd({ line: "#alpha tomorrow" })).toThrow(/title/);
    const inList = store.quickAdd({
      line: "in list",
      projectId: p.id,
      stageId: p.stages[0].id,
    });
    expect(inList.task).toMatchObject({
      projectId: p.id,
      stageId: p.stages[0].id,
    });
  });

  it("quick add saves a typed repeat rule; an explicit one wins", () => {
    // Monday 2026-12-14, 10:00 in Warsaw.
    const res = store.quickAdd({ line: "Gym every tue and fri" });
    expect(res.task).toMatchObject({
      title: "Gym",
      dueDate: "2026-12-15",
      recurrence: { kind: "weekly", weekdays: [2, 5] },
    });
    expect(
      store.quickAdd({ line: "Rent monthly", dryRun: true }).parsed.recurrence,
    ).toEqual({ kind: "monthly", day: 14 });
    const explicit = store.quickAdd({ line: "Rent monthly" }, "mcp", {
      recurrence: { kind: "every_n_days", n: 30 },
    });
    expect(explicit.task!.recurrence).toEqual({ kind: "every_n_days", n: 30 });
    expect(store.quickAdd({ line: "Plain" }).task!.recurrence).toBeNull();
  });
});

describe("similar tasks", () => {
  it("checks open tasks only, by key, link and title, skipping excluded ones", () => {
    const parent = store.createTask({ title: "Plan the offsite" });
    const sub = store.createTask({
      title: "Book the venue for the offsite",
      parentId: parent.id,
    });
    store.createTask({ title: "Book venue", status: "cancelled" });
    const linked = store.createTask({
      title: "Read",
      attachments: [
        { text: "https://acme.atlassian.net/browse/ABC-5" },
        { text: "#alpha-beta-test" },
      ],
    });
    const items = store.similarToNew([
      { title: "Book the venue for the offsite" },
      {
        title: "Anything",
        attachments: [{ kind: "jira", key: "abc-5", url: "" }],
      },
      // A shared Slack channel alone is no duplicate.
      {
        title: "Other",
        attachments: [{ kind: "slack_channel", url: "", key: "" }],
      },
      { title: "book the venue for the OFFSITE!" },
    ]);
    expect(items.map((i) => i.similar.map((s) => [s.id, s.reason]))).toEqual([
      [[sub.id, "title"]],
      [[linked.id, "jira"]],
      [],
      [[sub.id, "title"]],
    ]);
    expect(items[0]!.similar[0]!.parentId).toBe(parent.id);
    expect(items.map((i) => i.sameAs)).toEqual([[], [], [], [0]]);
    expect(
      store.similarToNew([{ title: "Book the venue for the offsite" }], 3, [
        sub.id,
      ])[0]!.similar,
    ).toEqual([]);
    expect(store.similarToNew([])).toEqual([]);

    // A key-shaped word in two titles is a ticket only for a Jira project
    // a stored link uses (ABC here, from the link above).
    const utf = store.createTask({ title: "Fix UTF-8 encoding in export" });
    const deploy = store.createTask({
      title: "Deploy ABC-77",
      recurrence: { kind: "weekly", weekdays: [1] },
    });
    const [noKey, known] = store.similarToNew([
      { title: "Check UTF-8 in emails" },
      { title: "Verify ABC-77 on staging" },
    ]);
    expect(noKey!.similar.map((x) => x.id)).not.toContain(utf.id);
    expect(known!.similar).toMatchObject([
      { id: deploy.id, reason: "jira", repeats: true },
    ]);
    expect(() =>
      store.similarTasks({ items: [{ title: 1 }] } as never),
    ).toThrow(StoreError);
  });
});

describe("quick add batch", () => {
  it("creates one task per line in one transaction, history for each", () => {
    const p = store.createProject({ name: "Alpha", stages: ["Beta"] });
    const q = store.createProject({ name: "Omega", stages: ["Gamma"] });
    const before = historyCount();
    const changes: ChangeEvent[] = [];
    store.onChange((e) => changes.push(e));
    const res = store.quickAddBatch({
      lines: [
        "- Send deck @zoe tomorrow",
        "",
        "2. [x] Pay rent",
        "Pack #omega /gamma",
        "Ping @zoe /beta every monday",
      ],
      projectId: p.id,
      stageId: p.stages[0].id,
    });
    expect(changes).toHaveLength(1);
    expect(historyCount()).toBeGreaterThan(before);
    expect(res.items.map((i) => i.line)).toEqual([
      "Send deck @zoe tomorrow",
      "Pay rent",
      "Pack #omega /gamma",
      "Ping @zoe /beta every monday",
    ]);
    expect(
      res.tasks!.map((t) => [t.title, t.status, t.projectId, t.stageId]),
    ).toEqual([
      ["Send deck @zoe", "todo", p.id, p.stages[0].id],
      ["Pay rent", "done", p.id, p.stages[0].id],
      ["Pack", "todo", q.id, q.stages[0].id],
      ["Ping @zoe", "todo", p.id, p.stages[0].id],
    ]);
    expect(res.tasks![3].recurrence).toEqual({
      kind: "weekly",
      weekdays: [1],
    });
    // A new handle on two lines makes one person.
    expect(store.listPeople().filter((x) => x.handle === "zoe")).toHaveLength(
      1,
    );
    expect(res.tasks![0].personIds).toEqual(res.tasks![3].personIds);
    // Exactly one task_created per task.
    for (const t of res.tasks!) {
      expect(
        store.getTask(t.id).history.filter((e) => e.kind === "task_created"),
      ).toHaveLength(1);
    }
  });

  it("starts a ticked repeating line open, so its rule lives on", () => {
    const res = store.quickAddBatch({
      lines: ["- [x] Water plants every monday", "- [x] Pay rent"],
    });
    expect(res.items.map((i) => i.done)).toEqual([false, true]);
    expect(
      res.tasks!.map((t) => [t.title, t.status, t.recurrence?.kind ?? null]),
    ).toEqual([
      ["Water plants", "todo", "weekly"],
      ["Pay rent", "done", null],
    ]);
  });

  it("is all or nothing, previews on a dry run and caps the count", () => {
    expect(
      store.quickAddBatch({ lines: ["One", "Two"], dryRun: true }).tasks,
    ).toBeUndefined();
    expect(() =>
      store.quickAddBatch({ lines: ["Good one", "#inbox tomorrow"] }),
    ).toThrow(/Line 2 .*nothing left for a title/);
    expect(store.listTasks()).toEqual([]);
    expect(() => store.quickAddBatch({ lines: ["", " - "] })).toThrow(
      /No lines/,
    );
    expect(() =>
      store.quickAddBatch({
        lines: Array.from({ length: 101 }, (_, i) => `Task ${i}`),
      }),
    ).toThrow(/At most 100/);
    // A multi-line string inside the list is split too; rules are skipped.
    expect(
      store.quickAddBatch({ lines: ["One\nTwo\r\n---\nThree"] }).tasks,
    ).toHaveLength(3);
  });

  it("makes subtasks without reading #project or /stage", () => {
    const p = store.createProject({ name: "Alpha", stages: ["Beta"] });
    const parent = store.createTask({ title: "Trip", projectId: p.id });
    const res = store.quickAddBatch({
      lines: ["Book #alpha", "Pack /beta"],
      parentId: parent.id,
    });
    expect(res.tasks!.map((t) => [t.title, t.parentId])).toEqual([
      ["Book #alpha", parent.id],
      ["Pack /beta", parent.id],
    ]);
  });
});

describe("review fixes", () => {
  it("quick add dates a time alone today, or tomorrow once it has passed", () => {
    // Clock: 10:00 in Warsaw.
    expect(
      store.quickAdd({ line: "Sync 15:00", dryRun: true }).parsed,
    ).toMatchObject({
      dueDate: "2026-12-14",
      dueTime: "15:00",
    });
    expect(store.quickAdd({ line: "Sync 9:30" }).task).toMatchObject({
      dueDate: "2026-12-15",
      dueTime: "09:30",
    });
  });

  it("quick add with extras is all or nothing", () => {
    expect(() =>
      store.quickAdd({ line: "Bad extra tomorrow" }, "mcp", {
        reminderAt: "nope",
      }),
    ).toThrow(/reminderAt/);
    expect(store.listTasks()).toEqual([]);
    const res = store.quickAdd({ line: "Good @jess" }, "mcp", {
      notes: "n",
      handles: ["maya"],
      status: "waiting",
    });
    expect(res.task).toMatchObject({ notes: "n", status: "waiting" });
    expect(res.task!.personIds).toHaveLength(2);
  });

  it("never makes people from @here, @channel or @everyone", () => {
    store.createTask({
      title: "Post to @here and @channel",
      notes: "@everyone",
    });
    expect(store.listPeople()).toEqual([]);
  });

  it("keeps a subtask in its parent's project and stage", () => {
    const p = store.createProject({ name: "P", stages: ["A", "B"] });
    const q = store.createProject({ name: "Q" });
    const parent = store.createTask({
      title: "parent",
      projectId: p.id,
      stageId: p.stages[0].id,
    });
    const sub = store.createTask({ title: "sub", parentId: parent.id });
    expect(() => store.updateTask(sub.id, { stageId: p.stages[1].id })).toThrow(
      /parent's stage/,
    );
    expect(() => store.moveTask(sub.id, { stageId: null })).toThrow(
      /parent's stage/,
    );
    expect(() => store.moveTask(sub.id, { projectId: q.id })).toThrow(
      /parent's project/,
    );
    expect(() =>
      store.bulk({ ids: [sub.id], action: "move", projectId: q.id }),
    ).toThrow(/is a subtask/);
    expect(store.taskView(sub.id)).toMatchObject({
      projectId: p.id,
      stageId: p.stages[0].id,
      parentId: parent.id,
    });
    // Same stage is fine, and moving the parent carries the subtask.
    store.updateTask(sub.id, { stageId: p.stages[0].id });
    store.bulk({ ids: [parent.id, sub.id], action: "move", projectId: q.id });
    expect(store.taskView(sub.id)).toMatchObject({
      projectId: q.id,
      stageId: null,
      parentId: parent.id,
    });
    // Detaching and moving in one patch is allowed.
    store.updateTask(sub.id, {
      parentId: null,
      projectId: p.id,
      stageId: p.stages[1].id,
    });
    expect(store.taskView(sub.id)).toMatchObject({
      parentId: null,
      stageId: p.stages[1].id,
    });
  });

  it("tracks when the due moment and reminder were last set, not other edits", () => {
    const task = store.createTask({
      title: "x",
      dueDate: "2026-12-14",
      reminderAt: "2026-12-14T11:00",
    });
    t.setNow("2026-12-14T10:00:00.000Z");
    store.updateTask(task.id, { notes: "unrelated" });
    expect(store.scheduleTimes().get(task.id)).toEqual({
      dueChangedAt: "2026-12-14T09:00:00.000Z",
      reminderChangedAt: "2026-12-14T09:00:00.000Z",
    });
    store.updateTask(task.id, { dueTime: "15:00" });
    expect(store.scheduleTimes().get(task.id)?.dueChangedAt).toBe(
      "2026-12-14T10:00:00.000Z",
    );
    expect(store.scheduleTimes().get(task.id)?.reminderChangedAt).toBe(
      "2026-12-14T09:00:00.000Z",
    );
  });

  it("logs task_deleted for every task of a deleted project", () => {
    const p = store.createProject({ name: "P" });
    const a = store.createTask({ title: "a", projectId: p.id });
    store.createTask({ title: "b", parentId: a.id });
    store.deleteProject(p.id);
    const events = store.history({ projectId: p.id, limit: 10 }).events;
    expect(events.map((e) => e.kind).slice(0, 3)).toEqual([
      "project_deleted",
      "task_deleted",
      "task_deleted",
    ]);
    expect(store.history({ taskId: a.id }).events[0].summary).toBe(
      'Deleted "a" with project "P"',
    );
  });

  it("history until a date ends at that day's Warsaw midnight, DST included", () => {
    // 2026-10-25 is 25 hours long in Warsaw.
    t.setNow("2026-10-25T22:30:00.000Z"); // 23:30 Warsaw on the 25th
    store.createTask({ title: "late on the 25th" });
    t.setNow("2026-10-25T23:10:00.000Z"); // 00:10 on the 26th
    store.createTask({ title: "early on the 26th" });
    const titles = store
      .history({ since: "2026-10-25", until: "2026-10-25" })
      .events.map((e) => e.summary);
    expect(titles).toEqual(['Created "late on the 25th"']);
  });

  it("refuses dangerous link schemes with a clear message", () => {
    const task = store.createTask({ title: "x" });
    expect(() =>
      store.addTaskAttachment(task.id, { text: "javascript:alert(1)" }),
    ).toThrow(/javascript: links are not allowed/);
    expect(() =>
      store.addTaskAttachment(task.id, {
        kind: "link",
        url: "file:///etc/passwd",
      }),
    ).toThrow(/file: links are not allowed/);
    expect(
      store.addTaskAttachment(task.id, { text: "mailto:jess@example.com" })
        .kind,
    ).toBe("link");
  });

  it("refuses due and reminder years before 2000 or after 2100", () => {
    expect(() =>
      store.createTask({ title: "x", dueDate: "1999-12-31" }),
    ).toThrow(/between 2000 and 2100/);
    expect(() =>
      store.createTask({ title: "x", dueDate: "2101-01-01" }),
    ).toThrow(/between 2000 and 2100/);
    expect(() =>
      store.createTask({ title: "x", reminderAt: "0026-12-14T09:00" }),
    ).toThrow(/reminderAt must be between/);
    const ok = store.createTask({ title: "x", dueDate: "2100-12-31" });
    expect(() => store.postponeTask(ok.id, { to: "2201-01-01" })).toThrow(
      /between/,
    );
  });

  it("restores settings through validation and keeps this Mac's MCP switches", () => {
    const backup = store.exportBackup("1");
    store.updateSettings({ mcp: { allowWrites: false } });
    (backup.data.settings as unknown as Record<string, unknown>).appearance =
      "neon";
    backup.data.settings.notifications.digestTime = "08:15";
    backup.data.settings.mcp = { enabled: true, allowWrites: true };
    store.restoreBackup(backup);
    expect(store.settings()).toMatchObject({
      appearance: "system",
      notifications: { digestTime: "08:15" },
      mcp: { enabled: true, allowWrites: false },
    });
  });

  it("import: title mentions only, duplicates per stage, failures reported, links once", () => {
    const md = [
      "# P",
      "Spec: [Confluence](https://example.atlassian.net/wiki/x)",
      "☐ Ask @jess 📅 2026-12-15",
      "- cc @maya in notes",
      "☐ Ancient 📅 1999-01-01",
      "## S",
      "☐ Ask @jess 📅 2026-12-15",
    ].join("\n");
    const report = store.importMarkdown(md, { dryRun: false });
    expect(report.created).toMatchObject({
      tasks: 2,
      people: 1,
      attachments: 1,
    });
    expect(store.listPeople().map((p) => p.handle)).toEqual(["jess"]);
    expect(report.skipped).toEqual([
      {
        line: 5,
        text: "Ancient",
        reason: expect.stringMatching(
          /^not imported: dueDate must be between 2000 and 2100/,
        ),
      },
    ]);
    const again = store.importMarkdown(md, { dryRun: false });
    expect(again.created).toMatchObject({
      tasks: 0,
      attachments: 0,
      people: 0,
    });
    expect(again.existingTasks).toBe(2);
    const project = store.listProjects().find((p) => p.name === "P")!;
    expect(project.links.map((l) => l.title)).toEqual(["Confluence"]);
  });

  it("stores one digest per Warsaw day, whatever its kind or time", () => {
    const digest = (kind: "daily_digest" | "overdue_digest", fireAt: string) =>
      store.addNotification({
        taskId: null,
        kind,
        title: "d",
        body: "",
        fireAt,
      });
    expect(digest("daily_digest", "2026-12-14T08:00:00.000Z")).not.toBeNull();
    expect(digest("overdue_digest", "2026-12-14T09:00:00.000Z")).toBeNull();
    // 23:30 UTC is already 00:30 on the 15th in Warsaw: a new day.
    expect(digest("daily_digest", "2026-12-14T23:30:00.000Z")).not.toBeNull();
  });
});

describe("done today", () => {
  const add = (title: string) => store.createTask({ title }).id;
  // Read the way the app does: the count has no other way out of the store.
  const done = () => store.bootstrap("1").doneToday;

  it("counts each task the user completed today once and never goes down", () => {
    expect(done()).toBe(0);
    const a = add("a");
    store.completeTask(a);
    expect(done()).toBe(1);

    // Reopening does not take it back; completing again does not add.
    store.reopenTask(a);
    expect(done()).toBe(1);
    store.completeTask(a);
    expect(done()).toBe(1);

    // A status patch counts like the complete endpoint.
    store.updateTask(add("b"), { status: "done" });
    expect(done()).toBe(2);

    // Neither cancelling a done task nor deleting it lowers the count.
    store.updateTask(a, { status: "cancelled" });
    expect(done()).toBe(2);
    store.deleteTask(a);
    expect(done()).toBe(2);
    expect(store.bootstrap("1").doneToday).toBe(2);
  });

  it("does not count cancelled tasks, but counts cancelled then done", () => {
    const a = add("a");
    store.updateTask(a, { status: "cancelled" });
    expect(done()).toBe(0);
    store.updateTask(a, { status: "done" });
    expect(done()).toBe(1);
    // Closed last week, done today: completedAt is old, the count is today's.
    t.setNow("2026-12-07T09:00:00.000Z");
    const old = add("old");
    store.updateTask(old, { status: "cancelled" });
    t.setNow(TEST_NOW);
    expect(store.updateTask(old, { status: "done" }).completedAt).toBe(
      "2026-12-07T09:00:00.000Z",
    );
    expect(done()).toBe(2);
  });

  it("counts a recurring completion once and its next occurrence when done", () => {
    const task = store.createTask({
      title: "Daily check",
      dueDate: "2026-12-14",
      recurrence: { kind: "daily" },
    });
    store.completeTask(task.id);
    const next = store.listTasks({ parentId: null });
    expect(next).toHaveLength(1);
    expect(next[0].id).not.toBe(task.id);
    expect(done()).toBe(1);
    store.completeTask(next[0].id);
    expect(done()).toBe(2);
  });

  it("counts subtasks and every task of a bulk", () => {
    const parent = add("parent");
    const sub = store.createTask({ title: "sub", parentId: parent }).id;
    store.completeTask(sub);
    expect(done()).toBe(1);
    const ids = ["a", "b", "c"].map(add);
    store.bulk({ ids, action: "status", status: "done" });
    expect(done()).toBe(4);
    // Already done: the bulk writes no second event for them.
    store.bulk({ ids: [...ids, parent], action: "status", status: "done" });
    expect(done()).toBe(5);
  });

  it("ignores tasks created done and imports, and counts MCP once", () => {
    store.createTask({ title: "born done", status: "done" });
    expect(done()).toBe(0);

    store.importMarkdown("# P\n☑ imported done\n☐ imported open", {
      dryRun: false,
    });
    expect(store.listTasks({ status: ["done"] })).toHaveLength(2);
    expect(done()).toBe(0);

    // An AI assistant (MCP) finishing a task counts like the user.
    store.completeTask(add("by a model"), "mcp");
    store.updateTask(add("also by a model"), { status: "done" }, "mcp");
    expect(done()).toBe(2);

    // Done by a model, reopened, done by the user: still once.
    const shared = add("shared");
    store.completeTask(shared, "mcp");
    store.reopenTask(shared, "mcp");
    store.completeTask(shared);
    expect(done()).toBe(3);
  });

  it("tells listeners which tasks a change marked done", () => {
    const seen: ChangeEvent[] = [];
    store.onChange((e) => seen.push(e));
    const a = add("a");
    const b = add("b");
    store.bulk({ ids: [a, b], action: "status", status: "done" }, "mcp");
    expect(seen.at(-1)?.actor).toBe("mcp");
    expect(
      seen
        .at(-1)
        ?.completed?.map((t) => t.title)
        .sort(),
    ).toEqual(["a", "b"]);
    store.updateTask(a, { title: "renamed" });
    expect(seen.at(-1)?.completed).toBeUndefined();
  });

  it("starts again at Warsaw midnight", () => {
    t.setNow("2026-12-14T22:59:59.000Z"); // 23:59:59 Warsaw on the 14th
    store.completeTask(add("late"));
    expect(done()).toBe(1);
    expect(store.bootstrap("1")).toMatchObject({
      today: "2026-12-14",
      doneToday: 1,
    });

    t.setNow("2026-12-14T23:00:00.000Z"); // 00:00 on the 15th
    expect(done()).toBe(0);
    expect(store.bootstrap("1")).toMatchObject({
      today: "2026-12-15",
      doneToday: 0,
    });
    store.completeTask(add("early"));
    expect(done()).toBe(1);
    // Yesterday's count is still there for yesterday.
    t.setNow("2026-12-14T22:59:59.000Z");
    expect(done()).toBe(1);
  });

  it("follows the Warsaw day across a DST change", () => {
    // 2026-10-25 is 25 hours long in Warsaw: it starts at 22:00Z on the 24th.
    t.setNow("2026-10-24T22:00:00.000Z");
    store.completeTask(add("first minute"));
    t.setNow("2026-10-25T22:59:59.000Z"); // 23:59:59 Warsaw, still the 25th
    store.completeTask(add("last minute"));
    expect(done()).toBe(2);
    t.setNow("2026-10-25T23:00:00.000Z");
    expect(done()).toBe(0);
  });

  it("follows the backup's history after a restore, up or down", () => {
    const complete = (s: Store, n: number) => {
      for (let i = 0; i < n; i++)
        s.completeTask(s.createTask({ title: `task ${i}` }).id);
    };
    complete(store, 3);
    const backup = JSON.stringify(store.exportBackup("1"));
    const doneIn = (s: Store) => s.bootstrap("1").doneToday;

    const empty = makeTestStore().store;
    expect(doneIn(empty)).toBe(0);
    empty.restoreBackup(JSON.parse(backup));
    expect(doneIn(empty)).toBe(3);

    // History is replaced, not merged: this store's own six are gone.
    const busy = makeTestStore().store;
    complete(busy, 6);
    expect(doneIn(busy)).toBe(6);
    busy.restoreBackup(JSON.parse(backup));
    expect(doneIn(busy)).toBe(3);
    // Counting goes on from the backup's, so 5 can be crossed again.
    complete(busy, 2);
    expect(doneIn(busy)).toBe(5);

    // The backup's events keep their own time: the next day none is today's.
    const later = makeTestStore("2026-12-15T09:00:00.000Z").store;
    complete(later, 1);
    later.restoreBackup(JSON.parse(backup));
    expect(doneIn(later)).toBe(0);
  });
});

describe("celebration settings", () => {
  const DEFAULTS = { enabled: true, every: 3, sound: false, volume: "medium" };

  it("defaults to on, every 3, silent, medium, also for an older database", () => {
    expect(store.settings().celebrations).toEqual(DEFAULTS);

    // A database written before the group existed has no such row.
    store.updateSettings({ appearance: "dark" });
    store.db.run("DELETE FROM settings WHERE key = 'celebrations'");
    expect(store.settings().celebrations).toEqual(DEFAULTS);
    expect(store.bootstrap("1").settings.celebrations).toEqual(DEFAULTS);

    // A row from a version with fewer keys gets the missing ones.
    store.db.run(
      "INSERT INTO settings (key, value) VALUES ('celebrations', ?)",
      [JSON.stringify({ enabled: false })],
    );
    expect(store.settings().celebrations).toEqual({
      ...DEFAULTS,
      enabled: false,
    });
    // The next write of anything stores the whole group.
    store.updateSettings({ appearance: "light" });
    expect(
      JSON.parse(
        store.db.get<{ value: string }>(
          "SELECT value FROM settings WHERE key = 'celebrations'",
        )!.value,
      ),
    ).toEqual({ ...DEFAULTS, enabled: false });
  });

  it("patches each key on its own", () => {
    expect(
      store.updateSettings({ celebrations: { sound: true } }).celebrations,
    ).toEqual({ ...DEFAULTS, sound: true });
    expect(
      store.updateSettings({ celebrations: { volume: "high" } }).celebrations,
    ).toEqual({ ...DEFAULTS, sound: true, volume: "high" });
    expect(
      store.updateSettings({ celebrations: { enabled: false } }).celebrations,
    ).toEqual({ ...DEFAULTS, enabled: false, sound: true, volume: "high" });
    expect(
      store.updateSettings({ celebrations: { every: 5 } }).celebrations.every,
    ).toBe(5);
    expect(
      store.updateSettings({ celebrations: { volume: "low" } }).celebrations
        .volume,
    ).toBe("low");
    expect(store.settings().celebrations).toEqual({
      enabled: false,
      every: 5,
      sound: true,
      volume: "low",
    });
  });

  it("refuses bad values and unknown keys, changing nothing", () => {
    const bad = (patch: unknown, message: RegExp) => {
      let caught: unknown;
      try {
        store.updateSettings(patch as never);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(StoreError);
      expect((caught as StoreError).code).toBe("bad_request");
      expect((caught as StoreError).message).toMatch(message);
    };
    bad(
      { celebrations: { volume: "loud" } },
      /^celebrations\.volume must be low, medium or high\.$/,
    );
    bad({ celebrations: { volume: 1 } }, /celebrations\.volume must be/);
    bad(
      { celebrations: { sound: "yes" } },
      /^celebrations\.sound must be true or false\.$/,
    );
    bad(
      { celebrations: { enabled: 1 } },
      /^celebrations\.enabled must be true or false\.$/,
    );
    bad(
      { celebrations: { confetti: true } },
      /^celebrations\.confetti is not a setting\.$/,
    );
    for (const every of [0, 21, 2.5, "3", null])
      bad(
        { celebrations: { every } },
        /^celebrations\.every must be a whole number from 1 to 20\.$/,
      );
    bad({ celebrations: true }, /^celebrations must be an object\.$/);
    bad({ celebrations: null }, /^celebrations must be an object\.$/);
    // One bad key refuses the whole patch.
    bad(
      { celebrations: { sound: true, volume: "max" } },
      /celebrations\.volume/,
    );
    expect(store.settings().celebrations).toEqual(DEFAULTS);
  });

  it("travels with a backup; an older backup restores the defaults", () => {
    store.updateSettings({ celebrations: { sound: true, volume: "high" } });
    const backup = store.exportBackup("1");
    const other = makeTestStore().store;
    other.restoreBackup(JSON.parse(JSON.stringify(backup)));
    expect(other.settings().celebrations).toEqual({
      ...DEFAULTS,
      sound: true,
      volume: "high",
    });

    const old = JSON.parse(JSON.stringify(backup));
    delete old.data.settings.celebrations;
    other.restoreBackup(old);
    expect(other.settings().celebrations).toEqual(DEFAULTS);
  });

  it("restores a group key by key: a bad key does not reset the others", () => {
    const restored = (celebrations: unknown, notifications?: unknown) => {
      const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
      backup.data.settings.celebrations = celebrations;
      if (notifications) backup.data.settings.notifications = notifications;
      const other = makeTestStore().store;
      // What the target had must not leak in either: bad values read defaults.
      other.updateSettings({ celebrations: { sound: true, volume: "low" } });
      other.restoreBackup(backup);
      return other.settings();
    };
    // A bad value: celebrations stay off, the volume reads its default.
    expect(restored({ enabled: false, volume: "max" }).celebrations).toEqual({
      ...DEFAULTS,
      enabled: false,
    });
    // A key from another version is skipped, the rest is taken.
    expect(
      restored({ enabled: false, sound: true, volume: "high", variant: "loot" })
        .celebrations,
    ).toEqual({ ...DEFAULTS, enabled: false, sound: true, volume: "high" });
    // Not a group at all: every key reads its default.
    expect(restored(true).celebrations).toEqual(DEFAULTS);
    expect(restored(["high"]).celebrations).toEqual(DEFAULTS);

    // The same for the older groups.
    const { notifications } = restored(DEFAULTS, {
      due: false,
      digestTime: "25:00",
      quietWeekends: "yes",
      extra: 1,
      digest: false,
    });
    expect(notifications).toEqual({
      ...store.settings().notifications,
      due: false,
      digest: false,
    });
  });
});

describe("stage dates", () => {
  const project = () =>
    store.createProject({ name: "Alpha", stages: ["Pre", "Beta"] });

  it("upgrades a version 4 database: stages have no dates", () => {
    const db = openNodeDatabase(":memory:");
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 4),
    );
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    db.run(
      "INSERT INTO stages (id, project_id, name, created_at) VALUES ('s', 'p', 'Beta', 'c')",
    );
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(
      db.get("SELECT name, start_date, end_date FROM stages WHERE id = 's'"),
    ).toEqual({ name: "Beta", start_date: null, end_date: null });
  });

  it("new stages have none; a stage can be created with them", () => {
    const p = project();
    expect(p.stages[0]).toMatchObject({ startDate: null, endDate: null });
    const s = store.createStage(p.id, {
      name: "Release",
      startDate: "2027-01-04",
      endDate: "2027-01-08",
    });
    expect(store.getProject(p.id).stages[2]).toMatchObject({
      id: s.id,
      startDate: "2027-01-04",
      endDate: "2027-01-08",
    });
  });

  it("sets, changes and clears dates, with project history", () => {
    const p = project();
    const beta = p.stages[1];
    store.updateStage(beta.id, {
      startDate: "2026-12-01",
      endDate: "2026-12-20",
    });
    expect(lastEvents(2).map((e) => [e.kind, e.projectId, e.summary])).toEqual([
      ["stage_changed", p.id, 'Stage "Beta" end date set to 2026-12-20'],
      ["stage_changed", p.id, 'Stage "Beta" start date set to 2026-12-01'],
    ]);
    const before = historyCount();
    store.updateStage(beta.id, { startDate: "2026-12-01" });
    expect(historyCount()).toBe(before);
    store.updateStage(beta.id, { endDate: null }, "mcp");
    expect(lastEvents()[0]).toMatchObject({
      actor: "mcp",
      summary: 'Stage "Beta" end date cleared (was 2026-12-20)',
      before: { endDate: "2026-12-20" },
      after: { endDate: null },
    });
    expect(store.getProject(p.id).stages[1]).toMatchObject({
      startDate: "2026-12-01",
      endDate: null,
    });
    expect(
      store.history({ projectId: p.id }).events.map((e) => e.summary),
    ).toContain('Stage "Beta" start date set to 2026-12-01');
  });

  it("undoes a date change", () => {
    const beta = project().stages[1];
    store.updateStage(beta.id, { startDate: "2026-12-01" });
    store.undoHistory(lastEvents()[0].id);
    expect(store.getProject(beta.projectId).stages[1].startDate).toBeNull();
  });

  it("refuses bad dates and an end before the start", () => {
    const beta = project().stages[1];
    const fails = (patch: object, message: RegExp) =>
      expect(() => store.updateStage(beta.id, patch)).toThrow(message);
    fails({ startDate: "2026-02-30" }, /startDate must be a date/);
    fails({ endDate: 20261201 }, /endDate must be a date/);
    fails(
      { startDate: "2026-12-10", endDate: "2026-12-09" },
      /end date can't be before/,
    );
    store.updateStage(beta.id, { startDate: "2026-12-10" });
    fails({ endDate: "2026-12-01" }, /end date can't be before/);
    // "" clears, like null.
    store.updateStage(beta.id, { startDate: "" as never });
    expect(store.getProject(beta.projectId).stages[1].startDate).toBeNull();
  });

  it("knows the current stage from own dates or task dates", () => {
    const p = project();
    const [pre, beta] = p.stages;
    expect(store.getProject(p.id).currentStageId).toBeNull();
    // Derived: Pre's tasks run 2026-12-10..2026-12-16 around today (12-14).
    store.createTask({
      title: "a",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-10",
    });
    store.createTask({
      title: "b",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-16",
    });
    expect(store.getProject(p.id).currentStageId).toBe(pre.id);
    // Own dates that started later win.
    store.updateStage(beta.id, {
      startDate: "2026-12-12",
      endDate: "2026-12-31",
    });
    expect(store.getProject(p.id).currentStageId).toBe(beta.id);
    expect(
      store.listProjects().find((x) => x.id === p.id)?.currentStageId,
    ).toBe(beta.id);
  });

  it("lists active and paused projects on the timeline with spans", () => {
    const p = project();
    const [pre, beta] = p.stages;
    store.createTask({
      title: "a",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-11-02",
    });
    const done = store.createTask({
      title: "b",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-11-20",
    });
    store.completeTask(done.id);
    const gone = store.createTask({
      title: "c",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2027-05-01",
    });
    store.updateTask(gone.id, { status: "cancelled" });
    store.updateStage(beta.id, {
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    const paused = store.createProject({ name: "Paused", status: "paused" });
    store.createProject({ name: "Old", status: "archived" });

    const tl = store.timeline();
    expect(tl.today).toBe("2026-12-14");
    expect(tl.projects.map((x) => x.name)).toEqual(["Alpha", "Paused"]);
    const alpha = tl.projects[0];
    expect(alpha.currentStageId).toBe(beta.id);
    expect(alpha.stages.map((s) => [s.name, s.span])).toEqual([
      [
        "Pre",
        {
          start: "2026-11-02",
          end: "2026-11-20",
          startDerived: true,
          endDerived: true,
        },
      ],
      [
        "Beta",
        {
          start: "2026-12-01",
          end: "2026-12-31",
          startDerived: false,
          endDerived: false,
        },
      ],
    ]);
    expect(tl.projects[1]).toMatchObject({ id: paused.id, stages: [] });

    const december = store.timeline({ from: "2026-12-01", to: "2026-12-31" });
    expect(december).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    expect(december.projects[0].stages.map((s) => s.name)).toEqual(["Beta"]);
    expect(store.stageSpans(p.id).map((s) => s.span?.start)).toEqual([
      "2026-11-02",
      "2026-12-01",
    ]);
  });

  it("works out each stage's readiness for project views and the timeline", () => {
    const p = project();
    const [pre, beta] = p.stages;
    // Pre: derived end 2026-12-12 (passed), one open, one done.
    const open = store.createTask({
      title: "open",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-12",
    });
    const done = store.createTask({
      title: "done",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-01",
    });
    store.completeTask(done.id);
    // Subtasks and cancelled tasks do not count.
    store.createTask({
      title: "sub",
      projectId: p.id,
      stageId: pre.id,
      parentId: open.id,
      dueDate: "2026-12-11",
    });
    const gone = store.createTask({
      title: "gone",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-05",
    });
    store.updateTask(gone.id, { status: "cancelled" });

    const view = store.getProject(p.id);
    expect(view.readiness.map((r) => r.stageId)).toEqual(
      p.stages.map((s) => s.id),
    );
    expect(view.readiness[0]).toEqual({
      stageId: pre.id,
      done: 1,
      open: 1,
      total: 2,
      percent: 50,
      end: "2026-12-12",
      warnings: [
        {
          kind: "ended",
          days: 2,
          tasks: [{ id: open.id, title: "open", dueDate: "2026-12-12" }],
        },
      ],
    });
    expect(view.readiness[1]).toMatchObject({
      stageId: beta.id,
      percent: null,
    });
    const tl = store.timeline().projects.find((x) => x.id === p.id)!;
    expect(tl.stages[0].readiness).toEqual(view.readiness[0]);
    // Archived projects get none.
    store.updateProject(p.id, { status: "archived" });
    expect(store.getProject(p.id).readiness).toEqual([]);
  });

  it("counts done tasks per stage without loading them", () => {
    const p = project();
    const [pre, beta] = p.stages;
    for (let i = 0; i < 3; i++) {
      const t = store.createTask({
        title: `done ${i}`,
        projectId: p.id,
        stageId: pre.id,
        dueDate: "2026-12-20",
      });
      store.completeTask(t.id);
    }
    store.createTask({
      title: "open",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-20",
    });
    const inputs = readinessInputs(store.db, [p.id]);
    expect(inputs.open.get(p.id)?.map((t) => t.title)).toEqual(["open"]);
    expect(inputs.done.get(pre.id)).toBe(3);
    expect(inputs.done.has(beta.id)).toBe(false);
    expect(store.getProject(p.id).readiness[0]).toMatchObject({
      done: 3,
      open: 1,
      total: 4,
      percent: 75,
    });
  });

  it("templates leave stage dates out both ways", () => {
    const p = project();
    store.updateStage(p.stages[0].id, { startDate: "2026-12-01" });
    store.createTask({ title: "a", projectId: p.id, stageId: p.stages[0].id });
    const tpl = store.saveTemplateFromProject(p.id, {
      name: "T",
      anchorDate: "2026-12-14",
    });
    expect(JSON.stringify(tpl.stages)).not.toContain("2026-12-01");
    const res = store.createProjectFromTemplate(tpl.id, {
      anchorDate: "2027-01-04",
      name: "Q",
    });
    for (const s of store.getProject(res.projectId).stages)
      expect(s).toMatchObject({ startDate: null, endDate: null });
  });

  it("backs dates up, and restores a backup made before them", () => {
    const beta = project().stages[1];
    store.updateStage(beta.id, {
      startDate: "2026-12-01",
      endDate: "2026-12-20",
    });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.getProject(beta.projectId).stages[1]).toMatchObject({
      startDate: "2026-12-01",
      endDate: "2026-12-20",
    });
    for (const row of backup.data.stages) {
      delete row.startDate;
      delete row.endDate;
    }
    const older = makeTestStore().store;
    older.restoreBackup(backup);
    expect(older.getProject(beta.projectId).stages[1]).toMatchObject({
      name: "Beta",
      startDate: null,
      endDate: null,
    });
  });
});

describe("project health", () => {
  it("lists plain projects with their stages for lookups", () => {
    const p = store.createProject({ name: "Alpha", stages: ["Pre", "Beta"] });
    const all = store.projectsWithStages();
    expect(all.map((x) => x.name)).toEqual(["Inbox", "Alpha"]);
    expect(all[1].stages.map((s) => s.name)).toEqual(["Pre", "Beta"]);
    expect(all[1]).not.toHaveProperty("health");
    expect(store.projectNames().get(p.id)).toBe("Alpha");
  });

  it("is on track for a fresh project and null when not active", () => {
    const p = store.createProject({ name: "Alpha", stages: ["Pre"] });
    expect(store.getProject(p.id).health).toEqual({
      level: "on_track",
      reasons: [],
      quietDays: null,
    });
    expect(store.getProject(store.inbox().id).health).toBeNull();
    store.updateProject(p.id, { status: "paused" });
    expect(store.getProject(p.id).health).toBeNull();
    expect(store.timeline().projects[0]).toMatchObject({
      id: p.id,
      health: null,
    });
    store.updateProject(p.id, { status: "archived" });
    expect(store.getProject(p.id).health).toBeNull();
  });

  it("works out overdue, blocked, waiting, ended stages and quiet", () => {
    t.setNow("2026-11-20T09:00:00.000Z");
    const p = store.createProject({ name: "Alpha", stages: ["Pre", "Beta"] });
    const [pre] = p.stages;
    // Only a stage with its own end date is off track for having ended.
    store.updateStage(pre.id, { endDate: "2026-12-12" });
    const late = store.createTask({
      title: "late",
      projectId: p.id,
      stageId: pre.id,
      dueDate: "2026-12-12",
    });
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
    const waiting = store.createTask({
      title: "waiting",
      projectId: p.id,
      dueDate: "2026-12-22",
    });
    store.updateTask(waiting.id, { status: "waiting" });
    // A system change (a recurring roll-over, a Jira refresh) is not one.
    t.setNow(TEST_NOW);
    store.db.run(
      "INSERT INTO history (id, at, actor, kind, entity, project_id, summary) VALUES ('sys', ?, 'system', 'task_updated', 'task', ?, 'x')",
      [TEST_NOW, p.id],
    );

    const view = store.getProject(p.id);
    const ref = (x: { id: string; title: string; dueDate: string }) => ({
      id: x.id,
      title: x.title,
      dueDate: x.dueDate,
    });
    expect(view.health).toEqual({
      level: "off_track",
      reasons: [
        {
          kind: "stage_ended",
          level: "off_track",
          text: "Pre ended 2 days ago, 1 open",
          stageId: pre.id,
          tasks: [ref(late)],
        },
        {
          kind: "overdue",
          level: "at_risk",
          text: "1 task overdue",
          stageId: null,
          tasks: [ref(late)],
        },
        {
          kind: "blocked",
          level: "at_risk",
          text: "1 task blocked for over 3 days",
          stageId: null,
          tasks: [ref(blocked)],
        },
        {
          kind: "waiting",
          level: "at_risk",
          text: "1 task waiting for over 7 days",
          stageId: null,
          tasks: [ref(waiting)],
        },
      ],
      quietDays: 24,
    } satisfies typeof view.health);
    expect(
      store.timeline().projects.find((x) => x.id === p.id)!.health,
    ).toEqual(view.health);

    // Closing the blocker unblocks; any change ends the quiet.
    store.completeTask(blocker.id);
    const after = store.getProject(p.id).health!;
    expect(after.reasons.map((r) => r.kind)).toEqual([
      "stage_ended",
      "overdue",
      "waiting",
    ]);
    expect(after.quietDays).toBeNull();

    // With a derived end, the open task is only overdue: at risk.
    store.updateStage(pre.id, { endDate: null });
    const derived = store.getProject(p.id).health!;
    expect(derived.level).toBe("at_risk");
    expect(derived.reasons.map((r) => r.kind)).toEqual(["overdue", "waiting"]);
  });
});

describe("Jira site", () => {
  const links = (taskId: string) =>
    store
      .getTask(taskId)
      .task.attachments.map((a) => ({ key: a.key, url: a.url }));

  it("links a bare key to the site in settings, and nowhere without one", () => {
    const none = store.createTask({
      title: "A",
      attachments: [{ text: "QA-1" }],
    });
    expect(links(none.id)).toEqual([{ key: "QA-1", url: "" }]);
    store.updateSettings({ jira: { site: "https://acme.atlassian.net" } });
    const some = store.createTask({
      title: "B",
      attachments: [{ text: "QA-2" }],
    });
    expect(links(some.id)).toEqual([
      { key: "QA-2", url: "https://acme.atlassian.net/browse/QA-2" },
    ]);
    store.updateSettings({ jira: { site: "" } });
    expect(store.settings().jira.site).toBe("");
  });

  it("takes a never-set site from the Jira links already there", () => {
    const db = openNodeDatabase(":memory:");
    migrate(db);
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    for (const [id, url] of [
      ["a", "https://acme.atlassian.net/browse/QA-1"],
      ["b", "https://acme.atlassian.net/browse/QA-2"],
      ["c", "https://other.atlassian.net/browse/QA-3"],
    ])
      db.run(
        "INSERT INTO attachments (id, project_id, kind, key, url, created_at) VALUES (?, 'p', 'jira', 'QA-1', ?, 'c')",
        [id, url],
      );
    expect(new Store(db).settings().jira.site).toBe(
      "https://acme.atlassian.net",
    );
  });

  it("keeps a site cleared on purpose", () => {
    const db = openNodeDatabase(":memory:");
    const first = new Store(db);
    first.updateSettings({ jira: { site: "" } });
    db.run(
      "INSERT INTO attachments (id, project_id, kind, key, url, created_at) VALUES ('a', ?, 'jira', 'QA-1', 'https://acme.atlassian.net/browse/QA-1', 'c')",
      [first.inbox().id],
    );
    expect(new Store(db).settings().jira.site).toBe("");
  });
});
