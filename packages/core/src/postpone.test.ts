import { postponeBase, postponeDate } from "./postpone";
import {
  catchUp,
  describeRecurrence,
  dueAfterCompletion,
  nextOccurrence,
  normalizeRecurrence,
  validateRecurrence,
} from "./recurrence";

// Monday.
const TODAY = "2026-12-14";

describe("postpone", () => {
  it("counts from the due date when it is in the future", () => {
    expect(postponeDate("2026-12-16", { days: 1 }, { today: TODAY })).toBe(
      "2026-12-17",
    );
    expect(postponeDate("2026-12-16", { weeks: 1 }, { today: TODAY })).toBe(
      "2026-12-23",
    );
  });

  it("counts from today when overdue or undated", () => {
    expect(postponeBase("2026-12-01", TODAY)).toBe(TODAY);
    expect(postponeDate("2026-12-01", { days: 1 }, { today: TODAY })).toBe(
      "2026-12-15",
    );
    expect(postponeDate(null, { days: 2 }, { today: TODAY })).toBe(
      "2026-12-16",
    );
  });

  it("is weekend-aware by default", () => {
    // Friday +1 day lands on Saturday -> Monday.
    expect(postponeDate("2026-12-18", { days: 1 }, { today: TODAY })).toBe(
      "2026-12-21",
    );
    expect(
      postponeDate(
        "2026-12-18",
        { days: 1 },
        { today: TODAY, weekendAware: false },
      ),
    ).toBe("2026-12-19");
    // Saturday due + 1 week is a Saturday -> Monday.
    expect(postponeDate("2026-12-19", { weeks: 1 }, { today: TODAY })).toBe(
      "2026-12-28",
    );
  });

  it("goes to next Monday", () => {
    expect(postponeDate(null, { nextMonday: true }, { today: TODAY })).toBe(
      "2026-12-21",
    );
    expect(
      postponeDate("2026-12-21", { nextMonday: true }, { today: TODAY }),
    ).toBe("2026-12-28");
  });

  it("keeps a chosen date as is, even on a weekend", () => {
    expect(
      postponeDate("2026-12-14", { to: "2026-12-19" }, { today: TODAY }),
    ).toBe("2026-12-19");
    expect(() =>
      postponeDate(null, { to: "2026-02-30" }, { today: TODAY }),
    ).toThrow();
  });
});

