import {
  projectReadiness,
  stageReadiness,
  stageWarningText,
  stageWarningTone,
  type ReadinessTask,
  type StageWarning,
} from "./readiness";
import { stageSpan } from "./timeline";

const TODAY = "2026-12-14";

const stage = (
  id: string,
  startDate: string | null = null,
  endDate: string | null = null,
) => ({ id, startDate, endDate });

let n = 0;
const t = (
  stageId: string | null,
  dueDate: string,
  status: ReadinessTask["status"] = "todo",
  parentId: string | null = null,
): ReadinessTask => ({
  id: `t${++n}`,
  title: `Task ${n}`,
  stageId,
  parentId,
  status,
  dueDate,
});

describe("stageReadiness", () => {
  it("counts top-level done / (open + done), cancelled and subtasks left out", () => {
    const parent = t("a", "2026-12-20");
    const r = stageReadiness(
      stage("a", "2026-12-01", "2026-12-31"),
      [
        parent,
        t("a", "2026-12-10", "done"),
        t("a", "2026-12-11", "done"),
        t("a", "2026-12-12", "cancelled"),
        t("a", "2026-12-13", "waiting"),
        t("a", "2026-12-14", "done", parent.id),
        t("a", "2026-12-14", "todo", parent.id),
        t("b", "2026-12-14", "done"),
      ],
      TODAY,
    );
    expect(r).toMatchObject({
      stageId: "a",
      done: 2,
      open: 2,
      total: 4,
      percent: 50,
      end: "2026-12-31",
      warnings: [],
    });
  });

  it("rounds down so 100% means every task is done", () => {
    const tasks = [
      ...Array.from({ length: 199 }, () => t("a", "2026-12-10", "done")),
      t("a", "2026-12-10"),
    ];
    expect(stageReadiness(stage("a"), tasks, TODAY).percent).toBe(99);
    expect(
      stageReadiness(stage("a"), [t("a", "2026-12-10", "done")], TODAY).percent,
    ).toBe(100);
  });

  it("has no percent and no end without tasks or dates", () => {
    expect(stageReadiness(stage("a"), [], TODAY)).toEqual({
      stageId: "a",
      done: 0,
      open: 0,
      total: 0,
      percent: null,
      end: null,
      warnings: [],
    });
  });

  it("warns when the own end is within 3 days and tasks are open", () => {
    const w = (end: string) =>
      stageReadiness(stage("a", null, end), [t("a", "2026-12-14")], TODAY)
        .warnings;
    expect(w("2026-12-14")).toMatchObject([{ kind: "ending", days: 0 }]);
    expect(w("2026-12-17")).toMatchObject([{ kind: "ending", days: 3 }]);
    expect(w("2026-12-18")).toEqual([]);
  });

  it("warns once the end has passed with open tasks, most urgent first", () => {
    const a = t("a", "2026-12-09", "doing");
    const b = t("a", "2026-12-05");
    const r = stageReadiness(stage("a", null, "2026-12-10"), [a, b], TODAY);
    expect(r.warnings).toEqual([
      {
        kind: "ended",
        days: 4,
        tasks: [
          { id: b.id, title: b.title, dueDate: "2026-12-05" },
          { id: a.id, title: a.title, dueDate: "2026-12-09" },
        ],
      },
    ]);
  });

  it("does not warn about a finished stage", () => {
    const r = stageReadiness(
      stage("a", null, "2026-12-10"),
      [t("a", "2026-12-09", "done"), t("a", "2026-12-09", "cancelled")],
      TODAY,
    );
    expect(r.warnings).toEqual([]);
  });

  it("uses the derived end when the stage has no own end", () => {
    // Derived end = latest due date of the stage's tasks (subtasks too).
    const parent = t("a", "2026-12-12");
    const r = stageReadiness(
      stage("a"),
      [parent, t("a", "2026-12-15", "done", parent.id)],
      TODAY,
    );
    expect(r.end).toBe("2026-12-15");
    expect(r.warnings).toMatchObject([{ kind: "ending", days: 1 }]);
  });

  it("flags open tasks due after the stage's own end as slipping", () => {
    const late = t("a", "2026-12-20");
    const r = stageReadiness(
      stage("a", "2026-12-01", "2026-12-16"),
      [t("a", "2026-12-15"), late, t("a", "2026-12-21", "done")],
      TODAY,
    );
    expect(r.warnings.map((w) => w.kind)).toEqual(["ending", "slipping"]);
    expect(r.warnings[1]!.tasks.map((x) => x.id)).toEqual([late.id]);
  });

  it("never calls a derived end slipping", () => {
    const r = stageReadiness(
      stage("a", "2026-12-01"),
      [t("a", "2026-12-30")],
      TODAY,
    );
    expect(r.warnings).toEqual([]);
  });

  it("takes a span the caller already has", () => {
    const span = stageSpan(
      { startDate: null, endDate: null },
      {
        min: "2026-12-01",
        max: "2026-12-13",
      },
    );
    const r = stageReadiness(stage("a"), [t("a", "2026-12-01")], TODAY, {
      span,
    });
    expect(r.end).toBe("2026-12-13");
    expect(r.warnings).toMatchObject([{ kind: "ended", days: 1 }]);
    expect(
      stageReadiness(stage("a"), [t("a", "2026-12-01")], TODAY, { span: null })
        .end,
    ).toBeNull();
  });
});

