import { act, renderHook } from "@testing-library/react";
import type { CelebrationSettings } from "@taskbook/core";
import {
  CELEBRATION_VARIANTS,
  MARK_MS,
  celebrate,
  milestoneCrossed,
  tierWord,
  useCelebration,
  variantFor,
  type DoneToday,
} from "./celebrate";
import { api } from "./api";
import { fakeServer } from "../test/server";
import { task } from "../test/fixtures";

const DAY = "2026-12-14";
const at = (count: number, day = DAY): DoneToday => ({ day, count });

const ON: CelebrationSettings = {
  enabled: true,
  every: 5,
  sound: false,
  volume: "medium",
};
const LOUD: CelebrationSettings = {
  enabled: true,
  every: 5,
  sound: true,
  volume: "high",
};
const OFF: CelebrationSettings = { ...ON, enabled: false };

describe("milestoneCrossed", () => {
  it("is null on the first answer", () => {
    expect(milestoneCrossed(null, at(5), 5)).toBeNull();
  });

  it("gives the multiple of 5 the count reached or passed", () => {
    expect(milestoneCrossed(at(4), at(5), 5)).toBe(5);
    expect(milestoneCrossed(at(3), at(7), 5)).toBe(5);
    expect(milestoneCrossed(at(9), at(10), 5)).toBe(10);
  });

  it("gives the highest one when a bulk passes two", () => {
    expect(milestoneCrossed(at(3), at(13), 5)).toBe(10);
  });

  it("is null without a crossing, on the same value and on a decrease", () => {
    expect(milestoneCrossed(at(5), at(6), 5)).toBeNull();
    expect(milestoneCrossed(at(5), at(5), 5)).toBeNull();
    expect(milestoneCrossed(at(6), at(4), 5)).toBeNull();
    expect(milestoneCrossed(at(10), at(9), 5)).toBeNull();
  });

  it("counts a new day from 0, whatever the day before reached", () => {
    expect(milestoneCrossed(at(9), at(1, "2026-12-15"), 5)).toBeNull();
    expect(milestoneCrossed(at(9), at(4, "2026-12-15"), 5)).toBeNull();
    expect(milestoneCrossed(at(4), at(5, "2026-12-15"), 5)).toBe(5);
    expect(milestoneCrossed(at(3), at(6, "2026-12-15"), 5)).toBe(5);
    expect(milestoneCrossed(at(20), at(12, "2026-12-15"), 5)).toBe(10);
  });

  it("is still null on the first answer of all, on any day", () => {
    expect(milestoneCrossed(null, at(6, "2026-12-15"), 5)).toBeNull();
  });

  it("uses the step from the settings", () => {
    expect(milestoneCrossed(at(2), at(3), 3)).toBe(3);
    expect(milestoneCrossed(at(3), at(5), 3)).toBeNull();
    expect(milestoneCrossed(at(5), at(6), 3)).toBe(6);
    expect(milestoneCrossed(at(2), at(10), 3)).toBe(9);
    expect(milestoneCrossed(at(0), at(1), 1)).toBe(1);
    expect(milestoneCrossed(at(1), at(2), 1)).toBe(2);
  });
});

describe("variantFor", () => {
  it("is the same for the same day and milestone", () => {
    expect(variantFor(DAY, 5, 5)).toBe(variantFor(DAY, 5, 5));
    expect(CELEBRATION_VARIANTS).toContain(variantFor(DAY, 5, 5));
  });

  it("rotates through all four over one day", () => {
    const seen = [5, 10, 15, 20].map((m) => variantFor(DAY, m, 5));
    expect(new Set(seen).size).toBe(4);
    expect(variantFor(DAY, 25, 5)).toBe(seen[0]);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
  });

  it("starts somewhere else the next day", () => {
    expect(variantFor("2026-12-15", 5, 5)).not.toBe(variantFor(DAY, 5, 5));
    // (14 + 1) % 4 = 3, (15 + 1) % 4 = 0
    expect(variantFor(DAY, 5, 5)).toBe("fireworks");
    expect(variantFor("2026-12-15", 5, 5)).toBe("cannons");
  });
});

describe("tierWord", () => {
  it("grows with the count", () => {
    expect(tierWord(5)).toBe("Nice");
    expect(tierWord(10)).toBe("Great");
    expect(tierWord(12)).toBe("Great");
    expect(tierWord(15)).toBe("Awesome");
    expect(tierWord(20)).toBe("Unstoppable");
    expect(tierWord(25)).toBe("Legendary");
    expect(tierWord(40)).toBe("Legendary");
  });
});

