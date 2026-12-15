import { describe, expect, it } from "vitest";
import { insertIndex } from "./dnd";
import { dueLabel, dueTone, shortDate } from "./format";
import { hostBridge, parseUpdateView, setOpenAtLogin } from "./hostBridge";
import { mentionAt, suggestPeople } from "./mention";
import { monthGrid } from "../components/project/ProjectCalendar";
import { JESS, MAYA, person } from "../test/fixtures";

describe("format", () => {
  const today = "2026-12-14"; // a Monday
  it("labels due dates relative to today", () => {
    expect(dueLabel(today, today)).toBe("Today");
    expect(dueLabel("2026-12-15", today)).toBe("Tomorrow");
    expect(dueLabel("2026-12-13", today)).toBe("Yesterday");
    expect(dueLabel("2026-12-18", today)).toBe("Fri");
    expect(dueLabel("2026-12-11", today)).toBe("3 days ago");
    expect(dueLabel("2026-12-30", today)).toBe("30 Dec");
    expect(dueLabel("2027-01-30", today)).toBe("30 Jan 2027");
    expect(shortDate("2027-01-30")).toBe("30 Jan 2027");
  });
  it("tones overdue, today and soon", () => {
    expect(dueTone("2026-12-01", today)).toBe("overdue");
    expect(dueTone(today, today)).toBe("today");
    expect(dueTone("2026-12-16", today)).toBe("soon");
    expect(dueTone("2027-02-01", today)).toBe("later");
  });
});

describe("mentions", () => {
  it("finds the mention being typed", () => {
    expect(mentionAt("Ask @ma", 7)).toEqual({ start: 4, query: "ma" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionAt("mail me@ex", 10)).toBeNull();
    expect(mentionAt("Ask @maya about", 15)).toBeNull();
  });
  it("suggests people, accent-insensitive, and offers to create", () => {
    const lukasz = person({
      id: "p-l",
      name: "Łukasz Nowak",
      handle: "lukasz",
    });
    const people = [JESS, MAYA, lukasz];
    expect(suggestPeople("ma", people).map((s) => s.label)).toEqual([
      "Maya @maya",
      "Create Ma (@ma)",
    ]);
    expect(suggestPeople("łuk", people)[0]!.person?.id).toBe("p-l");
    expect(suggestPeople("jess", people).some((s) => s.person === null)).toBe(
      false,
    );
    expect(
      suggestPeople("ma", people, new Set(["p-maya"])).map((s) => s.handle),
    ).toEqual(["ma"]);
  });
});

describe("drag and drop index", () => {
  it("counts the position without the moving task", () => {
    expect(insertIndex(["a", "b", "c"], "a", "c")).toBe(1);
    expect(insertIndex(["a", "b", "c"], "c", "a")).toBe(0);
    expect(insertIndex(["a", "b", "c"], "x", null)).toBe(3);
    expect(insertIndex(["a", "b", "c"], "a", null)).toBe(2);
  });
});

describe("calendar grid", () => {
  it("covers the month in Monday-first weeks", () => {
    const weeks = monthGrid("2026-12-01");
    expect(weeks[0]![0]).toBe("2026-11-30");
    expect(weeks.at(-1)!.at(-1)).toBe("2027-01-03");
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    // February 2027 starts on a Monday and ends on a Sunday: exactly 4 weeks.
    expect(monthGrid("2027-02-01")).toHaveLength(4);
  });
});

describe("host bridge", () => {
  it("is null in a browser tab", async () => {
    expect(hostBridge()).toBeNull();
    expect(await setOpenAtLogin(true)).toBeNull();
  });
  it("uses the desktop bridge when present", async () => {
    window.taskbook = {
      isDesktop: true,
      version: "1.0.0",
      setOpenAtLogin: async (b) => b,
    };
    try {
      expect(hostBridge()?.version).toBe("1.0.0");
      expect(await setOpenAtLogin(false)).toBe(false);
    } finally {
      delete window.taskbook;
    }
  });
  it("reads the desktop's update state, nothing when unsure", () => {
    expect(parseUpdateView(undefined)).toEqual({ kind: "none" });
    expect(parseUpdateView({ kind: "available" })).toEqual({ kind: "none" });
    expect(parseUpdateView({ kind: "later", version: "1.0.0" })).toEqual({
      kind: "none",
    });
    expect(
      parseUpdateView({ kind: "available", version: "1.0.0", install: true }),
    ).toEqual({ kind: "available", version: "1.0.0", install: true });
    expect(
      parseUpdateView({ kind: "downloading", version: "1.0.0", progress: 1.7 }),
    ).toEqual({ kind: "downloading", version: "1.0.0", progress: 1 });
    expect(
      parseUpdateView({ kind: "downloading", version: "1.0.0", progress: "x" }),
    ).toEqual({ kind: "downloading", version: "1.0.0", progress: null });
    expect(parseUpdateView({ kind: "ready", version: "1.0.0" })).toEqual({
      kind: "ready",
      version: "1.0.0",
    });
    expect(parseUpdateView({ kind: "failed", version: "1.0.0" })).toEqual({
      kind: "failed",
      version: "1.0.0",
      message: "The update could not be downloaded.",
    });
  });
});
