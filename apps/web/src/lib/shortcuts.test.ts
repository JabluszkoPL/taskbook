import {
  eventChord,
  keyCaps,
  matchShortcut,
  SHORTCUT_GROUPS,
  SHORTCUTS,
  type Shortcut,
} from "./shortcuts";

const press = (
  key: string,
  mods: Partial<
    Pick<KeyboardEvent, "shiftKey" | "metaKey" | "ctrlKey" | "altKey">
  > = {},
) =>
  eventChord({
    key,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...mods,
  });

const plain = {
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
};

const idOf = (chord: string, pending: string[] = []) => {
  const m = matchShortcut(chord, pending);
  return m.kind === "match" ? m.shortcut.id : m.kind;
};

describe("shortcut matching", () => {
  it("reads letters in lower case, with Shift only when held", () => {
    expect(press("s")).toBe("s");
    expect(press("S", { shiftKey: true })).toBe("Shift+s");
    // Caps Lock types "S" without Shift: still plain S.
    expect(press("S")).toBe("s");
    expect(press("k", { metaKey: true })).toBe("Mod+k");
    expect(press("k", { ctrlKey: true })).toBe("Mod+k");
    expect(press(" ")).toBe("Space");
  });

  it("reads letters by their place on a non-Latin layout", () => {
    expect(eventChord({ ...plain, key: "о", code: "KeyJ" })).toBe("j");
    expect(
      eventChord({ ...plain, key: "Ы", code: "KeyS", shiftKey: true }),
    ).toBe("Shift+s");
    // A Latin key keeps its own letter (Dvorak and friends).
    expect(eventChord({ ...plain, key: "x", code: "KeyB" })).toBe("x");
  });

  it("matches a symbol by its character, whatever Shift it took", () => {
    expect(press("?", { shiftKey: true })).toBe("?");
    expect(idOf(press("?", { shiftKey: true }))).toBe("cheatSheet");
    expect(idOf(press("["))).toBe("sidebar");
  });

  it("finds each list key", () => {
    expect(idOf("j")).toBe("next");
    expect(idOf("ArrowDown")).toBe("next");
    expect(idOf("k")).toBe("previous");
    expect(idOf("ArrowUp")).toBe("previous");
    expect(idOf("x")).toBe("toggleDone");
    expect(idOf("t")).toBe("dueToday");
    expect(idOf("s")).toBe("snooze");
    expect(idOf("Shift+s")).toBe("postponeMenu");
  });

  it("does not fire plain keys with a modifier held", () => {
    expect(idOf(press("s", { metaKey: true }))).toBe("none");
    expect(idOf(press("j", { altKey: true }))).toBe("none");
    expect(idOf(press("J", { shiftKey: true }))).toBe("none");
    expect(idOf(press("ArrowDown", { shiftKey: true }))).toBe("none");
  });

  it("waits for the second key of G sequences", () => {
    const m = matchShortcut("g");
    expect(m).toEqual({ kind: "prefix", pending: ["g"] });
    expect(idOf("t", ["g"])).toBe("goToday");
    expect(idOf("u", ["g"])).toBe("goUpcoming");
    expect(idOf("a", ["g"])).toBe("goAll");
    expect(idOf("p", ["g"])).toBe("goProjects");
    expect(idOf("h", ["g"])).toBe("goHistory");
  });

  it("reads a key that does not continue a sequence on its own", () => {
    expect(idOf("j", ["g"])).toBe("next");
    expect(idOf("q", ["g"])).toBe("none");
  });

  it("leaves keys the focused element handles to it", () => {
    expect(idOf("Enter")).toBe("none");
    expect(idOf("F2")).toBe("none");
    expect(idOf("Space")).toBe("none");
  });

  it("matches against a table other lanes extend", () => {
    const star: Shortcut = {
      id: "star",
      keys: ["*"],
      label: "Star",
      group: "Task lists",
      scope: "row",
    };
    const m = matchShortcut(
      press("*", { shiftKey: true }),
      [],
      [...SHORTCUTS, star],
    );
    expect(m.kind === "match" && m.shortcut.id).toBe("star");
  });
});

describe("the shortcut table", () => {
  it("binds every key once", () => {
    const seen = new Set<string>();
    for (const s of SHORTCUTS)
      for (const k of s.keys) {
        expect(seen.has(k)).toBe(false);
        seen.add(k);
      }
    expect(matchShortcut("*")).toMatchObject({ shortcut: { id: "star" } });
    expect(matchShortcut("Mod+z")).toMatchObject({ shortcut: { id: "undo" } });
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
  });

  it("puts every entry in a listed group", () => {
    for (const s of SHORTCUTS) expect(SHORTCUT_GROUPS).toContain(s.group);
  });

  it("spells key caps for the cheat sheet", () => {
    expect(keyCaps("Shift+s")).toEqual([["⇧", "S"]]);
    expect(keyCaps("g t")).toEqual([["G"], ["T"]]);
    expect(keyCaps("Mod+k")[0]).toContain("K");
    expect(keyCaps("ArrowDown")).toEqual([["↓"]]);
    expect(keyCaps("Escape")).toEqual([["Esc"]]);
  });
});