describe("recurrence", () => {
  it("validates rules", () => {
    expect(validateRecurrence({ kind: "daily" })).toBeNull();
    expect(validateRecurrence({ kind: "weekly", weekdays: [1, 4] })).toBeNull();
    expect(validateRecurrence({ kind: "weekly", weekdays: [] })).toMatch(
      /weekdays/,
    );
    expect(validateRecurrence({ kind: "weekly", weekdays: [0] })).toMatch(/1/);
    expect(validateRecurrence({ kind: "monthly", day: 32 })).toMatch(/day/);
    expect(
      validateRecurrence({ kind: "monthly", day: 8, months: 3 }),
    ).toBeNull();
    expect(validateRecurrence({ kind: "monthly", day: 8, months: 13 })).toMatch(
      /months/,
    );
    expect(
      validateRecurrence({ kind: "monthly", day: 8, months: 1.5 }),
    ).toMatch(/months/);
    expect(validateRecurrence({ kind: "every_n_days", n: 0 })).toMatch(/n/);
    expect(validateRecurrence({ kind: "yearly" })).toMatch(/kind/);
    expect(validateRecurrence(null)).toMatch(/object/);
  });

  it("computes the next date", () => {
    expect(nextOccurrence({ kind: "daily" }, "2026-12-31")).toBe("2027-01-01");
    expect(nextOccurrence({ kind: "every_n_days", n: 3 }, TODAY)).toBe(
      "2026-12-17",
    );
    // Monday -> Thursday, Thursday -> next Monday.
    expect(
      nextOccurrence({ kind: "weekly", weekdays: [1, 4] }, "2026-12-14"),
    ).toBe("2026-12-17");
    expect(
      nextOccurrence({ kind: "weekly", weekdays: [1, 4] }, "2026-12-17"),
    ).toBe("2026-12-21");
    expect(
      nextOccurrence({ kind: "weekly", weekdays: [1] }, "2026-12-14"),
    ).toBe("2026-12-21");
  });

  it("handles monthly days past the month's end", () => {
    expect(nextOccurrence({ kind: "monthly", day: 15 }, "2026-12-14")).toBe(
      "2026-12-15",
    );
    expect(nextOccurrence({ kind: "monthly", day: 15 }, "2026-12-15")).toBe(
      "2027-01-15",
    );
    expect(nextOccurrence({ kind: "monthly", day: 31 }, "2027-01-31")).toBe(
      "2027-02-28",
    );
    expect(nextOccurrence({ kind: "monthly", day: 31 }, "2027-02-28")).toBe(
      "2027-03-31",
    );
    expect(nextOccurrence({ kind: "monthly", day: 30 }, "2027-02-10")).toBe(
      "2027-02-28",
    );
  });

  it("steps every N months from the previous due date (quarterly)", () => {
    const quarterly = { kind: "monthly" as const, day: 8, months: 3 };
    expect(nextOccurrence(quarterly, "2027-03-08")).toBe("2027-06-08");
    expect(nextOccurrence(quarterly, "2027-12-08")).toBe("2028-03-08");
    expect(nextOccurrence(quarterly, "2027-03-02")).toBe("2027-03-08");
    expect(
      nextOccurrence({ kind: "monthly", day: 31, months: 3 }, "2027-08-31"),
    ).toBe("2027-11-30");
    // Missed quarters fold into the latest one on or before today.
    expect(catchUp(quarterly, "2026-03-08", TODAY)).toEqual({
      date: "2026-12-08",
      missed: ["2026-03-08", "2026-06-08", "2026-09-08"],
    });
    expect(dueAfterCompletion(quarterly, "2026-12-08", TODAY)).toBe(
      "2027-03-08",
    );
  });

  it("dates the next occurrence after completion, never before today", () => {
    const weekly = { kind: "weekly" as const, weekdays: [1] };
    expect(dueAfterCompletion(weekly, "2026-12-14", TODAY)).toBe("2026-12-21");
    expect(dueAfterCompletion(weekly, "2026-11-23", TODAY)).toBe("2026-12-14");
    expect(dueAfterCompletion({ kind: "daily" }, null, TODAY)).toBe(
      "2026-12-15",
    );
  });

  it("catches up on missed occurrences: only the latest stays", () => {
    const weekly = { kind: "weekly" as const, weekdays: [1] };
    // Away for three Mondays: the 23 Nov one moves to today (Monday 14 Dec).
    expect(catchUp(weekly, "2026-11-23", TODAY)).toEqual({
      date: "2026-12-14",
      missed: ["2026-11-23", "2026-11-30", "2026-12-07"],
    });
    // One missed date is just overdue: nothing to fold yet.
    expect(catchUp(weekly, "2026-12-07", "2026-12-13")).toBeNull();
    expect(catchUp(weekly, "2026-12-14", TODAY)).toBeNull();
    expect(catchUp(weekly, "2026-12-21", TODAY)).toBeNull();
    // Off-rule dates (a postponed Wednesday) step to the rule's dates.
    expect(catchUp(weekly, "2026-12-02", TODAY)).toEqual({
      date: "2026-12-14",
      missed: ["2026-12-02", "2026-12-07"],
    });
    expect(catchUp({ kind: "monthly", day: 31 }, "2026-10-31", TODAY)).toEqual({
      date: "2026-11-30",
      missed: ["2026-10-31"],
    });
  });

  it("describes and normalizes rules", () => {
    expect(describeRecurrence({ kind: "weekly", weekdays: [4, 1, 1] })).toBe(
      "Weekly on Mon, Thu",
    );
    expect(describeRecurrence({ kind: "monthly", day: 5 })).toBe(
      "Monthly on day 5",
    );
    expect(describeRecurrence({ kind: "monthly", day: 8, months: 3 })).toBe(
      "Every 3 months on day 8",
    );
    expect(describeRecurrence({ kind: "every_n_days", n: 3 })).toBe(
      "Every 3 days",
    );
    expect(normalizeRecurrence({ kind: "monthly", day: 8, months: 1 })).toEqual(
      { kind: "monthly", day: 8 },
    );
    expect(normalizeRecurrence({ months: 3, day: 8, kind: "monthly" })).toEqual(
      { kind: "monthly", day: 8, months: 3 },
    );
    expect(
      normalizeRecurrence({ kind: "weekly", weekdays: [5, 1, 5] }),
    ).toEqual({ kind: "weekly", weekdays: [1, 5] });
  });
});
