import { makeTestStore, type TestStore } from "@taskbook/store/testing";
import type { Store } from "@taskbook/store";
import { callTool, runTool } from "./index";

let t: TestStore;
let store: Store;
const ctx = () => ({ store });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown> = {}): any =>
  runTool(name, args, ctx(), { allowWrites: true });

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
});

describe("focus tools", () => {
  it("start_focus and stop_focus log time that get_task reports", () => {
    const id = store.createTask({ title: "Write the spec" }).id;
    const started = run("start_focus", { task: "write the spec", minutes: 50 });
    expect(started.focus).toMatchObject({
      task: { id, title: "Write the spec" },
      plannedMinutes: 50,
      endsAt: "2026-12-14T09:50:00.000Z",
    });
    expect(run("get_task", { task: id }).focus).toMatchObject({
      running: true,
      minutesLeft: 50,
    });

    t.setNow("2026-12-14T09:30:00.000Z");
    expect(run("stop_focus")).toEqual({
      stopped: { id, title: "Write the spec" },
      logged: "Focused 30 min",
      minutes: 30,
    });
    const task = run("get_task", { task: id });
    expect(task.focusedMinutes).toBe(30);
    expect(task.focus).toBeUndefined();
    expect(
      store
        .history({ taskId: id })
        .events.find((e) => e.kind === "task_focused")?.actor,
    ).toBe("mcp");
    expect(run("stop_focus").stopped).toBeNull();
  });

  it("says which session it stopped first", () => {
    store.createTask({ title: "A" });
    store.createTask({ title: "B" });
    run("start_focus", { task: "A" });
    expect(run("start_focus", { task: "B" }).stoppedFirst).toMatchObject({
      title: "A",
    });
  });

  it("refuses a done task and writes off", () => {
    const id = store.createTask({ title: "Done one" }).id;
    store.completeTask(id);
    const r = callTool("start_focus", { task: id }, ctx(), {
      allowWrites: true,
    });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/reopen it/);
    expect(
      callTool("stop_focus", {}, ctx(), { allowWrites: false }).isError,
    ).toBe(true);
  });
});
