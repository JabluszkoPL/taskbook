import {
  daysSince,
  healthLabel,
  healthSummary,
  healthTone,
  projectHealth,
  quietText,
  type HealthInputs,
  type HealthTaskSince,
} from "./health";
import type { ReadinessTaskRef, StageReadiness } from "./readiness";

const TODAY = "2026-12-14";

let n = 0;
const task = (dueDate: string, title?: string): ReadinessTaskRef => {
  n++;
  return { id: `t${n}`, title: title ?? `Task ${n}`, dueDate };
};
const since = (dueDate: string, at: string | null): HealthTaskSince => ({
  ...task(dueDate),
  since: at,
});

const readiness = (
  stageId: string,
  warnings: StageReadiness["warnings"],
): StageReadiness => ({
  stageId,
  done: 0,
  open: 1,
  total: 1,
  percent: 0,
  end: null,
  warnings,
});

const inputs = (over: Partial<HealthInputs> = {}): HealthInputs => ({
  stages: [
    { id: "a", name: "Alpha", endDate: "2026-12-13" },
    { id: "b", name: "Beta", endDate: "2026-12-10" },
    { id: "c", name: "Gamma", endDate: null },
  ],
  readiness: [],
  overdue: [],
  blocked: [],
  waiting: [],
  lastChangeAt: "2026-12-13T10:00:00.000Z",
  ...over,
});

describe("projectHealth", () => {
  it("is on track with nothing wrong", () => {
    expect(projectHealth(inputs(), TODAY)).toEqual({
      level: "on_track",
      reasons: [],
      quietDays: null,
    });
  });

  it("is at risk with one or two overdue tasks, off track from three", () => {
    const two = [task("2026-12-12"), task("2026-12-10")];
    const h = projectHealth(inputs({ overdue: two }), TODAY);
    expect(h.level).toBe("at_risk");
    expect(h.reasons).toEqual([
      {
        kind: "overdue",
        level: "at_risk",
        text: "2 tasks overdue",
        stageId: null,
        tasks: [two[1], two[0]],
      },
    ]);
    expect(
      projectHealth(inputs({ overdue: [task("2026-12-13")] }), TODAY)
        .reasons[0]!.text,
    ).toBe("1 task overdue");
    const three = projectHealth(
      inputs({ overdue: [...two, task("2026-12-01")] }),
      TODAY,
    );
    expect(three.level).toBe("off_track");
    expect(three.reasons[0]).toMatchObject({
      kind: "overdue",
      level: "off_track",
      text: "3 tasks overdue",
    });
  });

  it("is off track when a stage ended with tasks open", () => {
    const open = [task("2026-12-09")];
    const h = projectHealth(
      inputs({
        readiness: [readiness("b", [{ kind: "ended", days: 4, tasks: open }])],
      }),
      TODAY,
    );
    expect(h.level).toBe("off_track");
    expect(h.reasons).toEqual([
      {
        kind: "stage_ended",
        level: "off_track",
        text: "Beta ended 4 days ago, 1 open",
        stageId: "b",
        tasks: open,
      },
    ]);
    const yesterday = projectHealth(
      inputs({
        readiness: [readiness("a", [{ kind: "ended", days: 1, tasks: open }])],
      }),
      TODAY,
    );
    expect(yesterday.reasons[0]!.text).toBe("Alpha ended yesterday, 1 open");
  });

  it("leaves a stage with a derived end to the overdue reason", () => {
    // Gamma has no end date of its own: it ended on its last due date, so
    // its open task is simply overdue.
    const late = task("2026-12-13");
    const h = projectHealth(
      inputs({
        readiness: [
          readiness("c", [{ kind: "ended", days: 1, tasks: [late] }]),
        ],
        overdue: [late],
      }),
      TODAY,
    );
    expect(h.level).toBe("at_risk");
    expect(h.reasons.map((r) => [r.kind, r.text])).toEqual([
      ["overdue", "1 task overdue"],
    ]);
  });

  it("is at risk when a stage is slipping, but not when it only ends soon", () => {
    const late = [task("2026-12-30"), task("2026-12-29")];
    const h = projectHealth(
      inputs({
        readiness: [
          readiness("a", [
            { kind: "ending", days: 2, tasks: late },
            { kind: "slipping", tasks: late },
          ]),
        ],
      }),
      TODAY,
    );
    expect(h.level).toBe("at_risk");
    expect(h.reasons).toEqual([
      {
        kind: "slipping",
        level: "at_risk",
        text: "Alpha slipping: 2 tasks due after it ends",
        stageId: "a",
        tasks: late,
      },
    ]);
    const ending = projectHealth(
      inputs({
        readiness: [readiness("a", [{ kind: "ending", days: 0, tasks: late }])],
      }),
      TODAY,
    );
    expect(ending.level).toBe("on_track");
  });

  it("counts blocks older than 3 days and waits older than 7", () => {
    const h = projectHealth(
      inputs({
        blocked: [
          since("2026-12-20", "2026-12-10T09:00:00.000Z"), // 4 days
          since("2026-12-20", "2026-12-11T09:00:00.000Z"), // 3 days: fine
        ],
        waiting: [
          since("2026-12-15", "2026-12-06T09:00:00.000Z"), // 8 days
          since("2026-12-15", "2026-12-07T09:00:00.000Z"), // 7 days: fine
          since("2026-12-15", null),
        ],
      }),
      TODAY,
    );
    expect(h.level).toBe("at_risk");
    expect(h.reasons.map((r) => [r.kind, r.text, r.tasks.length])).toEqual([
      ["blocked", "1 task blocked for over 3 days", 1],
      ["waiting", "1 task waiting for over 7 days", 1],
    ]);
    // The reason's tasks are plain refs: no `since`.
    expect(Object.keys(h.reasons[0]!.tasks[0]!).sort()).toEqual([
      "dueDate",
      "id",
      "title",
    ]);
  });

  it("puts off-track reasons first", () => {
    const h = projectHealth(
      inputs({
        readiness: [
          readiness("a", [{ kind: "slipping", tasks: [task("2026-12-30")] }]),
          readiness("b", [
            { kind: "ended", days: 2, tasks: [task("2026-12-11")] },
          ]),
        ],
        overdue: [task("2026-12-11")],
        waiting: [since("2026-12-11", "2026-11-01T09:00:00.000Z")],
      }),
      TODAY,
    );
    expect(h.level).toBe("off_track");
    expect(h.reasons.map((r) => r.kind)).toEqual([
      "stage_ended",
      "overdue",
      "slipping",
      "waiting",
    ]);
  });

  it("notes a quiet project without changing its level", () => {
    const quiet = projectHealth(
      inputs({ lastChangeAt: "2026-11-30T12:00:00.000Z" }),
      TODAY,
    );
    expect(quiet).toEqual({ level: "on_track", reasons: [], quietDays: 14 });
    expect(
      projectHealth(inputs({ lastChangeAt: "2026-12-01T12:00:00.000Z" }), TODAY)
        .quietDays,
    ).toBeNull();
    expect(projectHealth(inputs({ lastChangeAt: null }), TODAY).quietDays).toBe(
      null,
    );
  });
});

