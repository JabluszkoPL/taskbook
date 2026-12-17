import { makeTestStore } from "@taskbook/store/testing";
import type { Store } from "@taskbook/store";
import { runTool } from "./index";

let store: Store;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown> = {}): any =>
  runTool(name, args, { store }, { allowWrites: true });
const ids = (list: { id: string }[]) => list.map((t) => t.id);

beforeEach(() => {
  store = makeTestStore().store;
});

describe("someday over MCP", () => {
  it("create_task parks a task by flag or by a quick-add line", () => {
    const flagged = run("create_task", {
      title: "Learn the piano",
      someday: true,
    });
    expect(flagged.created).toMatchObject({
      title: "Learn the piano",
      someday: true,
      due: "2026-12-14",
    });
    const line = run("create_task", { line: "Visit Lisbon someday" });
    expect(line.created).toMatchObject({
      title: "Visit Lisbon",
      someday: true,
    });
    expect(line.parsed).toContain("someday: Someday");
    const plain = run("create_task", { title: "Pay the bill" });
    expect(plain.created).not.toHaveProperty("someday");
  });

  it("update_task parks and schedules; a new due brings it back", () => {
    const t = store.createTask({ title: "Read a book" });
    expect(
      run("update_task", { task: t.id, someday: true }).updated.someday,
    ).toBe(true);
    const back = run("update_task", { task: t.id, due: "2026-12-20" });
    expect(back.updated).toMatchObject({ due: "2026-12-20" });
    expect(back.updated).not.toHaveProperty("someday");
    run("update_task", { task: t.id, someday: true });
    expect(
      run("update_task", { task: t.id, someday: false }).updated,
    ).not.toHaveProperty("someday");
  });

  it("list_tasks filters on it; the agenda and 1:1 lists leave parked tasks out", () => {
    const jess = store.createPerson({ name: "Jess" });
    const parked = store.createTask({
      title: "Parked",
      dueDate: "2026-12-01",
      handles: ["jess"],
      someday: true,
    });
    const live = store.createTask({ title: "Live", handles: ["jess"] });
    expect(ids(run("list_tasks", { someday: true }).tasks)).toEqual([
      parked.id,
    ]);
    expect(ids(run("list_tasks", { someday: false }).tasks)).toEqual([live.id]);
    expect(ids(run("list_tasks").tasks)).toEqual([parked.id, live.id]);
    expect(run("list_tasks", { overdue: true }).total).toBe(0);

    const agenda = run("get_agenda");
    expect(agenda.overdue).toEqual([]);
    expect(ids(agenda.dueToday)).toEqual([live.id]);

    const points = run("list_talking_points", { person: jess.id });
    expect(ids(points.worthRaising.dueSoon)).toEqual([live.id]);

    expect(run("list_projects")[0]).toMatchObject({
      name: "Inbox",
      overdue: 0,
      someday: 1,
    });
  });
});
