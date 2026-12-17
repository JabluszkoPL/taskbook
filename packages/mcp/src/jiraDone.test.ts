import { makeTestStore } from "@taskbook/store/testing";
import type { Store } from "@taskbook/store";
import { callTool, runTool } from "./index";

let store: Store;
const ctx = () => ({ store });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown> = {}): any =>
  runTool(name, args, ctx(), { allowWrites: true });

beforeEach(() => {
  store = makeTestStore().store;
});

describe("Jira done over MCP", () => {
  it("set_jira_status to Done suggests completing; list_tasks finds and flags it; dismiss hides it", () => {
    const a = store.createTask({
      title: "Fix login",
      attachments: [{ text: "ABC-1" }],
    });
    store.createTask({ title: "Other", attachments: [{ text: "ABC-2" }] });
    store.createTask({ title: "Plain" });
    // Read once before: the first status of a link suggests nothing.
    run("set_jira_status", { key: "ABC-1", status: "In Progress" });

    const set = run("set_jira_status", { key: "ABC-1", status: "Done" });
    expect(set.updated).toEqual([
      expect.objectContaining({ taskId: a.id, jiraDoneSuggested: true }),
    ]);
    expect(
      store.undeliveredNotifications().map((n) => [n.kind, n.title]),
    ).toEqual([["jira_done", "ABC-1 is Done - complete Fix login?"]]);

    const done = run("list_tasks", { jira_done: true });
    expect(done.tasks).toEqual([
      expect.objectContaining({ id: a.id, jiraDoneSuggested: true }),
    ]);
    expect(
      run("list_tasks", { jira_done: false }).tasks.map(
        (t: { title: string }) => t.title,
      ),
    ).toEqual(expect.arrayContaining(["Other", "Plain"]));
    expect(
      run("list_tasks", {}).tasks.find((t: { id: string }) => t.id !== a.id),
    ).not.toHaveProperty("jiraDoneSuggested");

    const dismissed = run("dismiss_jira_done", { task: "Fix login" });
    expect(dismissed.dismissed).not.toHaveProperty("jiraDoneSuggested");
    expect(store.history({ limit: 1 }).events[0].actor).toBe("mcp");
    // Still all done in Jira: the filter keeps it.
    expect(run("list_tasks", { jira_done: true }).total).toBe(1);

    const again = callTool("dismiss_jira_done", { task: a.id }, ctx(), {
      allowWrites: true,
    });
    expect(again.isError).toBe(true);
    expect(again.content[0].text).toMatch(/no suggestion/);
  });

  it("dismiss_jira_done is a write: refused while writes are off", () => {
    const r = callTool("dismiss_jira_done", { task: "x" }, ctx(), {
      allowWrites: false,
    });
    expect(r.isError).toBe(true);
  });
});
