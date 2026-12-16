import {
  LEAVE_MS,
  REOPENED_MS,
  lingering,
  mergeLingering,
  secondsLeft,
  type Lingering,
} from "./lingering";
import { task } from "../test/fixtures";

const A = task({ id: "a", title: "A" });
const B = task({ id: "b", title: "B" });
const C = task({ id: "c", title: "C" });
const DONE_B = { ...B, status: "done" as const };
const DAY = "2026-12-14";
const LINGER_MS = 7_000;
const COUNTDOWN = { mode: "countdown", seconds: 7 } as const;
const KEEP = { mode: "untilTomorrow", seconds: 7 } as const;

describe("lingering", () => {
  beforeEach(() => {
    // setup.ts fakes only Date; fake the timers too.
    vi.useRealTimers();
    vi.useFakeTimers({ now: new Date("2026-12-14T10:00:00Z") });
  });

  it("counts a done task down for the set seconds, then collapses it over 2 s", () => {
    const start = Date.now();
    lingering.add(DONE_B, COUNTDOWN, DAY);
    expect(lingering.get("b")).toEqual({
      task: DONE_B,
      phase: "counting",
      endsAt: start + LINGER_MS,
      durationMs: LINGER_MS,
      leaveMs: LEAVE_MS,
      day: DAY,
    });
    vi.advanceTimersByTime(LINGER_MS - 1);
    expect(lingering.get("b")?.phase).toBe("counting");
    vi.advanceTimersByTime(1);
    expect(lingering.get("b")).toMatchObject({
      phase: "leaving",
      endsAt: null,
    });
    vi.advanceTimersByTime(LEAVE_MS - 1);
    expect(lingering.get("b")?.phase).toBe("leaving");
    vi.advanceTimersByTime(1);
    expect(lingering.get("b")).toBeUndefined();
  });

  it("collapses over the set hide time, or drops the row at once", () => {
    lingering.add(
      DONE_B,
      { ...COUNTDOWN, seconds: 0.5, hideSeconds: 0.5 },
      DAY,
    );
    vi.advanceTimersByTime(500);
    expect(lingering.get("b")).toMatchObject({
      phase: "leaving",
      leaveMs: 500,
    });
    vi.advanceTimersByTime(500);
    expect(lingering.get("b")).toBeUndefined();

    lingering.add(DONE_B, { ...COUNTDOWN, seconds: 1, hideSeconds: 0 }, DAY);
    vi.advanceTimersByTime(999);
    expect(lingering.get("b")?.phase).toBe("counting");
    vi.advanceTimersByTime(1);
    expect(lingering.get("b")).toBeUndefined();
  });

  it("keeps a done task until the day changes when told to", () => {
    lingering.add(DONE_B, KEEP, DAY);
    vi.advanceTimersByTime(LINGER_MS * 100);
    expect(lingering.get("b")?.phase).toBe("kept");
    lingering.newDay(DAY);
    expect(lingering.get("b")?.phase).toBe("kept");
    lingering.newDay("2026-12-15");
    expect(lingering.get("b")).toBeUndefined();
  });

  it("stops the clock on reopen and keeps the row a while as open", () => {
    lingering.add(DONE_B, COUNTDOWN, DAY);
    vi.advanceTimersByTime(LINGER_MS - 1000);
    lingering.reopen("b");
    expect(lingering.get("b")).toMatchObject({
      phase: "reopened",
      endsAt: null,
    });
    lingering.reopen("b", B);
    expect(lingering.get("b")?.task).toBe(B);
    vi.advanceTimersByTime(REOPENED_MS - 1);
    expect(lingering.get("b")?.phase).toBe("reopened");
    vi.advanceTimersByTime(1);
    expect(lingering.get("b")).toBeUndefined();
  });

  it("starts over when a reopened task is done again", () => {
    lingering.add(DONE_B, COUNTDOWN, DAY);
    lingering.reopen("b", B);
    vi.advanceTimersByTime(1000);
    lingering.add(DONE_B, COUNTDOWN, DAY);
    vi.advanceTimersByTime(REOPENED_MS);
    expect(lingering.get("b")?.phase).toBe("counting");
  });

  it("leaves rows it does not know alone on reopen", () => {
    lingering.reopen("b", B);
    expect(lingering.get("b")).toBeUndefined();
  });

  it("forgets a task at once (deleted)", () => {
    lingering.add(DONE_B, COUNTDOWN, DAY);
    lingering.forget("b");
    expect(lingering.get("b")).toBeUndefined();
  });
});

describe("secondsLeft", () => {
  it("rounds up, and never shows 0 while counting", () => {
    expect(secondsLeft(10_000, 0)).toBe(10);
    expect(secondsLeft(10_000, 1)).toBe(10);
    expect(secondsLeft(10_000, 1000)).toBe(9);
    expect(secondsLeft(10_000, 9_999)).toBe(1);
    expect(secondsLeft(10_000, 12_000)).toBe(1);
  });
});

describe("mergeLingering", () => {
  const entry = (t = DONE_B): Lingering => ({
    task: t,
    phase: "counting",
    endsAt: 0,
    durationMs: 5000,
    leaveMs: LEAVE_MS,
    day: DAY,
  });

  it("puts a lingering task back where the list last showed it", () => {
    const live = new Map([["b", entry()]]);
    expect(
      mergeLingering([A, C], [A, B, C], live).map((t) => [t.id, t.status]),
    ).toEqual([
      ["a", "todo"],
      ["b", "done"],
      ["c", "todo"],
    ]);
  });

  it("adds nothing the list did not show, nor what its data still has", () => {
    const live = new Map([["b", entry()]]);
    expect(mergeLingering([A], [A], live)).toEqual([A]);
    expect(mergeLingering([A, DONE_B], [A, B], live)).toEqual([A, DONE_B]);
    expect(mergeLingering([A], [A, B], new Map())).toEqual([A]);
  });
});
