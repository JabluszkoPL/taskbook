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
  store.createPerson({ name: "Maya Nowak", handle: "maya" });
  store.createPerson({ name: "Jess" });
});

describe("waiting on over MCP", () => {
  it("update_task sets the person by handle or name and returns it", () => {
    store.createTask({ title: "Get the build" });
    const res = run("update_task", {
      task: "Get the build",
      waiting_on: "@maya",
    });
    expect(res.updated).toMatchObject({
      status: "waiting",
      waitingOn: "@maya",
      waitingSince: "2026-12-14T09:00:00.000Z",
      people: ["@maya"],
    });
    const again = run("update_task", {
      task: "Get the build",
      waiting_on: "Jess",
    });
    expect(again.updated.waitingOn).toBe("@jess");
    expect(again.updated.waitingSince).toBe("2026-12-14T09:00:00.000Z");
  });

  it("clears it with null, an empty string or clear", () => {
    for (const clear of [
      { waiting_on: null },
      { waiting_on: "" },
      { clear: ["waiting_on"] },
    ]) {
      const t = store.createTask({ title: "x" });
      run("update_task", { task: t.id, waiting_on: "maya" });
      const res = run("update_task", { task: t.id, ...clear });
      expect(res.updated.status).toBe("waiting");
      expect(res.updated.waitingOn).toBeUndefined();
    }
  });

  it("refuses an unknown person", () => {
    store.createTask({ title: "x" });
    const r = callTool(
      "update_task",
      { task: "x", waiting_on: "@nobody" },
      ctx(),
      { allowWrites: true },
    );
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/No person matches/);
  });

  it("list_tasks filters by it and get_agenda shows it on waiting tasks", () => {
    const a = store.createTask({ title: "a" });
    store.createTask({ title: "b" });
    run("update_task", { task: a.id, waiting_on: "maya" });
    expect(
      run("list_tasks", { waiting_on: "Maya Nowak" }).tasks.map(
        (t: { id: string }) => t.id,
      ),
    ).toEqual([a.id]);
    const agenda = run("get_agenda");
    expect(agenda.waiting).toEqual([
      expect.objectContaining({
        id: a.id,
        waitingOn: "@maya",
        waitingSince: "2026-12-14T09:00:00.000Z",
      }),
    ]);
  });
});
