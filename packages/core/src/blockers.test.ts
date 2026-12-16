import {
  blockedByText,
  blockerPath,
  blockerProblem,
  findBlockerCycle,
  isBlocked,
  openBlockers,
} from "./blockers";
import { matchesFilter } from "./agenda";
import type { Task } from "./types";

const TITLES: Record<string, string> = {
  a: "Ship the build",
  b: "Fix the crash",
  c: "Get the logs",
  d: "Book the room",
};
const title = (id: string) => TITLES[id] ?? id;
const link = (taskId: string, blockedById: string) => ({
  taskId,
  blockedById,
});

describe("blocker loops", () => {
  // a waits for b, b waits for c.
  const links = [link("a", "b"), link("b", "c")];

  it("finds the chain from one task to another", () => {
    expect(blockerPath(links, "a", "c")).toEqual(["a", "b", "c"]);
    expect(blockerPath(links, "c", "a")).toBeNull();
    expect(blockerPath(links, "a", "a")).toEqual(["a"]);
  });

  it("names the loop a new link would close, from the new link round", () => {
    expect(findBlockerCycle(links, "c", "a")).toEqual(["c", "a", "b", "c"]);
    expect(findBlockerCycle(links, "b", "a")).toEqual(["b", "a", "b"]);
    expect(findBlockerCycle(links, "a", "c")).toBeNull();
    expect(findBlockerCycle(links, "d", "a")).toBeNull();
    expect(findBlockerCycle(links, "d", "d")).toEqual(["d", "d"]);
  });

  it("names the shortest loop when there are several", () => {
    const more = [...links, link("a", "c")];
    expect(findBlockerCycle(more, "c", "a")).toEqual(["c", "a", "c"]);
  });

  it("explains a refused link with the titles of the loop", () => {
    expect(blockerProblem(links, "a", "a", title)).toBe(
      "A task can't block itself.",
    );
    expect(blockerProblem(links, "c", "a", title)).toBe(
      'That would make a loop: "Get the logs" waits for "Ship the build" waits for "Fix the crash" waits for "Get the logs". Remove one of those links first.',
    );
    expect(blockerProblem(links, "d", "a", title)).toBeNull();
    // An existing link again is a no-op, not a problem.
    expect(blockerProblem(links, "a", "b", title)).toBeNull();
  });
});

describe("blocked", () => {
  const refs = [
    { id: "b", title: "Fix the crash", status: "done" as const },
    { id: "c", title: "Get the logs", status: "waiting" as const },
    { id: "d", title: "Book the room", status: "cancelled" as const },
  ];

  it("is blocked while one blocker is open", () => {
    expect(isBlocked(refs)).toBe(true);
    expect(openBlockers(refs).map((r) => r.id)).toEqual(["c"]);
    expect(isBlocked(refs.filter((r) => r.id !== "c"))).toBe(false);
    expect(isBlocked([])).toBe(false);
  });

  it("names the blockers for a tooltip", () => {
    expect(blockedByText([])).toBe("Not blocked");
    expect(blockedByText([{ title: "A" }])).toBe('Blocked by "A"');
    expect(blockedByText([{ title: "A" }, { title: "B" }])).toBe(
      'Blocked by "A" and "B"',
    );
    expect(
      blockedByText([
        { title: "A" },
        { title: "B" },
        { title: "C" },
        { title: "D" },
        { title: "E" },
      ]),
    ).toBe('Blocked by "A", "B", "C" and 2 more');
  });

  it("filters tasks by whether they are blocked", () => {
    const t = (id: string) =>
      ({
        id,
        status: "todo",
        dueDate: "2026-12-14",
        title: id,
        notes: "",
      }) as Task;
    const blocked = new Set(["a"]);
    const pick = (b?: boolean) =>
      [t("a"), t("b")]
        .filter((x) =>
          matchesFilter(x, [], { blocked: b }, "2026-12-14", blocked),
        )
        .map((x) => x.id);
    expect(pick(true)).toEqual(["a"]);
    expect(pick(false)).toEqual(["b"]);
    expect(pick(undefined)).toEqual(["a", "b"]);
  });
});
