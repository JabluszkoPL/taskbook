import { describe, expect, it } from "vitest";
import { TRASH_DAYS, trashCutoff, trashDaysLeft } from "./trash";

describe("trash", () => {
  const now = new Date("2026-12-14T10:00:00.000Z");

  it("purges what was trashed 30 days before now", () => {
    expect(TRASH_DAYS).toBe(30);
    expect(trashCutoff(now)).toBe("2026-11-14T10:00:00.000Z");
  });

  it("counts the days left up, and 0 once due", () => {
    expect(trashDaysLeft("2026-12-14T10:00:00.000Z", now)).toBe(30);
    expect(trashDaysLeft("2026-12-13T09:00:00.000Z", now)).toBe(29);
    expect(trashDaysLeft("2026-11-14T11:00:00.000Z", now)).toBe(1);
    expect(trashDaysLeft("2026-11-14T10:00:00.000Z", now)).toBe(0);
    expect(trashDaysLeft("2026-10-01T10:00:00.000Z", now)).toBe(0);
  });
});
