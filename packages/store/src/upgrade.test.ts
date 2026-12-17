/**
 * Upgrading a database from the last shipped schema (8) to this build's:
 * every later migration applies on top of real-looking data, nothing is
 * lost, and the new features work on the old rows. Synthetic data only.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openNodeDatabase } from "./node";
import { MIGRATIONS, SCHEMA_VERSION, getMeta, migrate } from "./schema";
import { makeTestStore } from "./testing";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-upgrade-"));
  file = join(dir, "taskbook.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const T = "2026-12-01T09:00:00.000Z";

/** A version 8 database, as the last release left it, with some data. */
function writeVersion8(): void {
  const db = openNodeDatabase(file);
  expect(migrate(db, MIGRATIONS.slice(0, 8))).toBe(8);
  const run = (sql: string, params: unknown[] = []) =>
    db.run(sql, params as never);
  run(
    "INSERT INTO projects (id, name, is_inbox, sort_order, created_at, updated_at) VALUES ('inbox', 'Inbox', 1, 0, ?, ?)",
    [T, T],
  );
  run(
    "INSERT INTO projects (id, name, sort_order, created_at, updated_at) VALUES ('alpha', 'Alpha', 1, ?, ?)",
    [T, T],
  );
  run(
    "INSERT INTO stages (id, project_id, name, sort_order, created_at) VALUES ('build', 'alpha', 'Build', 0, ?)",
    [T],
  );
  run(
    "INSERT INTO people (id, name, handle, created_at, updated_at) VALUES ('maya', 'Maya Nowak', 'maya', ?, ?)",
    [T, T],
  );
  const task = (
    id: string,
    title: string,
    extra: {
      parent?: string;
      due?: string;
      status?: string;
      rec?: string;
    } = {},
  ) =>
    run(
      "INSERT INTO tasks (id, project_id, stage_id, parent_id, title, status, due_date, recurrence, created_at, updated_at, due_changed_at, reminder_changed_at) VALUES (?, 'alpha', 'build', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        id,
        extra.parent ?? null,
        title,
        extra.status ?? "todo",
        extra.due ?? "2026-12-15",
        extra.rec ?? null,
        T,
        T,
        T,
        T,
      ],
    );
  task("spec", "Write the spec");
  task("sub", "Outline", { parent: "spec" });
  task("ship", "Ship it", { due: "2026-12-18" });
  task("weekly", "Weekly sync notes", { rec: '{"kind":"daily"}' });
  task("old", "Old thing", { status: "done", due: "2026-12-02" });
  run(
    "INSERT INTO task_people (task_id, person_id, position) VALUES ('spec', 'maya', 0)",
  );
  run(
    "INSERT INTO task_blockers (task_id, blocked_by_id, created_at) VALUES ('ship', 'spec', ?)",
    [T],
  );
  run(
    "INSERT INTO attachments (id, task_id, kind, url, key, status, sort_order, created_at) VALUES ('a1', 'ship', 'jira', 'https://acme.atlassian.net/browse/ABC-1', 'ABC-1', 'In Progress', 0, ?)",
    [T],
  );
  run(
    "INSERT INTO history (id, at, actor, kind, entity, entity_id, project_id, task_id, summary) VALUES ('h1', ?, 'user', 'task_created', 'task', 'spec', 'alpha', 'spec', 'Created')",
    [T],
  );
  // The last release had already seeded its example template.
  run("INSERT INTO meta (k, v) VALUES ('seeded_example_template', ?)", [T]);
  db.close();
}

describe("upgrading from schema 8", () => {
  it("applies every later migration and keeps the data", () => {
    writeVersion8();
    const { store } = makeTestStore(undefined, file);
    expect(store.schemaVersion).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(MIGRATIONS.length);
    expect(MIGRATIONS.map((m) => m.version)).toEqual(
      MIGRATIONS.map((_, i) => i + 1),
    );

    const spec = store.getTask("spec");
    expect(spec.task).toMatchObject({
      title: "Write the spec",
      starred: false,
      someday: false,
    });
    expect(spec.subtasks.map((t) => t.title)).toEqual(["Outline"]);
    expect(spec.people.map((p) => p.handle)).toEqual(["maya"]);
    expect(spec.blocking.map((t) => t.id)).toEqual(["ship"]);
    expect(spec.focusedSeconds).toBe(0);
    expect(store.taskView("ship").attachments[0]).toMatchObject({
      key: "ABC-1",
      status: "In Progress",
      doneSuggestedFor: "",
    });
    expect(store.taskView("ship").jiraDoneSuggested).toBe(false);
    expect(store.trash().items).toEqual([]);
    expect(store.somedayCount()).toBe(0);
    expect(store.history({ taskId: "spec" }).events.at(-1)?.summary).toBe(
      "Created",
    );
    const alpha = store.getProject("alpha");
    expect(alpha.health?.level).toBeDefined();
    expect(alpha.readiness[0]).toMatchObject({
      stageId: "build",
      open: 3,
      done: 1,
    });

    // Seeds: the example template is not seeded again; the example
    // checklist is new and seeded once.
    expect(store.listTemplates()).toEqual([]);
    expect(store.listChecklists().length).toBe(1);
    expect(getMeta(store.db, "seeded_example_checklist")).not.toBeNull();
    store.close();
    const again = makeTestStore(undefined, file).store;
    expect(again.listChecklists().length).toBe(1);
    again.close();
  });

  it("lets the new features work on old rows", () => {
    writeVersion8();
    const t = makeTestStore(undefined, file);
    const { store } = t;
    store.updateTask("spec", { starred: true });
    store.updateTask("weekly", { someday: true });
    expect(store.somedayCount()).toBe(1);
    const [checklist] = store.listChecklists();
    store.applyChecklist(checklist!.id, "ship");
    expect(store.getTask("ship").subtasks.length).toBeGreaterThan(0);
    store.addTalkingPoint("maya", { taskId: "spec" });
    expect(store.talkingPoints("maya").open[0]!.task?.id).toBe("spec");
    store.startFocus("spec");
    expect(store.focusState().active?.taskId).toBe("spec");
    store.deleteTask("spec");
    expect(store.focusState().active).toBeNull();
    expect(store.trash().items.map((i) => i.task.id)).toEqual(["spec"]);
    store.restoreTask("spec");
    expect(store.taskView("spec")).toMatchObject({ starred: true });
    expect(
      store
        .quickAddBatch({ lines: ["- One !", "- Two someday"] })
        .tasks!.map((x) => [x.starred, x.someday]),
    ).toEqual([
      [true, false],
      [false, true],
    ]);
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1")));
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.taskView("spec").starred).toBe(true);
    expect(other.taskView("weekly").someday).toBe(true);
    store.close();
  });
});
