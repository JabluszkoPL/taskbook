import {
  checkStageDates,
  currentStageId,
  isDerivedSpan,
  shiftTimelineRange,
  spanOverlaps,
  stageSpan,
  stageSpans,
  taskDateRanges,
  timelineRange,
  type DatedTask,
} from "./timeline";
import type { Stage } from "./types";

const stage = (
  id: string,
  startDate: string | null = null,
  endDate: string | null = null,
): Stage => ({
  id,
  projectId: "p",
  name: id,
  note: "",
  sortOrder: 0,
  startDate,
  endDate,
});

const t = (
  stageId: string | null,
  dueDate: string,
  status: DatedTask["status"] = "todo",
): DatedTask => ({ stageId, dueDate, status });

describe("taskDateRanges", () => {
  it("takes the earliest and latest due date per stage, done included", () => {
    const r = taskDateRanges([
      t("a", "2026-12-10"),
      t("a", "2026-12-02", "done"),
      t("a", "2026-12-20", "waiting"),
      t("b", "2026-12-05"),
      t(null, "2026-01-01"),
    ]);
    expect(r.get("a")).toEqual({ min: "2026-12-02", max: "2026-12-20" });
    expect(r.get("b")).toEqual({ min: "2026-12-05", max: "2026-12-05" });
    expect(r.size).toBe(2);
  });

  it("leaves cancelled tasks out", () => {
    const r = taskDateRanges([
      t("a", "2026-12-10"),
      t("a", "2027-03-01", "cancelled"),
    ]);
    expect(r.get("a")).toEqual({ min: "2026-12-10", max: "2026-12-10" });
    expect(taskDateRanges([t("a", "2026-12-10", "cancelled")]).size).toBe(0);
  });
});

describe("stageSpan", () => {
  const range = { min: "2026-12-05", max: "2026-12-18" };

  it("uses the stage's own dates when both are set", () => {
    expect(stageSpan(stage("a", "2026-12-01", "2026-12-31"), range)).toEqual({
      start: "2026-12-01",
      end: "2026-12-31",
      startDerived: false,
      endDerived: false,
    });
  });

  it("derives both ends from tasks when the stage has no dates", () => {
    const span = stageSpan(stage("a"), range)!;
    expect(span).toEqual({
      start: "2026-12-05",
      end: "2026-12-18",
      startDerived: true,
      endDerived: true,
    });
    expect(isDerivedSpan(span)).toBe(true);
  });

  it("fills a missing end from tasks", () => {
    expect(stageSpan(stage("a", "2026-12-01"), range)).toMatchObject({
      start: "2026-12-01",
      end: "2026-12-18",
      startDerived: false,
      endDerived: true,
    });
    expect(stageSpan(stage("a", null, "2026-12-24"), range)).toMatchObject({
      start: "2026-12-05",
      end: "2026-12-24",
      startDerived: true,
      endDerived: false,
    });
  });

  it("never moves an own date past the tasks", () => {
    // Tasks end before the stage starts: the bar is the start day.
    expect(stageSpan(stage("a", "2027-01-10"), range)).toMatchObject({
      start: "2027-01-10",
      end: "2027-01-10",
    });
    // Tasks start after the stage ends: the bar is the end day.
    expect(stageSpan(stage("a", null, "2026-11-30"), range)).toMatchObject({
      start: "2026-11-30",
      end: "2026-11-30",
    });
  });

  it("is one day for a single own date and no tasks, none for nothing", () => {
    expect(stageSpan(stage("a", "2026-12-01"), null)).toMatchObject({
      start: "2026-12-01",
      end: "2026-12-01",
    });
    expect(stageSpan(stage("a"), undefined)).toBeNull();
  });

  it("maps a project's stages", () => {
    const spans = stageSpans(
      [stage("a"), stage("b", "2026-12-01", "2026-12-02"), stage("c")],
      [t("a", "2026-12-10"), t("c", "2026-12-12", "cancelled")],
    );
    expect(spans.get("a")?.start).toBe("2026-12-10");
    expect(spans.get("b")?.end).toBe("2026-12-02");
    expect(spans.get("c")).toBeNull();
  });
});

describe("currentStageId", () => {
  const span = (start: string, end: string) => ({
    start,
    end,
    startDerived: false,
    endDerived: false,
  });

  it("is the stage whose span holds today", () => {
    expect(
      currentStageId(
        [
          { id: "pre", span: span("2026-11-01", "2026-11-30") },
          { id: "beta", span: span("2026-12-01", "2026-12-31") },
          { id: "none", span: null },
        ],
        "2026-12-14",
      ),
    ).toBe("beta");
  });

  it("counts both ends as inside", () => {
    const stages = [{ id: "a", span: span("2026-12-14", "2026-12-14") }];
    expect(currentStageId(stages, "2026-12-14")).toBe("a");
    expect(currentStageId(stages, "2026-12-15")).toBeNull();
  });

  it("prefers the one that started last, then the later stage", () => {
    expect(
      currentStageId(
        [
          { id: "long", span: span("2026-11-01", "2027-01-31") },
          { id: "beta", span: span("2026-12-10", "2026-12-20") },
          { id: "other", span: span("2026-12-01", "2026-12-31") },
        ],
        "2026-12-14",
      ),
    ).toBe("beta");
    expect(
      currentStageId(
        [
          { id: "a", span: span("2026-12-10", "2026-12-20") },
          { id: "b", span: span("2026-12-10", "2026-12-16") },
        ],
        "2026-12-14",
      ),
    ).toBe("b");
  });

  it("is null when nothing runs today", () => {
    expect(currentStageId([], "2026-12-14")).toBeNull();
  });
});

describe("spanOverlaps", () => {
  const s = {
    start: "2026-12-10",
    end: "2026-12-20",
    startDerived: false,
    endDerived: false,
  };
  it("checks a shared day with the range, either end open", () => {
    expect(spanOverlaps(s, "2026-12-20", "2027-01-01")).toBe(true);
    expect(spanOverlaps(s, "2026-12-21", null)).toBe(false);
    expect(spanOverlaps(s, null, "2026-12-09")).toBe(false);
    expect(spanOverlaps(s, undefined, undefined)).toBe(true);
    expect(spanOverlaps(null, null, null)).toBe(false);
  });
});

describe("checkStageDates", () => {
  it("accepts absent, single or ordered dates", () => {
    expect(checkStageDates(null, null)).toBeNull();
    expect(checkStageDates("2026-12-01", null)).toBeNull();
    expect(checkStageDates(null, "2026-12-01")).toBeNull();
    expect(checkStageDates("2026-12-01", "2026-12-01")).toBeNull();
  });
  it("refuses bad dates and an end before the start", () => {
    expect(checkStageDates("2026-02-30", null)).toMatch(/startDate/);
    expect(checkStageDates(null, "soon")).toMatch(/endDate/);
    expect(checkStageDates("2026-12-02", "2026-12-01")).toMatch(/before/);
  });
});

describe("timelineRange", () => {
  it("covers three months from the start of last month", () => {
    expect(timelineRange("2026-12-14")).toEqual({
      from: "2026-11-01",
      to: "2027-01-31",
    });
    expect(timelineRange("2027-01-31")).toEqual({
      from: "2026-12-01",
      to: "2027-02-28",
    });
  });
  it("moves by whole months", () => {
    expect(shiftTimelineRange("2026-11-01", 1)).toEqual({
      from: "2026-12-01",
      to: "2027-02-28",
    });
    expect(shiftTimelineRange("2026-11-01", -1)).toEqual({
      from: "2026-10-01",
      to: "2026-12-31",
    });
  });
});