describe("projectReadiness", () => {
  it("returns one entry per stage, in order", () => {
    const r = projectReadiness(
      [stage("b"), stage("a", null, "2026-12-10")],
      [t("a", "2026-12-09"), t("b", "2026-12-30", "done"), t(null, TODAY)],
      TODAY,
    );
    expect(r.map((x) => [x.stageId, x.percent, x.warnings.length])).toEqual([
      ["b", 100, 0],
      ["a", 0, 1],
    ]);
  });

  it("uses given spans", () => {
    const r = projectReadiness([stage("a")], [t("a", "2026-12-30")], TODAY, {
      spans: new Map([["a", null]]),
    });
    expect(r[0]!.end).toBeNull();
  });
});

describe("done counts from the caller", () => {
  it("adds done tasks counted elsewhere to the ones in tasks", () => {
    const r = stageReadiness(
      stage("a"),
      [t("a", "2026-12-20"), t("a", "2026-12-10", "done")],
      TODAY,
      { doneCount: 2 },
    );
    expect(r).toMatchObject({ done: 3, open: 1, total: 4, percent: 75 });
  });

  it("takes per-stage counts in projectReadiness", () => {
    const r = projectReadiness(
      [stage("a"), stage("b")],
      [t("a", "2026-12-20")],
      TODAY,
      {
        doneCounts: new Map([
          ["a", 3],
          ["b", 1],
        ]),
      },
    );
    expect(r.map((x) => [x.done, x.open, x.percent])).toEqual([
      [3, 1, 75],
      [1, 0, 100],
    ]);
  });
});

describe("stageWarningText", () => {
  const tasks = [{ id: "x", title: "X", dueDate: TODAY }];
  const text = (w: StageWarning) => stageWarningText(w);
  it("says when and how many", () => {
    expect(text({ kind: "ending", days: 0, tasks })).toBe("Ends today, 1 open");
    expect(text({ kind: "ending", days: 1, tasks })).toBe(
      "Ends tomorrow, 1 open",
    );
    expect(text({ kind: "ending", days: 3, tasks: [...tasks, ...tasks] })).toBe(
      "Ends in 3 days, 2 open",
    );
    expect(text({ kind: "ended", days: 1, tasks })).toBe(
      "Ended yesterday, 1 open",
    );
    expect(text({ kind: "ended", days: 5, tasks })).toBe(
      "Ended 5 days ago, 1 open",
    );
    expect(text({ kind: "slipping", tasks })).toBe(
      "Slipping: 1 due after the stage ends",
    );
  });
  it("tones ended as danger, the rest as warning", () => {
    expect(stageWarningTone({ kind: "ended", days: 1, tasks })).toBe("danger");
    expect(stageWarningTone({ kind: "ending", days: 1, tasks })).toBe(
      "warning",
    );
    expect(stageWarningTone({ kind: "slipping", tasks })).toBe("warning");
  });
});
