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
  return r.content[0].text;
};

beforeEach(() => {
  store = makeTestStore().store;
});

describe("blocker tools", () => {
  it("adds a blocker by title or short id, across projects, as mcp", () => {
    store.createProject({ name: "Beta" });
    const a = store.createTask({ title: "Ship the build" });
    const b = run("create_task", {
      title: "Fix the crash",
      project: "Beta",
    }).created;
    const res = run("add_blocker", {
      task: "Ship the build",
      blocked_by: `#${b.id.slice(0, 8)}`,
    });
    expect(res.task).toMatchObject({
      id: a.id,
      blocked: true,
      openBlockers: [{ id: b.id, title: "Fix the crash", status: "todo" }],
    });
    expect(res.blockedBy).toEqual([
      { id: b.id, title: "Fix the crash", status: "todo" },
    ]);
    expect(store.history({ taskId: a.id, limit: 1 }).events[0]).toMatchObject({
      kind: "blocker_added",
      actor: "mcp",
    });
    // Again: a no-op, said so.
    expect(run("add_blocker", { task: a.id, blocked_by: b.id }).note).toMatch(
      /already blocked/,
    );
  });

  it("refuses self-links and loops with a clear message", () => {
    const a = store.createTask({ title: "A" });
    const b = store.createTask({ title: "B" });
    expect(fails("add_blocker", { task: "A", blocked_by: "A" })).toBe(
      "A task can't block itself.",
    );
    run("add_blocker", { task: a.id, blocked_by: b.id });
    expect(fails("add_blocker", { task: "B", blocked_by: "A" })).toMatch(
      /loop: "B" waits for "A" waits for "B"/,
    );
  });

  it("get_task lists blockedBy and blocking; list_tasks filters blocked", () => {
    const a = store.createTask({ title: "A" });
    const b = store.createTask({ title: "B" });
    run("add_blocker", { task: "A", blocked_by: "B" });
    const ga = run("get_task", { task: "A" });
    expect(ga.blockedBy).toEqual([{ id: b.id, title: "B", status: "todo" }]);
    expect(ga.blocking).toEqual([]);
    expect(run("get_task", { task: "B" }).blocking).toEqual([
      { id: a.id, title: "A", status: "todo" },
    ]);
    expect(
      run("list_tasks", { blocked: true }).tasks.map(
        (t: { id: string }) => t.id,
      ),
    ).toEqual([a.id]);
    expect(
      run("list_tasks", { blocked: false }).tasks.map(
        (t: { id: string }) => t.id,
      ),
    ).toEqual([b.id]);
  });

  it("complete_task says which tasks it unblocked", () => {
    const a = store.createTask({ title: "A" });
    store.createTask({ title: "B" });
    const c = store.createTask({ title: "C" });
    run("add_blocker", { task: "A", blocked_by: "B" });
    run("add_blocker", { task: "C", blocked_by: "B" });
    run("add_blocker", { task: "C", blocked_by: "A" });
    const res = run("complete_task", { task: "B" });
    expect(res.unblocked).toEqual([{ id: a.id, title: "A" }]);
    expect(store.taskView(c.id).openBlockers.map((r) => r.id)).toEqual([a.id]);
    expect(store.history({ taskId: a.id, limit: 1 }).events[0]).toMatchObject({
      kind: "task_unblocked",
      actor: "mcp",
    });
  });

  it("removes a blocker, finding it among the task's own", () => {
    const a = store.createTask({ title: "A" });
    const b = store.createTask({ title: "Same title" });
    store.createTask({ title: "Same title" });
    store.addBlocker(a.id, b.id);
    const res = run("remove_blocker", { task: "A", blocked_by: "Same title" });
    expect(res.blockedBy).toEqual([]);
    expect(store.history({ taskId: a.id, limit: 1 }).events[0]).toMatchObject({
      kind: "blocker_removed",
      actor: "mcp",
    });
    expect(fails("remove_blocker", { task: "A", blocked_by: b.id })).toBe(
      '"A" is not blocked by "Same title". It has no blockers.',
    );
  });

  it("is refused while writes are off", () => {
    store.createTask({ title: "A" });
    store.createTask({ title: "B" });
    const r = callTool("add_blocker", { task: "A", blocked_by: "B" }, ctx(), {
      allowWrites: false,
    });
    expect(r.isError).toBe(true);
  });
});
