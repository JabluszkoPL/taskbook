import type { ChangeEvent } from "@taskbook/contracts";
import { makeTestStore, type TestStore } from "./testing";
import { Store } from "./store";

let t: TestStore;
let store: Store;
let events: ChangeEvent[];

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
  events = [];
  store.onChange((e) => events.push(e));
});

const unlocked = () =>
  store
    .achievements()
    .achievements.filter((a) => a.unlockedAt)
    .map((a) => a.id);

/** Add a task at the current clock and mark it done after `minutes`. */
function finish(title: string, minutes = 30, extra = {}) {
  const task = store.createTask({ title, ...extra });
  const now = store.now().getTime();
  t.setNow(new Date(now + minutes * 60_000).toISOString());
  store.completeTask(task.id);
  return task;
}

describe("achievements", () => {
  it("unlocks First Step with the first task and says so on the event", () => {
    finish("Write the brief");
    expect(unlocked()).toEqual(["first-step"]);
    const last = events[events.length - 1]!;
    expect(last.achievements?.map((a) => a.id)).toEqual(["first-step"]);
    expect(last.entities).toContain("achievements");
    expect(store.achievements().stats.total).toBe(1);
  });

  it("puts nothing on an event that unlocked nothing", () => {
    finish("One");
    events = [];
    finish("Two");
    expect(events.every((e) => !e.achievements)).toBe(true);
  });

  it("is a Night Owl at 23:00 in Warsaw", () => {
    t.setNow("2026-12-14T21:30:00.000Z"); // 22:30 Warsaw
    finish("Late one", 30);
    expect(unlocked()).toContain("night-owl");
  });

  it("is an Early Bird at 04:00 in Warsaw", () => {
    t.setNow("2026-12-15T02:30:00.000Z"); // 03:30 Warsaw
    finish("Early one", 30);
    expect(unlocked()).toContain("early-bird");
    expect(unlocked()).not.toContain("night-owl");
  });

  it("counts a task once: reopening and finishing it again adds nothing", () => {
    const task = finish("Once");
    store.reopenTask(task.id);
    t.setNow("2026-12-14T21:30:00.000Z");
    store.completeTask(task.id);
    expect(store.achievements().stats.total).toBe(1);
    expect(unlocked()).not.toContain("night-owl");
  });

  it("ignores completions by an import or by Taskbook itself", () => {
    const task = store.createTask({ title: "Imported" });
    store.completeTask(task.id, "import");
    expect(store.achievements().stats.total).toBe(0);
    expect(unlocked()).toEqual([]);
  });

  it("gives the AI assistant its badge", () => {
    const task = store.createTask({ title: "For the bot" });
    store.completeTask(task.id, "mcp");
    expect(unlocked()).toEqual(
      expect.arrayContaining(["first-step", "robot-sidekick"]),
    );
  });

  it("sweeps clean with a bulk of five", () => {
    const ids = [1, 2, 3, 4, 5].map(
      (n) => store.createTask({ title: `Bulk ${n}` }).id,
    );
    t.setNow("2026-12-14T09:30:00.000Z");
    store.bulk({ ids, action: "status", status: "done" });
    expect(unlocked()).toEqual(
      expect.arrayContaining(["first-step", "clean-sweep"]),
    );
    expect(store.achievements().stats).toMatchObject({ total: 5, today: 5 });
  });

  it("keeps a streak over days", () => {
    for (const day of ["2026-12-14", "2026-12-15", "2026-12-16"]) {
      t.setNow(`${day}T09:00:00.000Z`);
      finish(`Task on ${day}`);
    }
    expect(unlocked()).toContain("hat-trick");
    expect(store.achievements().stats).toMatchObject({
      currentStreak: 3,
      bestStreak: 3,
    });
  });

  it("empties the Inbox and clears the agenda", () => {
    const tasks = [1, 2, 3].map((n) => store.createTask({ title: `T${n}` }));
    t.setNow("2026-12-14T09:30:00.000Z");
    store.completeTask(tasks[0]!.id);
    store.completeTask(tasks[1]!.id);
    expect(unlocked()).not.toContain("inbox-zero");
    store.completeTask(tasks[2]!.id);
    expect(unlocked()).toEqual(
      expect.arrayContaining(["inbox-zero", "all-clear"]),
    );
  });

  it("shows secrets as ??? until earned, with progress for counted ones", () => {
    const list = store.achievements();
    const leet = list.achievements.find((a) => a.id === "leet")!;
    expect(leet.title).toBe("???");
    expect(leet.progress).toBe(null);
    const centurion = list.achievements.find((a) => a.id === "centurion")!;
    expect(centurion.progress).toEqual({ value: 0, target: 100 });
  });

  it("travels in a backup, and a restore adds to what is there", () => {
    finish("Backed up");
    const file = store.exportBackup("test");
    expect(file.data.achievements?.map((a) => a.id)).toEqual(["first-step"]);
    expect(file.data.completions).toHaveLength(1);

    const other = makeTestStore().store;
    other.restoreBackup(file);
    expect(
      other
        .achievements()
        .achievements.filter((a) => a.unlockedAt)
        .map((a) => a.id),
    ).toEqual(["first-step"]);
    expect(other.achievements().stats.total).toBe(1);

    // A backup without them takes nothing away.
    const bare = structuredClone(file);
    delete bare.data.achievements;
    delete bare.data.completions;
    other.restoreBackup(bare);
    expect(other.achievements().stats.total).toBe(1);
  });

  it("fills the completion log once from the history it finds", () => {
    finish("Remembered");
    store.db.run("DELETE FROM completion_log");
    store.db.run("DELETE FROM meta WHERE k = 'completion_log_backfilled'");
    // Opening the same database again runs the backfill.
    const reopened = new Store(store.db);
    expect(reopened.achievements().stats.total).toBe(1);
  });
});
