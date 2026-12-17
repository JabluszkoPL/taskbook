import { describe, expect, it } from "vitest";
import {
  TALKING_POINT_LIMITS,
  isRecentlyDiscussed,
  oneOnOneContext,
  oneOnOneMarkdown,
  parseTalkingPointText,
  type AgendaTask,
} from "./talkingPoints";

const TODAY = "2026-12-14";

function t(id: string, over: Partial<AgendaTask> = {}): AgendaTask {
  return {
    id,
    title: `Task ${id}`,
    status: "todo",
    dueDate: "2027-01-30",
    openBlockers: [],
    ...over,
  };
}

describe("parseTalkingPointText", () => {
  it("single-spaces and trims", () => {
    expect(parseTalkingPointText("  Budget\n for  Q1 ")).toEqual({
      text: "Budget for Q1",
    });
  });

  it("refuses empty, non-text and too long text", () => {
    expect(parseTalkingPointText("   ")).toHaveProperty("error");
    expect(parseTalkingPointText(3)).toHaveProperty("error");
    expect(
      parseTalkingPointText("x".repeat(TALKING_POINT_LIMITS.text + 1)),
    ).toHaveProperty("error");
  });
});

describe("isRecentlyDiscussed", () => {
  it("keeps checked points for 30 days (Warsaw dates)", () => {
    const at = (doneAt: string) =>
      isRecentlyDiscussed({ done: true, doneAt }, TODAY);
    expect(at("2026-12-14T08:00:00.000Z")).toBe(true);
    expect(at("2026-11-14T10:00:00.000Z")).toBe(true);
    // 23:30 UTC on Nov 13 is already Nov 14 in Warsaw.
    expect(at("2026-11-13T23:30:00.000Z")).toBe(true);
    expect(at("2026-11-13T10:00:00.000Z")).toBe(false);
  });

  it("is false for open points and bad instants", () => {
    expect(isRecentlyDiscussed({ done: false, doneAt: null }, TODAY)).toBe(
      false,
    );
    expect(isRecentlyDiscussed({ done: true, doneAt: "soon" }, TODAY)).toBe(
      false,
    );
  });
});

describe("oneOnOneContext", () => {
  it("sorts tasks into waiting, blocked and due soon, once each", () => {
    const waiting = t("w", { status: "waiting", dueDate: "2026-12-10" });
    const blocked = t("b", {
      dueDate: "2026-12-15",
      openBlockers: [{ id: "x", title: "Other", status: "todo" }],
    });
    const overdue = t("o", { dueDate: "2026-12-01" });
    const soon = t("s", { dueDate: "2026-12-21" });
    const later = t("l", { dueDate: "2026-12-22" });
    const done = t("d", { status: "done", dueDate: "2026-12-14" });
    const ctx = oneOnOneContext(
      [waiting, blocked, overdue, soon, later, done],
      [waiting],
      TODAY,
    );
    expect(ctx.waitingOn.map((x) => x.id)).toEqual(["w"]);
    expect(ctx.blocked.map((x) => x.id)).toEqual(["b"]);
    expect(ctx.dueSoon.map((x) => x.id)).toEqual(["o", "s"]);
  });
});

describe("oneOnOneMarkdown", () => {
  it("lists points and context, leaving out empty sections", () => {
    const md = oneOnOneMarkdown({
      personName: "Jess",
      today: TODAY,
      points: [
        { text: "Promotion timeline" },
        { text: "Ship the beta", task: { title: "Ship the beta" } },
        { text: "Ask about it", task: { title: "ABC-1 crash on start" } },
      ],
      context: {
        waitingOn: [t("w", { title: "Review the spec", dueDate: TODAY })],
        blocked: [
          t("b", {
            title: "Release notes",
            dueDate: "2026-12-16",
            openBlockers: [{ id: "x", title: "Final build", status: "doing" }],
          }),
        ],
        dueSoon: [t("o", { title: "Budget", dueDate: "2026-12-10" })],
      },
    });
    expect(md).toBe(
      [
        "## 1:1 with Jess (2026-12-14)",
        "",
        "### Talking points",
        "- [ ] Promotion timeline",
        "- [ ] Ship the beta",
        "- [ ] Ask about it (task: ABC-1 crash on start)",
        "",
        "### Waiting on Jess",
        "- Review the spec (due today)",
        "",
        "### Blocked",
        "- Release notes (due 2026-12-16), blocked by Final build",
        "",
        "### Due soon",
        "- Budget (overdue, due 2026-12-10)",
        "",
      ].join("\n"),
    );
  });

  it("says so when there is nothing", () => {
    expect(
      oneOnOneMarkdown({
        personName: "Jess",
        today: TODAY,
        points: [],
        context: { waitingOn: [], blocked: [], dueSoon: [] },
      }),
    ).toBe("## 1:1 with Jess (2026-12-14)\n\nNothing to talk about yet.\n");
  });
});
