import {
  catchUp,
  describeRecurrence,
  dueAfterCompletion,
  nextOccurrence,
  normalizeRecurrence,
  validateRecurrence,
} from "./recurrence";
import type { IsoDate, Recurrence } from "./types";

/** The first `count` dates a rule falls on after `from`. */
function series(rule: Recurrence, from: IsoDate, count: number): IsoDate[] {
  const out: IsoDate[] = [];
  let date = from;
  for (let i = 0; i < count; i++) {
    date = nextOccurrence(rule, date);
    out.push(date);
  }
  return out;
}

describe("recurrence: monthly on the nth weekday", () => {
  it("steps through the 2nd Tuesday of each month", () => {
    const rule: Recurrence = { kind: "monthly_weekday", weekday: 2, nth: 2 };
    expect(series(rule, "2026-12-08", 4)).toEqual([
      "2027-01-12",
      "2027-02-09",
      "2027-03-09",
      "2027-04-13",
    ]);
  });

  it("takes this month's date while it is still ahead", () => {
    const rule: Recurrence = { kind: "monthly_weekday", weekday: 5, nth: -1 };
    expect(nextOccurrence(rule, "2026-12-01")).toBe("2026-12-25");
    expect(nextOccurrence(rule, "2026-12-24")).toBe("2026-12-25");
    expect(nextOccurrence(rule, "2026-12-25")).toBe("2027-01-29");
    expect(nextOccurrence(rule, "2026-12-31")).toBe("2027-01-29");
  });

  it("finds the last weekday, also when it is the month's last day", () => {
    // 2027-02-28 is a Sunday; 2027-03-31 a Wednesday.
    const sunday: Recurrence = { kind: "monthly_weekday", weekday: 7, nth: -1 };
    expect(nextOccurrence(sunday, "2027-02-01")).toBe("2027-02-28");
    const wednesday: Recurrence = {
      kind: "monthly_weekday",
      weekday: 3,
      nth: -1,
    };
    expect(nextOccurrence(wednesday, "2027-03-01")).toBe("2027-03-31");
    // Last Friday of February in a leap year: 2028-02-25.
    const friday: Recurrence = { kind: "monthly_weekday", weekday: 5, nth: -1 };
    expect(nextOccurrence(friday, "2028-02-01")).toBe("2028-02-25");
  });

  it("finds the 1st when the month starts on that weekday", () => {
    // 2027-01-01 is a Friday.
    const rule: Recurrence = { kind: "monthly_weekday", weekday: 5, nth: 1 };
    expect(nextOccurrence(rule, "2026-12-31")).toBe("2027-01-01");
    const fourth: Recurrence = { kind: "monthly_weekday", weekday: 5, nth: 4 };
    expect(nextOccurrence(fourth, "2026-12-31")).toBe("2027-01-22");
  });

  it("steps every M months from the previous due date", () => {
    const rule: Recurrence = {
      kind: "monthly_weekday",
      weekday: 5,
      nth: -1,
      months: 3,
    };
    expect(series(rule, "2026-12-25", 3)).toEqual([
      "2027-03-26",
      "2027-06-25",
      "2027-09-24",
    ]);
  });
});

