import { makeTestStore } from "@taskbook/store/testing";
import type { Store } from "@taskbook/store";
import { runTool } from "./index";

let store: Store;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown> = {}): any =>
  runTool(name, args, { store }, { allowWrites: true });

beforeEach(() => {
  store = makeTestStore().store;
});

describe("priority star over MCP", () => {
  it("create_task stars from the field or a standalone ! in the line", () => {
    expect(
      run("create_task", { title: "Hot", starred: true }).created,
    ).toMatchObject({ title: "Hot", starred: true });
    const line = run("create_task", { line: "Fix crash ! tomorrow" });
    expect(line.created).toMatchObject({ title: "Fix crash", starred: true });
    expect(line.parsed).toContain("star: Starred");
    const plain = run("create_task", { title: "Calm" }).created;
    expect(plain).not.toHaveProperty("starred");
  });

  it("update_task stars and unstars", () => {
    store.createTask({ title: "Ship" });
    expect(
      run("update_task", { task: "Ship", starred: true }).updated,
    ).toMatchObject({ starred: true });
    expect(
      run("update_task", { task: "Ship", starred: false }).updated,
    ).not.toHaveProperty("starred");
  });

  it("list_tasks filters by the star and sorts starred first", () => {
    store.createTask({ title: "A", dueDate: "2026-12-15" });
    store.createTask({ title: "B", dueDate: "2026-12-20", starred: true });
    const titles = (args: Record<string, unknown>) =>
      run("list_tasks", args).tasks.map((t: { title: string }) => t.title);
    expect(titles({ starred: true })).toEqual(["B"]);
    expect(titles({ starred: false })).toEqual(["A"]);
    expect(titles({})).toEqual(["A", "B"]);
    expect(titles({ sort: "starred" })).toEqual(["B", "A"]);
  });

  it("get_agenda lists starred tasks first", () => {
    store.createTask({ title: "Early", dueTime: "08:00" });
    store.createTask({ title: "Late", dueTime: "18:00", starred: true });
    const agenda = run("get_agenda", {});
    expect(
      agenda.dueToday.map((t: { title: string; starred?: boolean }) => [
        t.title,
        t.starred ?? false,
      ]),
    ).toEqual([
      ["Late", true],
      ["Early", false],
    ]);
  });
});
