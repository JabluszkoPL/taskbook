import { makeTestStore } from "@taskbook/store/testing";
import type { Store } from "@taskbook/store";
import { callTool, runTool } from "./index";

let store: Store;
const ctx = () => ({ store });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown> = {}): any =>
  runTool(name, args, ctx(), { allowWrites: true });
const fails = (name: string, args: Record<string, unknown> = {}) => {
  const r = callTool(name, args, ctx(), { allowWrites: true });
  expect(r.isError).toBe(true);
  return r.content[0].text as string;
};

beforeEach(() => {
  store = makeTestStore().store;
});

describe("checklist tools", () => {
  it("lists, creates and applies by name, as mcp", () => {
    expect(run("list_checklists")).toEqual([
      {
        id: expect.any(String),
        name: "Release checklist",
        items: [
          { title: "Smoke test" },
          { title: "Update changelog" },
          { title: "Tag build" },
          { title: "Announce release" },
        ],
      },
    ]);
    const made = run("create_checklist", {
      name: "Review",
      items: [{ title: "Read", notes: "All of it" }, { title: "Run" }],
    });
    expect(made.created.items).toEqual([
      { title: "Read", notes: "All of it" },
      { title: "Run" },
    ]);

    run("create_task", { title: "PR 7" });
    run("create_task", { title: "run", parent: "PR 7" });
    const res = run("apply_checklist", { checklist: "review", task: "PR 7" });
    expect(res.task.title).toBe("PR 7");
    expect(res.added.map((t: { title: string }) => t.title)).toEqual(["Read"]);
    expect(res.skipped).toEqual(["Run"]);
    expect(store.history({ limit: 1 }).events[0]).toMatchObject({
      kind: "checklist_applied",
      actor: "mcp",
    });
  });

  it("saves a task's subtasks with from_task", () => {
    run("create_task", { title: "Trip" });
    run("create_task", { title: "Passport", parent: "Trip" });
    const res = run("create_checklist", { name: "Travel", from_task: "Trip" });
    expect(res.created.items).toEqual([{ title: "Passport" }]);
  });

  it("explains a bad request", () => {
    expect(fails("create_checklist", { name: "x" })).toMatch(
      /either items or from_task/,
    );
    expect(fails("apply_checklist", { checklist: "Nope", task: "x" })).toMatch(
      /No checklist matches "Nope"/,
    );
    run("create_task", { title: "Top" });
    run("create_task", { title: "Sub", parent: "Top" });
    expect(
      fails("apply_checklist", { checklist: "Release checklist", task: "Sub" }),
    ).toMatch(/one level deep/);
  });
});
