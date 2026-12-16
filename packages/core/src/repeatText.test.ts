import {
  findRepeat,
  findTrailingRepeat,
  firstRepeatDate,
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
});
