import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeNewest } from "../components/history/HistoryList";
import { safeHref } from "../components/tasks/bits";
import {
  checkDate,
  checkDateTime,
  checkWhole,
} from "../components/ui/DraftField";
import { reorderIds } from "./dnd";
import { connectLive, liveStatus, reconnectDelay } from "./live";

describe("reorderIds", () => {
  it("moves before, after and to the end", () => {
    expect(reorderIds(["a", "b", "c"], "a", "b", true)).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(reorderIds(["a", "b", "c"], "c", "a", false)).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(reorderIds(["a", "b", "c"], "a", null, true)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(reorderIds(["a", "b", "c"], "b", "b", true)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});

describe("mergeNewest", () => {
  const ev = (seq: number) => ({ seq, id: `h${seq}` }) as never;
  it("adds only newer events on top and keeps the rest", () => {
    const shown = [ev(10), ev(9), ev(4), ev(3)];
    expect(
      mergeNewest(shown, [ev(11), ev(10), ev(9)]).map(
        (e: { seq: number }) => e.seq,
      ),
    ).toEqual([11, 10, 9, 4, 3]);
    expect(mergeNewest(shown, [ev(10)])).toEqual(shown);
  });
});

describe("safeHref", () => {
  it("only lets harmless schemes through", () => {
    expect(safeHref("https://x.slack.com/archives/C1")).toBe(
      "https://x.slack.com/archives/C1",
    );
    expect(safeHref("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(safeHref("slack://channel?id=C1")).toBe("slack://channel?id=C1");
    expect(safeHref("javascript:alert(1)")).toBe("");
    expect(safeHref("data:text/html,x")).toBe("");
    expect(safeHref("file:///etc/passwd")).toBe("");
  });
});

describe("draft validation", () => {
  it("accepts empty and real dates from 2000 to 2100 only", () => {
    expect(checkDate("")).toBeNull();
    expect(checkDate("2027-12-15")).toBeNull();
    expect(checkDate("0002-12-15")).toMatch(/2000 to 2100/);
    expect(checkDate("2101-01-01")).toMatch(/2000 to 2100/);
    expect(checkDate("2026-02-30")).toBe("Not a date.");
    expect(checkDateTime("2026-12-15T09:30")).toBeNull();
    expect(checkDateTime("1999-12-15T09:30")).toMatch(/2000 to 2100/);
    expect(checkWhole(1, 31)("32")).toMatch(/1 to 31/);
    expect(checkWhole(1, 31)("2.5")).toMatch(/1 to 31/);
    expect(checkWhole(1, 31)("7")).toBeNull();
  });
});

describe("live connection", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("backs off from 1 s to 30 s", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(reconnectDelay)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
  });

  it("opens a new EventSource after the browser gives up on one", () => {
    vi.useRealTimers(); // the setup fakes only Date; fake every timer here
    vi.useFakeTimers();
    const made: FakeSource[] = [];
    class FakeSource {
      static CLOSED = 2;
      readyState = 0;
      onerror: (() => void) | null = null;
      listeners = new Map<string, (m: MessageEvent) => void>();
      constructor(public url: string) {
        made.push(this);
      }
      addEventListener(type: string, fn: (m: MessageEvent) => void) {
        this.listeners.set(type, fn);
      }
      close() {
        this.readyState = 2;
      }
    }
    vi.stubGlobal("EventSource", FakeSource);
    const stop = connectLive();
    try {
      expect(made).toHaveLength(1);
      made[0]!.listeners.get("hello")!({
        data: JSON.stringify({ type: "hello", version: "1", at: "" }),
      } as MessageEvent);
      expect(liveStatus()).toBe("live");
      // A 500 from the dev proxy while the host restarts: closed for good.
      made[0]!.readyState = 2;
      made[0]!.onerror!();
      expect(liveStatus()).toBe("offline");
      vi.advanceTimersByTime(999);
      expect(made).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(made).toHaveLength(2);
      // A transient error (still CONNECTING) is left to the browser.
      made[1]!.readyState = 0;
      made[1]!.onerror!();
      vi.advanceTimersByTime(60_000);
      expect(made).toHaveLength(2);
    } finally {
      stop();
    }
  });
});
