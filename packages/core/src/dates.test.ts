import {
  addDays,
  addMonths,
  diffDays,
  isClockTime,
  isIsoDate,
  isLocalDateTime,
  isoWeekday,
  localDateTimeToInstant,
  nextMonday,
  nextWeekday,
  normalizeClockTime,
  skipWeekendBackward,
  skipWeekendForward,
  warsawParts,
  warsawToInstant,
  warsawToday,
} from "./dates";

describe("date validation", () => {
  it("accepts real dates only", () => {
    expect(isIsoDate("2026-12-14")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-1-01")).toBe(false);
    expect(isIsoDate(20261214)).toBe(false);
  });

  it("validates clock times and local datetimes", () => {
    expect(isClockTime("09:00")).toBe(true);
    expect(isClockTime("23:59")).toBe(true);
    expect(isClockTime("24:00")).toBe(false);
    expect(isClockTime("9:00")).toBe(false);
    expect(normalizeClockTime("9:05")).toBe("09:05");
    expect(normalizeClockTime("9.30")).toBe("09:30");
    expect(normalizeClockTime("25:00")).toBeNull();
    expect(isLocalDateTime("2026-12-14T09:30")).toBe(true);
    expect(isLocalDateTime("2026-12-14 09:30")).toBe(false);
    expect(isLocalDateTime("2026-02-30T09:30")).toBe(false);
  });
});

describe("calendar arithmetic", () => {
  it("adds days across months, years and DST changes", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30"); // DST spring forward
    expect(addDays("2026-10-24", 2)).toBe("2026-10-26"); // DST fall back
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("diffs days", () => {
    expect(diffDays("2026-12-14", "2026-12-21")).toBe(7);
    expect(diffDays("2026-12-21", "2026-12-14")).toBe(-7);
    expect(diffDays("2026-03-28", "2026-03-30")).toBe(2);
  });

  it("adds months, clamping to the last day", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
  });

  it("knows weekdays", () => {
    expect(isoWeekday("2026-12-14")).toBe(1); // Monday
    expect(isoWeekday("2026-12-20")).toBe(7); // Sunday
    expect(nextWeekday("2026-12-14", 1)).toBe("2026-12-21");
    expect(nextWeekday("2026-12-14", 5)).toBe("2026-12-18");
    expect(nextMonday("2026-12-19")).toBe("2026-12-21");
  });

  it("skips weekends either way", () => {
    expect(skipWeekendForward("2026-12-19")).toBe("2026-12-21");
    expect(skipWeekendForward("2026-12-20")).toBe("2026-12-21");
    expect(skipWeekendForward("2026-12-18")).toBe("2026-12-18");
    expect(skipWeekendBackward("2026-12-19")).toBe("2026-12-18");
    expect(skipWeekendBackward("2026-12-20")).toBe("2026-12-18");
  });
});

describe("Europe/Warsaw", () => {
  it("reads today in Warsaw, not UTC", () => {
    // 23:30 UTC on Dec 14 is already Dec 15 in Warsaw (UTC+1).
    expect(warsawToday(new Date("2026-12-14T23:30:00Z"))).toBe("2026-12-15");
    expect(warsawParts(new Date("2026-07-01T10:00:00Z")).time).toBe("12:00");
  });

  it("converts wall time to instants in winter and summer", () => {
    expect(warsawToInstant("2026-12-14", "09:00").toISOString()).toBe(
      "2026-12-14T08:00:00.000Z",
    );
    expect(warsawToInstant("2026-07-01", "09:00").toISOString()).toBe(
      "2026-07-01T07:00:00.000Z",
    );
    expect(localDateTimeToInstant("2026-12-14T15:30").toISOString()).toBe(
      "2026-12-14T14:30:00.000Z",
    );
  });

  it("handles the DST transitions", () => {
    // 2026-03-29 02:30 does not exist in Warsaw.
    expect(warsawToInstant("2026-03-29", "02:30").toISOString()).toBe(
      "2026-03-29T01:30:00.000Z",
    );
    // 2026-10-25 02:30 happens twice; the first one (UTC+2) wins.
    expect(warsawToInstant("2026-10-25", "02:30").toISOString()).toBe(
      "2026-10-25T00:30:00.000Z",
    );
  });
});