describe("celebrate", () => {
  beforeEach(() => {
    // setup.ts fakes only Date; the mark's age is read from performance.
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    celebrate.reset();
  });

  it("stays quiet without a completion from this window", () => {
    celebrate.observe(at(4), ON);
    celebrate.observe(at(5), ON);
    expect(celebrate.current()).toBeNull();
  });

  it("celebrates a crossing this window caused", () => {
    celebrate.observe(at(4), LOUD);
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), LOUD);
    expect(celebrate.current()).toMatchObject({
      variant: variantFor(DAY, 5, 5),
      count: 5,
      preview: false,
      sound: true,
      volume: "high",
    });
  });

  it("celebrates every Nth task, as the settings say", () => {
    const every3 = { ...ON, every: 3 };
    celebrate.observe(at(2), every3);
    celebrate.markLocalCompletion();
    celebrate.observe(at(3), every3);
    expect(celebrate.current()).toMatchObject({
      variant: variantFor(DAY, 3, 3),
      count: 3,
    });
    celebrate.stop();
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), every3);
    expect(celebrate.current()).toBeNull();
  });

  it("shows the real count and the highest milestone of a bulk", () => {
    celebrate.observe(at(3), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(13), ON);
    expect(celebrate.current()).toMatchObject({
      variant: variantFor(DAY, 10, 5),
      count: 13,
      sound: false,
    });
  });

  it("does not celebrate the first answer, even with a mark", () => {
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), ON);
    expect(celebrate.current()).toBeNull();
  });

  it("keeps the mark through a count that crosses nothing", () => {
    celebrate.observe(at(3), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(4), ON);
    expect(celebrate.current()).toBeNull();
    celebrate.observe(at(5), ON);
    expect(celebrate.current()?.count).toBe(5);
  });

  it("uses the mark once: the next crossing needs its own", () => {
    celebrate.observe(at(4), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), ON);
    celebrate.finish(celebrate.current()!.id);
    celebrate.observe(at(10), ON);
    expect(celebrate.current()).toBeNull();
  });

  it("takes the mark back when the request failed", () => {
    celebrate.observe(at(4), ON);
    const undo = celebrate.markLocalCompletion();
    undo();
    celebrate.observe(at(5), ON);
    expect(celebrate.current()).toBeNull();
  });

  it("keeps a later request's mark when an earlier one failed", () => {
    celebrate.observe(at(4), ON);
    const undo = celebrate.markLocalCompletion();
    celebrate.markLocalCompletion();
    undo();
    celebrate.observe(at(5), ON);
    expect(celebrate.current()?.count).toBe(5);
  });

  it("lets a mark expire", () => {
    celebrate.observe(at(4), ON);
    celebrate.markLocalCompletion();
    vi.advanceTimersByTime(MARK_MS + 1);
    celebrate.observe(at(5), ON);
    expect(celebrate.current()).toBeNull();
  });

  it("still fires just before the mark expires", () => {
    celebrate.observe(at(4), ON);
    celebrate.markLocalCompletion();
    vi.advanceTimersByTime(MARK_MS - 1);
    celebrate.observe(at(5), ON);
    expect(celebrate.current()).not.toBeNull();
  });

  it("stays quiet when turned off, but keeps counting", () => {
    celebrate.observe(at(4), OFF);
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), OFF);
    expect(celebrate.current()).toBeNull();
    // Turned on again: 5 is known, so 5 -> 6 crosses nothing.
    celebrate.markLocalCompletion();
    celebrate.observe(at(6), ON);
    expect(celebrate.current()).toBeNull();
    celebrate.observe(at(10), ON);
    expect(celebrate.current()?.count).toBe(10);
  });

  it("stays quiet in a hidden window", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    celebrate.observe(at(4), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), ON);
    expect(celebrate.current()).toBeNull();
    vi.restoreAllMocks();
  });

  it("does not carry yesterday's count into a new day", () => {
    celebrate.observe(at(9), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(1, "2026-12-15"), ON);
    expect(celebrate.current()).toBeNull();
    // The new day goes on from its own count: 1 -> 5 is its first milestone.
    celebrate.observe(at(5, "2026-12-15"), ON);
    expect(celebrate.current()).toMatchObject({
      variant: variantFor("2026-12-15", 5, 5),
      count: 5,
    });
  });

  it("celebrates a bulk that is the first answer of a new day", () => {
    celebrate.observe(at(3), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(6, "2026-12-15"), ON);
    expect(celebrate.current()).toMatchObject({
      variant: variantFor("2026-12-15", 5, 5),
      count: 6,
      preview: false,
    });
  });

  it("stays quiet on a new day's count this window did not cause", () => {
    celebrate.observe(at(3), ON);
    celebrate.observe(at(6, "2026-12-15"), ON);
    expect(celebrate.current()).toBeNull();
  });

  it("ignores the same answer twice (StrictMode)", () => {
    celebrate.observe(at(4), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), ON);
    const first = celebrate.current();
    celebrate.finish(first!.id);
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), ON);
    expect(celebrate.current()).toBeNull();
  });

  it("drops a crossing while an earned one is playing", () => {
    celebrate.observe(at(4), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), ON);
    const first = celebrate.current();
    celebrate.markLocalCompletion();
    celebrate.observe(at(10), ON);
    expect(celebrate.current()).toBe(first);
    celebrate.finish(first!.id);
    expect(celebrate.current()).toBeNull();
  });

  it("previews a variant even when turned off, with the sound setting", () => {
    celebrate.preview("loot", { ...OFF, sound: true, volume: "low" });
    expect(celebrate.current()).toMatchObject({
      variant: "loot",
      count: 5,
      preview: true,
      sound: true,
      volume: "low",
    });
    celebrate.preview("stage", ON, 20);
    expect(celebrate.current()).toMatchObject({
      variant: "stage",
      count: 20,
      sound: false,
    });
  });

  it("replaces what is playing with a preview, under a new id", () => {
    celebrate.observe(at(4), ON);
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), ON);
    const earned = celebrate.current()!;
    celebrate.preview("cannons", ON);
    const shown = celebrate.current()!;
    expect(shown.id).not.toBe(earned.id);
    expect(shown).toMatchObject({ variant: "cannons", preview: true });
    // The replaced scene unmounts late and reports in: ignored.
    celebrate.finish(earned.id);
    expect(celebrate.current()).toBe(shown);
  });

  it("plays all four in order, each started by the last one's finish", () => {
    celebrate.previewAll(LOUD);
    const seen: string[] = [];
    const ids = new Set<number>();
    for (let i = 0; i < CELEBRATION_VARIANTS.length; i++) {
      const c = celebrate.current()!;
      expect(c).toMatchObject({ preview: true, sound: true, volume: "high" });
      seen.push(c.variant);
      ids.add(c.id);
      celebrate.finish(c.id);
    }
    expect(seen).toEqual([...CELEBRATION_VARIANTS]);
    expect(ids.size).toBe(4);
    expect(celebrate.current()).toBeNull();
  });

  it("starts each queued preview with the sound setting of that moment", () => {
    celebrate.previewAll(LOUD);
    const first = celebrate.current()!;
    expect(first).toMatchObject({ sound: true, volume: "high" });
    // Sound goes off in Settings while the first one plays: the count is
    // the same, only the settings are new.
    celebrate.observe(at(0), { ...LOUD, sound: false });
    // What is playing is not rewritten (the host cuts its sound).
    expect(celebrate.current()).toBe(first);
    celebrate.finish(first.id);
    expect(celebrate.current()).toMatchObject({
      variant: "stage",
      preview: true,
      sound: false,
    });
    // Back on, and quieter: the third one has both.
    celebrate.observe(at(0), { ...LOUD, volume: "low" });
    celebrate.finish(celebrate.current()!.id);
    expect(celebrate.current()).toMatchObject({
      variant: "loot",
      sound: true,
      volume: "low",
    });
  });

  it("hears a settings change even when the count is the same answer", () => {
    celebrate.observe(at(2), LOUD);
    celebrate.previewAll(LOUD);
    celebrate.observe(at(2), { ...LOUD, sound: false });
    celebrate.finish(celebrate.current()!.id);
    expect(celebrate.current()).toMatchObject({ sound: false });
  });

  it("lets an earned celebration replace a preview and end Play all", () => {
    celebrate.observe(at(4), LOUD);
    celebrate.previewAll(ON);
    const shown = celebrate.current()!;
    celebrate.markLocalCompletion();
    celebrate.observe(at(5), LOUD);
    const earned = celebrate.current()!;
    expect(earned.id).not.toBe(shown.id);
    expect(earned).toMatchObject({
      variant: variantFor(DAY, 5, 5),
      count: 5,
      preview: false,
      sound: true,
      volume: "high",
    });
    // The replaced preview unmounts late and reports in: ignored.
    celebrate.finish(shown.id);
    expect(celebrate.current()).toBe(earned);
    // The rest of Play all went with it.
    celebrate.finish(earned.id);
    expect(celebrate.current()).toBeNull();
  });

  it("keeps a preview playing through a count that earns nothing", () => {
    celebrate.observe(at(3), ON);
    celebrate.previewAll(ON);
    const shown = celebrate.current()!;
    // A crossing without a completion from this window.
    celebrate.observe(at(5), ON);
    expect(celebrate.current()).toBe(shown);
    // A completion from this window that crosses nothing.
    celebrate.markLocalCompletion();
    celebrate.observe(at(6), ON);
    expect(celebrate.current()).toBe(shown);
    // Turned off: an earned crossing does not interrupt either.
    celebrate.observe(at(10), OFF);
    expect(celebrate.current()).toBe(shown);
    celebrate.finish(shown.id);
    expect(celebrate.current()).toMatchObject({ variant: "stage" });
  });

  it("a single preview clears the rest of Play all", () => {
    celebrate.previewAll(ON);
    celebrate.preview("fireworks", ON);
    celebrate.finish(celebrate.current()!.id);
    expect(celebrate.current()).toBeNull();
  });

  it("stop ends the scene and the queue", () => {
    celebrate.previewAll(ON);
    const first = celebrate.current()!;
    celebrate.stop();
    expect(celebrate.current()).toBeNull();
    celebrate.finish(first.id);
    expect(celebrate.current()).toBeNull();
  });

  it("reset forgets the scene, the queue, the count and the mark", () => {
    celebrate.observe(at(4), ON);
    celebrate.markLocalCompletion();
    celebrate.previewAll(ON);
    celebrate.reset();
    expect(celebrate.current()).toBeNull();
    // 5 is a first answer again, and the mark is gone for 5 -> 10.
    celebrate.observe(at(5), ON);
    celebrate.observe(at(10), ON);
    expect(celebrate.current()).toBeNull();
  });

  it("tells React what is playing", () => {
    const { result } = renderHook(() => useCelebration());
    expect(result.current).toBeNull();
    act(() => celebrate.preview("stage", ON));
    expect(result.current).toMatchObject({ variant: "stage", preview: true });
    act(() => celebrate.finish(result.current!.id));
    expect(result.current).toBeNull();
  });
});

