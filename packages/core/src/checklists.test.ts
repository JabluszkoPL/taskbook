import { describe, expect, it } from "vitest";
import {
  CHECKLIST_LIMITS,
  RELEASE_CHECKLIST,
  parseChecklistItems,
  planChecklist,
} from "./checklists";

describe("parseChecklistItems", () => {
  it("cleans titles and drops empty notes", () => {
    expect(
      parseChecklistItems([
        { title: "  Smoke   test " },
        { title: "Tag", notes: "  v1  " },
        { title: "Ship", notes: "   " },
      ]),
    ).toEqual({
      items: [
        { title: "Smoke test" },
        { title: "Tag", notes: "v1" },
        { title: "Ship" },
      ],
    });
  });

  it("explains what is wrong", () => {
    expect(parseChecklistItems("x")).toEqual({
      error: "items must be a list.",
    });
    expect(parseChecklistItems([null])).toEqual({
      error: "items[0] must be an object with a title.",
    });
    expect(parseChecklistItems([{ title: 3 }])).toEqual({
      error: "items[0].title must be text.",
    });
    expect(parseChecklistItems([{ title: "a" }, { title: "  " }])).toEqual({
      error: "items[1] needs a title.",
    });
    expect(parseChecklistItems([{ title: "a", notes: 1 }])).toEqual({
      error: "items[0].notes must be text.",
    });
    const many = Array.from({ length: CHECKLIST_LIMITS.items + 1 }, () => ({
      title: "a",
    }));
    expect(parseChecklistItems(many)).toHaveProperty("error");
  });

  it("accepts an empty list", () => {
    expect(parseChecklistItems([])).toEqual({ items: [] });
  });
});

describe("planChecklist", () => {
  it("skips titles the task already has, ignoring case and spacing", () => {
    expect(
      planChecklist(RELEASE_CHECKLIST.items, ["smoke  TEST", "Something else"]),
    ).toEqual({
      add: [
        { title: "Update changelog" },
        { title: "Tag build" },
        { title: "Announce release" },
      ],
      skipped: ["Smoke test"],
    });
  });

  it("adds a repeated item once", () => {
    expect(
      planChecklist([{ title: "A" }, { title: "a", notes: "x" }], []),
    ).toEqual({ add: [{ title: "A" }], skipped: ["a"] });
  });
});
