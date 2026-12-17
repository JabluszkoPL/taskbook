import { describe, expect, it } from "vitest";
import { changeUndo } from "./history";
import type { HistoryEvent } from "./types";

let seq = 0;
function ev(e: Partial<HistoryEvent>): HistoryEvent {
  seq += 1;
  return {
    id: `h${seq}`,
    seq,
    at: "2026-12-14T10:00:00.000Z",
    actor: "user",
    kind: "task_renamed",
    entity: "task",
    entityId: "t1",
    projectId: "p1",
    taskId: "t1",
    summary: "",
    before: null,
    after: null,
    ...e,
  };
}

describe("changeUndo", () => {
  it("folds a task's field changes into one plan: oldest before, newest after", () => {
    const u = changeUndo([
      ev({ kind: "moved_project", before: "p1", after: "p2" }),
      ev({ kind: "moved_stage", before: "s1", after: null }),
      ev({ kind: "moved_stage", before: null, after: "s9" }),
    ]);
    expect(u?.plans).toEqual([
      {
        entity: "task",
        id: "t1",
        patch: { projectId: "p1", stageId: "s1" },
        expect: { projectId: "p2", stageId: "s9" },
      },
    ]);
  });

  it("names completions and trashed tasks, and skips what cannot be undone", () => {
    const u = changeUndo([
      ev({ kind: "task_completed", before: "todo", after: "done" }),
      ev({ kind: "task_created", entityId: "t2", taskId: "t2" }),
      ev({ kind: "task_unblocked", entityId: "t3", taskId: "t3" }),
      ev({
        kind: "task_trashed",
        entityId: "t4",
        taskId: "t4",
        after: { deletedAt: "2026-12-14T10:00:00.000Z" },
      }),
    ]);
    expect(u?.completed).toEqual(["t1"]);
    expect(u?.plans.map((p) => p.id)).toEqual(["t1"]);
    expect(u?.restore).toEqual([
      { id: "t4", deletedAt: "2026-12-14T10:00:00.000Z" },
    ]);
  });

  it("is null when nothing in the change can be undone", () => {
    expect(changeUndo([ev({ kind: "reordered", after: 2 })])).toBeNull();
    expect(changeUndo([ev({ kind: "task_renamed", actor: "system" })])).toBe(
      null,
    );
    expect(changeUndo([])).toBeNull();
  });

  it("leaves the events' own values alone", () => {
    const due = ev({
      kind: "due_changed",
      before: { dueDate: "2026-12-14", dueTime: null },
      after: { dueDate: "2026-12-15", dueTime: null },
    });
    const again = ev({
      kind: "due_changed",
      before: { dueDate: "2026-12-15", dueTime: null },
      after: { dueDate: "2026-12-16", dueTime: "09:00" },
    });
    const u = changeUndo([due, again]);
    expect(u?.plans[0]).toMatchObject({
      patch: { dueDate: "2026-12-14", dueTime: null },
      expect: { dueDate: "2026-12-16", dueTime: "09:00" },
    });
    expect(due.after).toEqual({ dueDate: "2026-12-15", dueTime: null });
  });
});