describe("requests that mark tasks done", () => {
  const DONE = {
    ...task({ id: "t1", title: "Send the notes" }),
    status: "done",
  };

  /** Did the last request leave a mark? Proved by a 4 -> 5 crossing. */
  const crossed = (): boolean => {
    celebrate.observe(at(5), ON);
    return celebrate.current() !== null;
  };

  beforeEach(() => {
    celebrate.reset();
    celebrate.observe(at(4), ON);
  });

  it("marks before the request leaves, so an early bootstrap counts", async () => {
    let duringRequest: boolean | null = null;
    fakeServer({
      "POST /api/tasks/:id/complete": () => {
        // The host's `change` event beat the answer.
        duringRequest = crossed();
        return DONE;
      },
    });
    await api.completeTask("t1");
    expect(duringRequest).toBe(true);
  });

  it("marks a status change to done, not other edits", async () => {
    fakeServer({ "PATCH /api/tasks/:id": () => DONE });
    await api.updateTask("t1", { title: "Send the notes today" });
    await api.updateTask("t1", { status: "waiting" });
    expect(crossed()).toBe(false);
    celebrate.reset();
    celebrate.observe(at(4), ON);
    await api.updateTask("t1", { status: "done" });
    expect(crossed()).toBe(true);
  });

  it("marks a bulk Done, not other bulk actions", async () => {
    fakeServer({ "POST /api/tasks/bulk": () => ({ ids: ["t1", "t2"] }) });
    await api.bulk({ ids: ["t1", "t2"], action: "status", status: "todo" });
    await api.bulk({ ids: ["t1", "t2"], action: "delete" });
    expect(crossed()).toBe(false);
    celebrate.reset();
    celebrate.observe(at(4), ON);
    await api.bulk({ ids: ["t1", "t2"], action: "status", status: "done" });
    expect(crossed()).toBe(true);
  });

  it("does not mark a reopen or a restore", async () => {
    fakeServer({
      "POST /api/tasks/:id/reopen": () => ({ ...DONE, status: "todo" }),
      "POST /api/backup/restore": () => ({}),
    });
    await api.reopenTask("t1");
    await api.restore({} as never);
    expect(crossed()).toBe(false);
  });

  it("takes the mark back when the host refuses", async () => {
    fakeServer({
      "POST /api/tasks/:id/complete": () => ({
        status: 404,
        body: { error: { code: "not_found", message: "No such task." } },
      }),
    });
    await expect(api.completeTask("gone")).rejects.toThrow("No such task.");
    expect(crossed()).toBe(false);
  });
});
