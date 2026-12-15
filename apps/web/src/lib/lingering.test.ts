import { LEAVE_MS, LINGER_MS, lingering, mergeLingering } from "./lingering";
import { task } from "../test/fixtures";

const A = task({ id: "a", title: "A" });
const B = task({ id: "b", title: "B" });
const C = task({ id: "c", title: "C" });
const DONE_B = { ...B, status: "done" as const };

describe("lingering", () => {
  beforeEach(() => {
    // setup.ts fakes only Date; fake the timers too.
    vi.useRealTimers();
    vi.useFakeTimers();
  });

  it("keeps a completed task for 30 s, then fades it out", () => {
    lingering.add(DONE_B);
    vi.advanceTimersByTime(LINGER_MS - 1);
    expect(lingering.get("b")).toEqual({ task: DONE_B, leaving: false });
    vi.advanceTimersByTime(1);
    expect(lingering.get("b")?.leaving).toBe(true);
    vi.advanceTimersByTime(LEAVE_MS);
    expect(lingering.get("b")).toBeUndefined();
  });

  it("holds while hovered and counts 30 s again from leaving the row", () => {
    lingering.hover("b", true);
    lingering.add(DONE_B);
    vi.advanceTimersByTime(LINGER_MS * 3);
    expect(lingering.get("b")?.leaving).toBe(false);
    lingering.hover("b", false);
    vi.advanceTimersByTime(LINGER_MS - 1);
    expect(lingering.get("b")?.leaving).toBe(false);
    lingering.hover("b", true);
    vi.advanceTimersByTime(LINGER_MS);
    expect(lingering.get("b")?.leaving).toBe(false);
    lingering.hover("b", false);
    vi.advanceTimersByTime(LINGER_MS + LEAVE_MS);
    expect(lingering.get("b")).toBeUndefined();
  });

  it("brings a fading row back when the pointer returns", () => {
    lingering.add(DONE_B);
    vi.advanceTimersByTime(LINGER_MS);
    lingering.hover("b", true);
    vi.advanceTimersByTime(LEAVE_MS * 2);
    expect(lingering.get("b")?.leaving).toBe(false);
  });

  it("forgets a task at once (reopened, deleted)", () => {
    lingering.add(DONE_B);
    lingering.forget("b");
    expect(lingering.get("b")).toBeUndefined();
  });
});

describe("mergeLingering", () => {
  it("puts a lingering task back where the list last showed it", () => {
    const live = new Map([["b", { task: DONE_B, leaving: false }]]);
    expect(
      mergeLingering([A, C], [A, B, C], live).map((t) => [t.id, t.status]),
    ).toEqual([
      ["a", "todo"],
      ["b", "done"],
      ["c", "todo"],
    ]);
  });

  it("adds nothing the list did not show, nor what its data still has", () => {
    const live = new Map([["b", { task: DONE_B, leaving: false }]]);
    expect(mergeLingering([A], [A], live)).toEqual([A]);
    expect(mergeLingering([A, DONE_B], [A, B], live)).toEqual([A, DONE_B]);
    expect(mergeLingering([A], [A, B], new Map())).toEqual([A]);
  });
});
