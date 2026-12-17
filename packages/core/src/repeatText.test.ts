import {
  findRepeat,
  findTrailingRepeat,
  firstRepeatDate,
  parseRepeat,
  repeatRule,
} from "./repeatText";

describe("repeat rules in text", () => {
  it("finds the earliest phrase and the longest one starting there", () => {
    const text = "Review co dzień roboczy";
    expect(findRepeat(text)).toEqual({
      start: 7,
      end: text.length,
      spec: { kind: "weekdays", days: [1, 2, 3, 4, 5] },
    });
    expect(findRepeat("every day and every monday")?.spec).toEqual({
      kind: "days",
      n: 1,
    });
  });

  it("does not read the bare adjectives as phrases", () => {
    expect(findRepeat("Water plants daily")).toBeNull();
    expect(findTrailingRepeat("Water plants daily")?.spec).toEqual({
      kind: "days",
      n: 1,
    });
    expect(findTrailingRepeat("Daily standup")).toBeNull();
  });

  it("fills what a rule leaves out from the due date", () => {
    // 2026-12-16 is a Wednesday.
    expect(repeatRule({ kind: "weeks", n: 1 }, "2026-12-16")).toEqual({
      kind: "weekly",
      weekdays: [3],
    });
    expect(repeatRule({ kind: "weeks", n: 3 }, "2026-12-16")).toEqual({
      kind: "every_n_days",
      n: 21,
    });
    expect(repeatRule({ kind: "months", n: 1 }, "2026-12-16")).toEqual({
      kind: "monthly",
      day: 16,
    });
    expect(repeatRule({ kind: "months", n: 6, day: 2 }, "2026-12-16")).toEqual({
      kind: "monthly",
      day: 2,
      months: 6,
    });
  });

  it("starts on the first matching day from a date, that date included", () => {
    expect(firstRepeatDate({ kind: "weekdays", days: [3] }, "2026-12-16")).toBe(
      "2026-12-16",
    );
    expect(firstRepeatDate({ kind: "weekdays", days: [1] }, "2026-12-16")).toBe(
      "2026-12-21",
    );
    // A day the month lacks falls on its last day, as the rule does.
    expect(
      firstRepeatDate({ kind: "months", n: 1, day: 31 }, "2027-02-10"),
    ).toBe("2027-02-28");
    expect(
      firstRepeatDate({ kind: "months", n: 3, day: 1 }, "2026-12-16"),
    ).toBe("2027-01-01");
    expect(firstRepeatDate({ kind: "days", n: 3 }, "2026-12-16")).toBe(
      "2026-12-16",
    );
  });

  it("reads the nth weekday, the last day and after-done phrases", () => {
    expect(findRepeat("Pay every last friday")).toEqual({
      start: 4,
      end: 21,
      spec: { kind: "monthWeekday", n: 1, nth: -1, weekday: 5 },
    });
    expect(findRepeat("Invoice end of every quarter")?.spec).toEqual({
      kind: "lastDay",
      n: 3,
    });
    const after = "Cut hair every 4 weeks after done, at noon";
    expect(findRepeat(after)).toEqual({
      start: 9,
      end: 33,
      spec: { kind: "afterDone", n: 4, unit: "week" },
    });
  });

  it("takes after-done only after a days, weeks or months rule", () => {
    expect(findRepeat("every monday after done")?.spec).toEqual({
      kind: "weekdays",
      days: [1],
    });
    expect(findRepeat("every month on the 5th after done")?.spec).toEqual({
      kind: "months",
      n: 1,
      day: 5,
    });
    expect(findRepeat("every last friday after done")?.spec.kind).toBe(
      "monthWeekday",
    );
  });

  it("maps the new specs to stored rules", () => {
    expect(
      repeatRule(
        { kind: "monthWeekday", n: 3, nth: 2, weekday: 2 },
        "2026-12-16",
      ),
    ).toEqual({ kind: "monthly_weekday", weekday: 2, nth: 2, months: 3 });
    expect(repeatRule({ kind: "lastDay", n: 1 }, "2026-12-16")).toEqual({
      kind: "monthly_last_day",
    });
    expect(
      repeatRule({ kind: "afterDone", n: 2, unit: "week" }, "2026-12-16"),
    ).toEqual({ kind: "after_done", n: 2, unit: "week" });
  });

  it("starts the new rules on their first day from a date", () => {
    // 2026-12-25 is the last Friday of December.
    expect(
      firstRepeatDate(
        { kind: "monthWeekday", n: 3, nth: -1, weekday: 5 },
        "2026-12-16",
      ),
    ).toBe("2026-12-25");
    expect(
      firstRepeatDate(
        { kind: "monthWeekday", n: 1, nth: -1, weekday: 5 },
        "2026-12-25",
      ),
    ).toBe("2026-12-25");
    expect(firstRepeatDate({ kind: "lastDay", n: 1 }, "2027-02-10")).toBe(
      "2027-02-28",
    );
    expect(
      firstRepeatDate({ kind: "afterDone", n: 1, unit: "month" }, "2026-12-16"),
    ).toBe("2026-12-16");
  });

  it("parses a rule written out on its own, and nothing else", () => {
    expect(parseRepeat("every last friday")).toEqual({
      kind: "monthWeekday",
      n: 1,
      nth: -1,
      weekday: 5,
    });
    expect(parseRepeat(" Co 2 tygodnie od wykonania. ")).toEqual({
      kind: "afterDone",
      n: 2,
      unit: "week",
    });
    expect(parseRepeat("weekly")).toEqual({ kind: "weeks", n: 1 });
    expect(parseRepeat("every monday")).toEqual({
      kind: "weekdays",
      days: [1],
    });
    expect(parseRepeat("Gym every monday")).toBeNull();
    expect(parseRepeat("tomorrow")).toBeNull();
    expect(parseRepeat("")).toBeNull();
  });
});