describe("recurrence: monthly on the last day", () => {
  it("falls on each month's own last day", () => {
    const rule: Recurrence = { kind: "monthly_last_day" };
    expect(series(rule, "2026-12-31", 4)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
    expect(series(rule, "2028-01-31", 1)).toEqual(["2028-02-29"]);
    expect(nextOccurrence(rule, "2026-12-14")).toBe("2026-12-31");
  });

  it("every 3 months", () => {
    const rule: Recurrence = { kind: "monthly_last_day", months: 3 };
    expect(series(rule, "2026-12-31", 2)).toEqual(["2027-03-31", "2027-06-30"]);
  });
});

describe("recurrence: after done", () => {
  it("counts from the completion day, not the due date", () => {
    const rule: Recurrence = { kind: "after_done", n: 2, unit: "week" };
    // Due 1 Dec, done on 14 Dec: next on 28 Dec.
    expect(dueAfterCompletion(rule, "2026-12-01", "2026-12-14")).toBe(
      "2026-12-28",
    );
    // Done early, on 3 Dec for a 10 Dec due date: still from the 3rd.
    expect(dueAfterCompletion(rule, "2026-12-10", "2026-12-03")).toBe(
      "2026-12-17",
    );
  });

  it("steps days, weeks and months", () => {
    expect(
      dueAfterCompletion(
        { kind: "after_done", n: 3, unit: "day" },
        "2026-12-01",
        "2026-12-14",
      ),
    ).toBe("2026-12-17");
    expect(
      dueAfterCompletion(
        { kind: "after_done", n: 1, unit: "month" },
        "2026-12-01",
        "2027-01-31",
      ),
    ).toBe("2027-02-28");
  });

  it("never catches up: a missed one waits to be done", () => {
    const rule: Recurrence = { kind: "after_done", n: 1, unit: "day" };
    expect(catchUp(rule, "2026-11-01", "2026-12-14")).toBeNull();
  });
});

describe("recurrence: catching up the calendar rules", () => {
  it("moves a last-Friday occurrence to the latest one passed", () => {
    const rule: Recurrence = { kind: "monthly_weekday", weekday: 5, nth: -1 };
    expect(catchUp(rule, "2026-09-25", "2026-12-14")).toEqual({
      date: "2026-11-27",
      missed: ["2026-09-25", "2026-10-30"],
    });
    // Simply overdue while the next date is still ahead.
    expect(catchUp(rule, "2026-11-27", "2026-12-14")).toBeNull();
  });

  it("moves a last-day occurrence too", () => {
    expect(
      catchUp({ kind: "monthly_last_day" }, "2026-10-31", "2026-12-14"),
    ).toEqual({ date: "2026-11-30", missed: ["2026-10-31"] });
  });

  it("rolls the next one forward to today at the earliest", () => {
    const rule: Recurrence = { kind: "monthly_weekday", weekday: 2, nth: 2 };
    expect(dueAfterCompletion(rule, "2026-10-13", "2026-12-14")).toBe(
      "2027-01-12",
    );
  });
});

describe("recurrence: words, checks and canonical form", () => {
  it.each<[Recurrence, string]>([
    [{ kind: "monthly_weekday", weekday: 2, nth: 2 }, "Every 2nd Tue"],
    [{ kind: "monthly_weekday", weekday: 1, nth: 1 }, "Every 1st Mon"],
    [{ kind: "monthly_weekday", weekday: 3, nth: 3 }, "Every 3rd Wed"],
    [{ kind: "monthly_weekday", weekday: 4, nth: 4 }, "Every 4th Thu"],
    [{ kind: "monthly_weekday", weekday: 5, nth: -1 }, "Every last Fri"],
    [
      { kind: "monthly_weekday", weekday: 5, nth: -1, months: 3 },
      "Every 3 months on the last Fri",
    ],
    [{ kind: "monthly_last_day" }, "Last day of month"],
    [{ kind: "monthly_last_day", months: 2 }, "Every 2 months on the last day"],
    [{ kind: "after_done", n: 2, unit: "week" }, "Every 2 weeks after done"],
    [{ kind: "after_done", n: 1, unit: "day" }, "Every day after done"],
    [{ kind: "after_done", n: 1, unit: "month" }, "Every month after done"],
    [{ kind: "monthly", day: 15 }, "Monthly on day 15"],
  ])("%j reads %s", (rule, words) => {
    expect(describeRecurrence(rule)).toBe(words);
  });

  it("accepts the new rules and says what is wrong", () => {
    expect(
      validateRecurrence({ kind: "monthly_weekday", weekday: 2, nth: -1 }),
    ).toBeNull();
    expect(
      validateRecurrence({ kind: "monthly_weekday", weekday: 8, nth: 1 }),
    ).toMatch(/weekday/);
    expect(
      validateRecurrence({ kind: "monthly_weekday", weekday: 2, nth: 5 }),
    ).toMatch(/nth/);
    expect(
      validateRecurrence({
        kind: "monthly_weekday",
        weekday: 2,
        nth: 1,
        months: 13,
      }),
    ).toMatch(/1 to 12 months/);
    expect(validateRecurrence({ kind: "monthly_last_day" })).toBeNull();
    expect(
      validateRecurrence({ kind: "monthly_last_day", months: 0 }),
    ).not.toBeNull();
    expect(
      validateRecurrence({ kind: "after_done", n: 2, unit: "week" }),
    ).toBeNull();
    expect(
      validateRecurrence({ kind: "after_done", n: 53, unit: "week" }),
    ).toMatch(/1 to 52 weeks/);
    expect(
      validateRecurrence({ kind: "after_done", n: 2, unit: "year" }),
    ).toMatch(/unit/);
    expect(validateRecurrence({ kind: "yearly" })).toMatch(/after_done/);
  });

  it("keeps months only when over 1 and drops unknown fields", () => {
    expect(
      normalizeRecurrence({
        kind: "monthly_weekday",
        weekday: 5,
        nth: -1,
        months: 1,
      }),
    ).toEqual({ kind: "monthly_weekday", weekday: 5, nth: -1 });
    expect(
      normalizeRecurrence({ kind: "monthly_last_day", months: 4 }),
    ).toEqual({ kind: "monthly_last_day", months: 4 });
    expect(
      normalizeRecurrence({
        kind: "after_done",
        n: 3,
        unit: "day",
        extra: 1,
      } as unknown as Recurrence),
    ).toEqual({ kind: "after_done", n: 3, unit: "day" });
  });

  it("keeps the older rules stepping as before", () => {
    expect(series({ kind: "monthly", day: 31 }, "2027-01-31", 2)).toEqual([
      "2027-02-28",
      "2027-03-31",
    ]);
    expect(
      series({ kind: "weekly", weekdays: [1, 4] }, "2026-12-14", 3),
    ).toEqual(["2026-12-17", "2026-12-21", "2026-12-24"]);
    expect(
      dueAfterCompletion(
        { kind: "every_n_days", n: 3 },
        "2026-12-01",
        "2026-12-14",
      ),
    ).toBe("2026-12-16");
  });
});

describe("recurrence: a rule this build cannot read", () => {
  const odd = { kind: "yearly", month: 9 } as unknown as Recurrence;

  it("never loops: steps forward, catches nothing up, words it plainly", () => {
    expect(nextOccurrence(odd, "2026-12-14")).toBe("2026-12-15");
    expect(catchUp(odd, "2026-01-01", "2026-12-14")).toBeNull();
    expect(dueAfterCompletion(odd, "2026-01-01", "2026-12-14")).toBe(
      "2026-12-15",
    );
    expect(describeRecurrence(odd)).toBe("Repeats");
  });
});