describe("daysSince", () => {
  it("counts Europe/Warsaw days", () => {
    // 23:30 UTC on the 12th is already the 13th in Warsaw.
    expect(daysSince("2026-12-12T23:30:00.000Z", TODAY)).toBe(1);
    expect(daysSince("2026-12-14T08:00:00.000Z", TODAY)).toBe(0);
    expect(daysSince("2026-12-20T08:00:00.000Z", TODAY)).toBe(0);
    expect(daysSince(null, TODAY)).toBeNull();
    expect(daysSince("nonsense", TODAY)).toBeNull();
  });
});

describe("labels", () => {
  it("names levels, tones and the summary line", () => {
    expect(healthLabel("on_track")).toBe("On track");
    expect(healthLabel("at_risk")).toBe("At risk");
    expect(healthLabel("off_track")).toBe("Off track");
    expect(healthTone("on_track")).toBe("success");
    expect(healthTone("at_risk")).toBe("warning");
    expect(healthTone("off_track")).toBe("danger");
    expect(quietText(1)).toBe("Quiet: no changes in 1 day");
    expect(
      healthSummary({ level: "on_track", reasons: [], quietDays: null }),
    ).toBe("On track");
    const h = projectHealth(
      inputs({
        overdue: [task("2026-12-13")],
        lastChangeAt: "2026-11-01T12:00:00.000Z",
      }),
      TODAY,
    );
    expect(healthSummary(h)).toBe(
      "At risk: 1 task overdue. Quiet: no changes in 43 days",
    );
  });
});
