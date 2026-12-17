import { describe, expect, it } from "vitest";
import { PROJECT_GLYPHS } from "./projectGlyphs";
import { projectIcon } from "../../lib/projectLook";

/** Names saved in projects' `emoji` fields by earlier versions. */
const SHIPPED = [
  "folder",
  "inbox",
  "briefcase",
  "rocket",
  "target",
  "flag",
  "star",
  "heart",
  "zap",
  "sparkle",
  "trophy",
  "home",
  "users",
  "user",
  "book",
  "fileText",
  "clipboard",
  "calendar",
  "clock",
  "chart",
  "trend",
  "layers",
  "box",
  "code",
  "wrench",
  "monitor",
  "globe",
  "mapPin",
  "shield",
  "leaf",
  "coffee",
  "music",
  "image",
  "message",
  "bell",
  "cloud",
];

describe("project icons", () => {
  it("keeps every icon name a project may already hold", () => {
    for (const name of SHIPPED) expect(projectIcon(name)).toBe(name);
  });

  it("shades only outline paths that exist", () => {
    for (const [name, glyph] of Object.entries(PROJECT_GLYPHS)) {
      const fills: readonly (number | string)[] =
        "fill" in glyph ? glyph.fill : [];
      for (const f of fills)
        if (typeof f === "number")
          expect(glyph.d[f], `${name} fill ${f}`).toBeDefined();
    }
  });

  it("treats an emoji as an emoji", () => {
    expect(projectIcon("🚀")).toBeNull();
  });
});
