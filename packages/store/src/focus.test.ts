import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeEvent } from "@taskbook/contracts";
import { StoreError } from "./context";
import type { Store } from "./store";
import { makeTestStore, TEST_NOW, type TestStore } from "./testing";

let t: TestStore;
let store: Store;
let taskId: string;

const T0 = Date.parse(TEST_NOW);
/** The clock `minutes` (and `seconds`) after TEST_NOW. */
const at = (minutes: number, seconds = 0) => {
  const iso = new Date(T0 + minutes * 60_000 + seconds * 1000).toISOString();
  t.setNow(iso);
  return iso;
};
const focusEvents = (id = taskId) =>
  store
    .history({ taskId: id, limit: 50 })
    .events.filter((e) => e.kind === "task_focused");

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
  taskId = store.createTask({ title: "Write the spec" }).id;
});

describe("focus sessions", () => {
  it("starts with the default length and counts down", () => {
    const s = store.startFocus(taskId);
    expect(s.active).toMatchObject({
      taskId,
      title: "Write the spec",
      plannedMinutes: 25,
      running: true,
      focusedSeconds: 0,
      remainingSeconds: 1500,
      endsAt: new Date(T0 + 25 * 60_000).toISOString(),
    });
    at(10);
    expect(store.focusState().active).toMatchObject({
      focusedSeconds: 600,
      remainingSeconds: 900,
    });
  });

  it("takes the default length from settings, or the one asked for", () => {
    store.updateSettings({ focus: { defaultMinutes: 50 } });
    expect(store.startFocus(taskId).active?.plannedMinutes).toBe(50);
    expect(store.startFocus(taskId, 7).active?.plannedMinutes).toBe(7);
  });

  it("refuses a bad length, a closed task and an unknown one", () => {
    expect(() => store.startFocus(taskId, 0)).toThrow(/minutes/);
    expect(() => store.startFocus(taskId, 241)).toThrow(/minutes/);
    expect(() => store.startFocus("nope")).toThrow(StoreError);
    store.completeTask(taskId);
    expect(() => store.startFocus(taskId)).toThrow(/reopen it/);
    expect(store.focusState().active).toBeNull();
  });

  it("pauses and resumes without counting the pause", () => {
    store.startFocus(taskId);
    at(10);
    const paused = store.pauseFocus().active!;
    expect(paused).toMatchObject({ running: false, endsAt: null });
    expect(paused.remainingSeconds).toBe(900);
    at(40);
    expect(store.focusState().active?.remainingSeconds).toBe(900);
    const resumed = store.resumeFocus().active!;
    expect(resumed.running).toBe(true);
    expect(resumed.endsAt).toBe(new Date(T0 + 55 * 60_000).toISOString());
    at(45);
    expect(store.focusState().active?.focusedSeconds).toBe(900);
  });

  it("stopping logs the time on the task's history", () => {
    store.startFocus(taskId);
    at(12, 20);
    const stopped = store.stopFocus();
    expect(stopped).toMatchObject({ seconds: 740, completed: false });
    expect(store.focusState().active).toBeNull();
    expect(focusEvents().map((e) => e.summary)).toEqual(["Focused 12 min"]);
    expect(store.getTask(taskId).focusedSeconds).toBe(740);
  });

  it("drops a session stopped within a minute", () => {
    store.startFocus(taskId);
    at(0, 40);
    expect(store.stopFocus()).toBeNull();
    expect(focusEvents()).toEqual([]);
    expect(store.getTask(taskId).focusedSeconds).toBe(0);
    expect(store.stopFocus()).toBeNull();
  });

  it("one at a time: starting another ends the first and logs it", () => {
    const other = store.createTask({ title: "Review" }).id;
    store.startFocus(taskId);
    at(5);
    store.startFocus(other);
    expect(store.focusState().active?.taskId).toBe(other);
    expect(focusEvents().map((e) => e.summary)).toEqual(["Focused 5 min"]);
    expect(store.getTask(taskId).focusedSeconds).toBe(300);
  });

  it("finishes when the time is up, and asks what next", () => {
    store.startFocus(taskId);
    at(24);
    expect(store.finishDueFocus()).toBeNull();
    at(25, 20);
    const done = store.finishDueFocus()!;
    expect(done.late).toBe(false);
    expect(done.session).toMatchObject({
      seconds: 1500,
      completed: true,
      endedAt: new Date(T0 + 25 * 60_000).toISOString(),
    });
    expect(store.focusState()).toMatchObject({
      active: null,
      finished: { taskId, title: "Write the spec", seconds: 1500 },
    });
    expect(focusEvents().map((e) => [e.summary, e.actor])).toEqual([
      ["Focused 25 min", "system"],
    ]);
    expect(store.finishDueFocus()).toBeNull();
    store.dismissFocus();
    expect(store.focusState().finished).toBeNull();
  });

  it("a Mac that slept with the app running still gets asked", () => {
    store.startFocus(taskId);
    at(300);
    const done = store.finishDueFocus()!;
    expect(done.late).toBe(false);
    expect(store.focusState().finished?.taskId).toBe(taskId);
    // The history event is dated when the time ran out, not when it was seen.
    expect(focusEvents()[0].at).toBe(new Date(T0 + 25 * 60_000).toISOString());
  });

  it("a session that ran out before the app started ends without asking", () => {
    const dir = mkdtempSync(join(tmpdir(), "taskbook-focus-"));
    try {
      const file = join(dir, "db.sqlite");
      const first = makeTestStore(TEST_NOW, file);
      const id = first.store.createTask({ title: "A" }).id;
      first.store.startFocus(id);
      first.store.close();
      const later = new Date(T0 + 300 * 60_000).toISOString();
      const second = makeTestStore(later, file).store;
      expect(second.finishDueFocus()?.late).toBe(true);
      expect(second.focusState()).toMatchObject({
        active: null,
        finished: null,
      });
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("a session whose time is up but not yet ended (asleep)", () => {
    beforeEach(() => {
      store.startFocus(taskId);
      at(40);
    });
    const asked = () => store.focusState().finished?.taskId;
    const logged = () => focusEvents().map((e) => e.after);

    it("pause ends it as completed instead", () => {
      expect(store.pauseFocus().active).toBeNull();
      expect(asked()).toBe(taskId);
      expect(logged()).toEqual([
        { seconds: 1500, plannedMinutes: 25, completed: true },
      ]);
    });

    it("resume ends it too", () => {
      expect(store.resumeFocus().active).toBeNull();
      expect(asked()).toBe(taskId);
    });

    it("stop logs it as completed", () => {
      expect(store.stopFocus()).toMatchObject({
        completed: true,
        seconds: 1500,
      });
      expect(asked()).toBe(taskId);
    });

    it("+5 min starts a new session after it, crediting only the plan", () => {
      const next = store.extendFocus().active!;
      expect(next).toMatchObject({
        plannedMinutes: 5,
        remainingSeconds: 300,
        running: true,
      });
      expect(logged()).toEqual([
        { seconds: 1500, plannedMinutes: 25, completed: true },
      ]);
    });

    it("start ends it as completed before the new one", () => {
      const other = store.createTask({ title: "Next" }).id;
      store.startFocus(other);
      expect(logged()).toEqual([
        { seconds: 1500, plannedMinutes: 25, completed: true },
      ]);
      expect(store.focusState().active?.taskId).toBe(other);
    });
  });

  it("+5 min extends the active session, or starts one after it finished", () => {
    store.startFocus(taskId);
    expect(store.extendFocus().active?.plannedMinutes).toBe(30);
    at(30);
    store.finishDueFocus();
    const next = store.extendFocus().active!;
    expect(next).toMatchObject({ taskId, plannedMinutes: 5, running: true });
    expect(store.focusState().finished).toBeNull();
    store.stopFocus();
    expect(() => store.extendFocus()).toThrow(/No focus session/);
  });

  it("stops with its task: done, cancelled or deleted", () => {
    store.startFocus(taskId);
    at(20);
    store.completeTask(taskId);
    expect(store.focusState().active).toBeNull();
    expect(focusEvents().map((e) => e.summary)).toEqual(["Focused 20 min"]);

    const b = store.createTask({ title: "B" }).id;
    store.startFocus(b);
    at(30);
    store.updateTask(b, { status: "cancelled" });
    expect(store.focusState().active).toBeNull();

    const c = store.createTask({ title: "C" }).id;
    store.startFocus(c);
    store.deleteTask(c);
    expect(store.focusState().active).toBeNull();
  });

  it("other edits to the task keep it running", () => {
    store.startFocus(taskId);
    store.updateTask(taskId, { title: "Write the spec v2", status: "doing" });
    expect(store.focusState().active).toMatchObject({
      title: "Write the spec v2",
      running: true,
    });
  });

  it("deleting the task in focus tells listeners about focus", () => {
    store.startFocus(taskId);
    const seen: ChangeEvent[] = [];
    store.onChange((e) => seen.push(e));
    store.deleteTask(taskId);
    expect(seen[0].entities).toContain("focus");
  });

  it("tells listeners about focus changes", () => {
    const seen: ChangeEvent[] = [];
    store.onChange((e) => seen.push(e));
    store.startFocus(taskId);
    store.pauseFocus();
    expect(seen.map((e) => e.entities.includes("focus"))).toEqual([true, true]);
    expect(seen[0].taskIds).toContain(taskId);
  });

  it("refuses pause and resume with nothing active", () => {
    expect(() => store.pauseFocus()).toThrow(/No focus session/);
    expect(() => store.resumeFocus()).toThrow(/No focus session/);
  });

  it("backups carry ended sessions; the active one is not kept", () => {
    store.startFocus(taskId);
    at(25);
    store.stopFocus();
    store.startFocus(taskId);
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    expect(backup.data.focusSessions).toHaveLength(1);

    const other = makeTestStore().store;
    const counts = other.restoreBackup(backup);
    expect(counts.focusSessions).toBe(1);
    expect(other.getTask(taskId).focusedSeconds).toBe(1500);
    expect(other.focusState().active).toBeNull();

    // An older backup has none; a session on a missing task is dropped.
    const old = structuredClone(backup);
    delete old.data.focusSessions;
    expect(other.restoreBackup(old).focusSessions).toBe(0);
    const stray = structuredClone(backup);
    stray.data.focusSessions[0].taskId = "missing";
    expect(other.restoreBackup(stray).focusSessions).toBe(0);
  });

  it("a restore stops the active session", () => {
    const backup = JSON.parse(JSON.stringify(store.exportBackup("1.0.0")));
    store.startFocus(taskId);
    store.restoreBackup(backup);
    expect(store.focusState().active).toBeNull();
  });

  it("settings: the default length is 25 or 50", () => {
    expect(store.settings().focus.defaultMinutes).toBe(25);
    expect(() =>
      store.updateSettings({ focus: { defaultMinutes: 30 as 25 } }),
    ).toThrow(/25, 50/);
  });
});
