import { openNodeDatabase } from "./node";
import { MIGRATIONS, SCHEMA_VERSION, migrate } from "./schema";
import { Store } from "./store";
import { makeTestStore, type TestStore } from "./testing";

let t: TestStore;
let store: Store;

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
});

const jiraDone = () =>
  store.undeliveredNotifications().filter((n) => n.kind === "jira_done");

/**
 * A task linking `keys`, each already read once as "To Do" (by hand, so
 * nothing is suggested): the first status a link gets is not a transition.
 */
function jiraTask(title: string, ...keys: string[]) {
  const task = store.createTask({
    title,
    attachments: keys.map((text) => ({ text })),
  });
  const jira = task.attachments.filter((a) => a.kind === "jira");
  store.setAttachmentStatuses(
    jira.map((a) => a.id),
    "To Do",
    "user",
  );
  return task;
}

const linkIds = (taskId: string) =>
  store.taskView(taskId).attachments.map((a) => a.id);

describe("Jira done suggestions", () => {
  it("upgrades a version 8 database: links have no suggestion", () => {
    const db = openNodeDatabase(":memory:");
    migrate(db, MIGRATIONS.slice(0, 8));
    db.run(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', 'c', 'u')",
    );
    db.run(
      "INSERT INTO attachments (id, project_id, kind, key, status, created_at) VALUES ('a', 'p', 'jira', 'QA-1', 'Done', 'c')",
    );
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(
      db.get("SELECT done_suggested_for FROM attachments WHERE id = 'a'"),
    ).toEqual({ done_suggested_for: "" });
  });

  it("suggests completing a task when Jira turns done, once per transition", () => {
    const task = jiraTask("Fix the login bug", "ABC-1");
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(false);

    store.applyJiraStatuses({ "ABC-1": "In Progress" }, "system");
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(false);
    expect(jiraDone()).toEqual([]);

    store.applyJiraStatuses({ "ABC-1": "Done" }, "system");
    const view = store.taskView(task.id);
    expect(view.jiraDoneSuggested).toBe(true);
    expect(view.attachments[0].doneSuggestedFor).toBe("Done");
    expect(jiraDone()).toEqual([
      expect.objectContaining({
        taskId: task.id,
        title: "ABC-1 is Done - complete Fix the login bug?",
      }),
    ]);

    // The next refresh finds the same status: nothing new.
    t.setNow("2026-12-14T09:30:00.000Z");
    store.applyJiraStatuses({ "ABC-1": "Done" }, "system");
    expect(jiraDone()).toHaveLength(1);
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(true);

    // Reopened in Jira, then done again: a new transition, a new suggestion.
    t.setNow("2026-12-14T10:00:00.000Z");
    store.applyJiraStatuses({ "ABC-1": "Reopened" }, "system");
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(false);
    t.setNow("2026-12-14T10:30:00.000Z");
    store.applyJiraStatuses({ "ABC-1": "Closed" }, "system");
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(true);
    expect(jiraDone()).toHaveLength(2);
  });

  it("does not count the first status read for a new link", () => {
    const task = store.createTask({
      title: "Verify ABC-1 on prod",
      attachments: [{ text: "ABC-1" }],
    });
    store.applyJiraStatuses({ "ABC-1": "Done" });
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(false);
    expect(jiraDone()).toEqual([]);
  });

  it("keeps a live suggestion from Resolved to Closed, without a second notification", () => {
    const task = jiraTask("Moves on", "ABC-1");
    store.applyJiraStatuses({ "ABC-1": "Resolved" });
    expect(jiraDone()).toHaveLength(1);
    t.setNow("2026-12-14T09:30:00.000Z");
    store.applyJiraStatuses({ "ABC-1": "Closed" });
    const view = store.taskView(task.id);
    expect(view.jiraDoneSuggested).toBe(true);
    expect(view.attachments[0].doneSuggestedFor).toBe("Closed");
    expect(jiraDone()).toHaveLength(1);

    // Dismissed, the next done-like status is a new suggestion.
    store.dismissJiraDone(task.id);
    t.setNow("2026-12-14T10:00:00.000Z");
    store.applyJiraStatuses({ "ABC-1": "Done" });
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(true);
    expect(jiraDone()).toHaveLength(2);
  });

  it("waits until every Jira link on the task is done", () => {
    const task = jiraTask("Ship", "ABC-1", "ABC-2", "https://example.com/x");
    store.applyJiraStatuses({ "ABC-1": "Done", "ABC-2": "In Review" });
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(false);
    expect(jiraDone()).toEqual([]);
    store.applyJiraStatuses({ "ABC-1": "Done", "ABC-2": "Resolved" });
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(true);
    expect(jiraDone()).toEqual([
      expect.objectContaining({
        title: "ABC-2 is Resolved - complete Ship?",
        body: "ABC-1, ABC-2 are all done",
      }),
    ]);
  });

  it("follows an MCP set_jira_status, but not a status set by hand", () => {
    const byHand = jiraTask("By hand", "ABC-1");
    store.setAttachmentStatus(linkIds(byHand.id)[0]!, "Done", "user");
    expect(store.taskView(byHand.id).jiraDoneSuggested).toBe(false);
    expect(jiraDone()).toEqual([]);

    const byMcp = jiraTask("By MCP", "ABC-2");
    store.setAttachmentStatuses(linkIds(byMcp.id), "Done", "mcp");
    expect(store.taskView(byMcp.id).jiraDoneSuggested).toBe(true);
    expect(jiraDone()).toHaveLength(1);
  });

  it("leaves closed tasks and project links alone", () => {
    const done = jiraTask("Done already", "ABC-1");
    store.completeTask(done.id);
    store.setAttachmentStatuses(linkIds(done.id), "Done", "mcp");
    const link = store.addProjectLink(store.inbox().id, { text: "ABC-3" });
    store.setAttachmentStatus(link.id, "Done", "mcp");
    expect(store.taskView(done.id).jiraDoneSuggested).toBe(false);
    expect(jiraDone()).toEqual([]);
  });

  it("still suggests, without a notification, when that kind is off", () => {
    store.updateSettings({ notifications: { jiraDone: false } });
    const task = jiraTask("Quiet", "ABC-1");
    store.applyJiraStatuses({ "ABC-1": "Done" });
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(true);
    expect(jiraDone()).toEqual([]);
  });

  it("dismisses until the status changes again", () => {
    const task = jiraTask("Dismiss me", "ABC-1");
    store.applyJiraStatuses({ "ABC-1": "Done" });
    store.dismissJiraDone(task.id);
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(false);
    expect(store.history({ limit: 1 }).events[0]).toMatchObject({
      kind: "attachment_changed",
      actor: "user",
      taskId: task.id,
      summary: 'Dismissed "Jira done - complete?" (ABC-1 Done)',
    });
    expect(() => store.dismissJiraDone(task.id)).toThrow(/no suggestion/);

    store.applyJiraStatuses({ "ABC-1": "Done" });
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(false);
    store.applyJiraStatuses({ "ABC-1": "Closed" });
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(true);
  });

  it("completing the task ends the suggestion, and reopening does not bring it back", () => {
    const task = jiraTask("Finish", "ABC-1");
    store.applyJiraStatuses({ "ABC-1": "Done" });
    store.completeTask(task.id);
    store.reopenTask(task.id);
    const view = store.taskView(task.id);
    expect(view.jiraDoneSuggested).toBe(false);
    expect(view.attachments[0].doneSuggestedFor).toBe("");
  });

  it("filters open tasks whose Jira is all done", () => {
    const all = jiraTask("All done", "ABC-1", "ABC-2");
    const half = jiraTask("Half", "ABC-1", "ABC-3");
    store.createTask({ title: "No Jira" });
    store.applyJiraStatuses({ "ABC-1": "Done", "ABC-2": "Closed" });
    expect(store.listTasks({ jiraDone: true }).map((x) => x.id)).toEqual([
      all.id,
    ]);
    // Dismissing hides the suggestion, not the fact.
    store.dismissJiraDone(all.id);
    expect(store.listTasks({ jiraDone: true }).map((x) => x.id)).toEqual([
      all.id,
    ]);
    expect(store.listTasks({ jiraDone: false }).map((x) => x.title)).toEqual(
      expect.arrayContaining(["Half", "No Jira"]),
    );
    expect(store.listTasks({ jiraDone: false }).map((x) => x.id)).toContain(
      half.id,
    );
  });

  it("a repeating task's next occurrence keeps the status, not the suggestion", () => {
    const task = store.createTask({
      title: "Weekly",
      recurrence: { kind: "daily" },
      attachments: [{ text: "ABC-9" }],
    });
    store.setAttachmentStatuses(linkIds(task.id), "To Do", "user");
    store.applyJiraStatuses({ "ABC-9": "Done" });
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(true);
    store.completeTask(task.id);
    const next = store
      .listTasks()
      .find((x) => x.title === "Weekly" && x.id !== task.id)!;
    expect(next.attachments[0]).toMatchObject({
      status: "Done",
      doneSuggestedFor: "",
    });
    expect(next.jiraDoneSuggested).toBe(false);
  });

  it("backups carry the suggestion and the setting", () => {
    store.updateSettings({ notifications: { jiraDone: false } });
    const task = jiraTask("Carried", "ABC-1");
    store.applyJiraStatuses({ "ABC-1": "Done" });
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    const other = makeTestStore().store;
    other.restoreBackup(backup);
    expect(other.taskView(task.id).jiraDoneSuggested).toBe(true);
    expect(other.settings().notifications.jiraDone).toBe(false);

    // A backup from before suggestions restores without them.
    for (const a of backup.data.attachments) delete a.doneSuggestedFor;
    other.restoreBackup(backup);
    expect(other.taskView(task.id).jiraDoneSuggested).toBe(false);
  });
});
