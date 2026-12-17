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

describe("talking point tools", () => {
  it("adds, lists with what is worth raising, and checks off, as mcp", () => {
    const jess = store.createPerson({ name: "Jess Doe", handle: "jess" });
    const review = store.createTask({
      title: "Review the spec",
      dueDate: "2026-12-16",
    });
    store.updateTask(review.id, { waitingOn: jess.id });
    const budget = store.createTask({
      title: "Budget",
      dueDate: "2026-12-10",
    });
    store.addPeople(budget.id, { personIds: [jess.id] });

    const added = run("add_talking_point", {
      person: "@jess",
      text: "Promotion timeline",
    });
    expect(added).toEqual({
      added: { id: expect.any(String), text: "Promotion timeline" },
      person: { id: jess.id, name: "Jess Doe" },
      openPoints: 1,
    });
    const linked = run("add_talking_point", { person: "jess", task: "Budget" });
    expect(linked.added).toMatchObject({
      text: "Budget",
      task: { id: budget.id, title: "Budget", status: "todo" },
    });
    expect(store.history({ limit: 1 }).events[0]).toMatchObject({
      actor: "mcp",
      kind: "talking_point_added",
    });

    const list = run("list_talking_points", { person: "Jess Doe" });
    expect(list.open.map((p: { text: string }) => p.text)).toEqual([
      "Promotion timeline",
      "Budget",
    ]);
    expect(list).not.toHaveProperty("discussed");
    expect(
      list.worthRaising.waitingOn.map((t: { id: string }) => t.id),
    ).toEqual([review.id]);
    expect(list.worthRaising.dueSoon.map((t: { id: string }) => t.id)).toEqual([
      budget.id,
    ]);
    expect(run("list_people")[0]).toMatchObject({ openTalkingPoints: 2 });

    const done = run("complete_talking_point", {
      point: "promotion timeline",
      person: "@jess",
    });
    expect(done.point).toMatchObject({
      text: "Promotion timeline",
      done: true,
    });
    expect(done.openPoints).toHaveLength(1);
    const after = run("list_talking_points", {
      person: "@jess",
      include_discussed: true,
    });
    expect(after.discussed).toEqual([
      {
        id: added.added.id,
        text: "Promotion timeline",
        discussedAt: expect.any(String),
      },
    ]);

    const back = run("complete_talking_point", {
      point: added.added.id,
      done: false,
    });
    expect(back.point.done).toBe(false);
    expect(back.openPoints.map((p: { text: string }) => p.text)).toEqual([
      "Budget",
      "Promotion timeline",
    ]);
  });

  it("explains what is wrong", () => {
    store.createPerson({ name: "Jess", handle: "jess" });
    expect(fails("add_talking_point", { person: "@jess" })).toMatch(
      /text, a task, or both/,
    );
    expect(fails("complete_talking_point", { point: "nope" })).toMatch(
      /No talking point with id "nope"/,
    );
    run("add_talking_point", { person: "@jess", text: "One" });
    expect(
      fails("complete_talking_point", { point: "Two", person: "@jess" }),
    ).toMatch(/No talking point with Jess matches "Two". Known: "One"/);
  });
});
