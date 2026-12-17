/**
 * Every keyboard shortcut in one table: the `?` cheat sheet lists it and
 * the global key handler (AppShell, through `useShortcuts`) matches against
 * it, so the two never disagree. To add one: append an entry here and give
 * AppShell a handler for its id (or mark it `local` when the focused
 * element handles the key itself, like Enter on a row).
 *
 * Keys are written as chords separated by spaces (a sequence): `"g t"` is
 * G then T, `"Shift+s"`, `"Mod+k"` (Cmd on a Mac, Ctrl elsewhere),
 * `"ArrowDown"`, `"?"`. Letters are lower case. Shift counts for letters and
 * named keys only: a symbol such as `?` or `[` is matched by its character,
 * whatever it takes to type it on the keyboard's layout.
 */
import { useEffect, useRef } from "react";
import { dialogOpen, isEditable, isMac } from "./dom";

export type ShortcutGroup = "General" | "Go to" | "Task lists";

export interface Shortcut {
  id: string;
  /** Alternatives, each a sequence of chords: `["j", "ArrowDown"]`. */
  keys: readonly string[];
  label: string;
  group: ShortcutGroup;
  /**
   * `row`: acts on the focused task row (or, for some, the open task);
   * `global`: anywhere on the page.
   */
  scope: "global" | "row";
  /** The focused element handles it; listed in the cheat sheet only. */
  local?: boolean;
  /** Also fires while typing in a field (Escape, Cmd+K). */
  whileTyping?: boolean;
  /** Also fires while a dialog or menu is open (Cmd+K). */
  inDialogs?: boolean;
}

/** Group order in the cheat sheet. */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  "General",
  "Task lists",
  "Go to",
];

export const SHORTCUTS: readonly Shortcut[] = [
  // General
  {
    id: "newTask",
    keys: ["n"],
    label: "New task",
    group: "General",
    scope: "global",
  },
  {
    id: "palette",
    keys: ["Mod+k"],
    label: "Search and commands",
    group: "General",
    scope: "global",
    whileTyping: true,
    inDialogs: true,
  },
  {
    id: "search",
    keys: ["/"],
    label: "Search",
    group: "General",
    scope: "global",
  },
  {
    id: "sidebar",
    keys: ["["],
    label: "Collapse or expand the sidebar",
    group: "General",
    scope: "global",
  },
  {
    id: "cheatSheet",
    keys: ["?"],
    label: "Keyboard shortcuts",
    group: "General",
    scope: "global",
  },
  {
    id: "undo",
    keys: ["Mod+z"],
    label: "Undo the last change",
    group: "General",
    scope: "global",
    // A select has no undo of its own; in a text field the handler lets
    // the field's own undo run.
    whileTyping: true,
  },
  {
    id: "escape",
    keys: ["Escape"],
    label: "Clear the selection, close the panel or leave a field",
    group: "General",
    scope: "global",
    whileTyping: true,
  },
  // Task lists
  {
    id: "next",
    keys: ["j", "ArrowDown"],
    label: "Next task",
    group: "Task lists",
    scope: "row",
  },
  {
    id: "previous",
    keys: ["k", "ArrowUp"],
    label: "Previous task",
    group: "Task lists",
    scope: "row",
  },
  {
    id: "open",
    keys: ["Enter"],
    label: "Open the task",
    group: "Task lists",
    scope: "row",
    local: true,
  },
  {
    id: "toggleDone",
    keys: ["x"],
    label: "Mark done or reopen",
    group: "Task lists",
    scope: "row",
  },
  {
    id: "star",
    keys: ["*"],
    label: "Star or unstar (selected rows too)",
    group: "Task lists",
    scope: "row",
  },
  {
    id: "dueToday",
    keys: ["t"],
    label: "Due today",
    group: "Task lists",
    scope: "row",
  },
  {
    id: "snooze",
    keys: ["s"],
    label: "Snooze a day (skips weekends)",
    group: "Task lists",
    scope: "row",
  },
  {
    id: "postponeMenu",
    keys: ["Shift+s"],
    label: "Postpone to… (list rows)",
    group: "Task lists",
    scope: "row",
  },
  {
    id: "select",
    keys: ["Space"],
    label: "Select for bulk actions",
    group: "Task lists",
    scope: "row",
    local: true,
  },
  {
    id: "rename",
    keys: ["F2"],
    label: "Rename (list rows)",
    group: "Task lists",
    scope: "row",
    local: true,
  },
  // Go to
  {
    id: "goToday",
    keys: ["g t"],
    label: "Today",
    group: "Go to",
    scope: "global",
  },
  {
    id: "goUpcoming",
    keys: ["g u"],
    label: "Upcoming",
    group: "Go to",
    scope: "global",
  },
  {
    id: "goAll",
    keys: ["g a"],
    label: "All tasks",
    group: "Go to",
    scope: "global",
  },
  {
    id: "goProjects",
    keys: ["g p"],
    label: "Projects",
    group: "Go to",
    scope: "global",
  },
  {
    id: "goHistory",
    keys: ["g h"],
    label: "History",
    group: "Go to",
    scope: "global",
  },
];

/** How long the second key of a sequence (G then T) may take. */
export const SEQUENCE_MS = 1500;

const MODS = ["Mod", "Alt", "Shift"] as const;

/** A chord in one spelling: modifiers in a fixed order, then the key. */
function canonical(mods: Set<string>, key: string): string {
  return [...MODS.filter((m) => mods.has(m)), key].join("+");
}

/** Shift matters for letters and named keys, not for typed symbols. */
function shiftCounts(key: string): boolean {
  return key.length > 1 || /^[a-z0-9]$/.test(key);
}

function parseChord(chord: string): string {
  const parts = chord.split("+");
  // "+" itself would be "Shift++"; none in the table, keep it simple.
  const key = parts.pop()!;
  const mods = new Set(parts);
  if (!shiftCounts(key)) mods.delete("Shift");
  return canonical(mods, key);
}

/** The chord a key press makes, spelled as `parseChord` spells it. */
export function eventChord(
  e: Pick<
    KeyboardEvent,
    "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey"
  > &
    Partial<Pick<KeyboardEvent, "code">>,
): string {
  let key = e.key === " " ? "Space" : e.key;
  // A letter on a non-Latin layout (Cyrillic, Greek): read the key's place.
  const latin = /^Key([A-Z])$/.exec(e.code ?? "");
  if (key.length === 1 && key.charCodeAt(0) > 0x7f && latin) key = latin[1]!;
  if (key.length === 1) key = key.toLowerCase();
  const mods = new Set<string>();
  if (e.metaKey || e.ctrlKey) mods.add("Mod");
  if (e.altKey) mods.add("Alt");
  if (e.shiftKey && shiftCounts(key)) mods.add("Shift");
  return canonical(mods, key);
}

export type ShortcutMatch =
  | { kind: "match"; shortcut: Shortcut }
  | { kind: "prefix"; pending: string[] }
  | { kind: "none" };

/**
 * What a key press means after `pending` (the chords of a sequence typed
 * so far): a whole shortcut, the start of a longer one, or nothing. A press
 * that does not continue the sequence is read on its own.
 */
export function matchShortcut(
  chord: string,
  pending: readonly string[] = [],
  table: readonly Shortcut[] = SHORTCUTS,
): ShortcutMatch {
  const typed = [...pending, chord];
  let prefix = false;
  for (const s of table) {
    if (s.local) continue;
    for (const alt of s.keys) {
      const seq = alt.split(" ").map(parseChord);
      if (seq.length < typed.length) continue;
      if (!typed.every((c, i) => seq[i] === c)) continue;
      if (seq.length === typed.length) return { kind: "match", shortcut: s };
      prefix = true;
    }
  }
  if (prefix) return { kind: "prefix", pending: typed };
  return pending.length ? matchShortcut(chord, [], table) : { kind: "none" };
}

const IS_MAC = typeof navigator !== "undefined" && isMac();

const KEY_LABEL: Record<string, string> = {
  Mod: IS_MAC ? "⌘" : "Ctrl",
  Shift: "⇧",
  Alt: IS_MAC ? "⌥" : "Alt",
  ArrowDown: "↓",
  ArrowUp: "↑",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
};

/**
 * How one alternative reads in the cheat sheet: a list of chords, each a
 * list of key caps, letters in capitals as on the keyboard (`"Shift+s"` ->
 * `[["⇧", "S"]]`, `"g t"` -> `[["G"], ["T"]]`).
 */
export function keyCaps(keys: string): string[][] {
  return keys
    .split(" ")
    .map((chord) =>
      chord
        .split("+")
        .map((p) => KEY_LABEL[p] ?? (p.length === 1 ? p.toUpperCase() : p)),
    );
}

export type ShortcutHandler = (e: KeyboardEvent) => boolean | void;

/**
 * Listen for the table's shortcuts on the document and call the handler of
 * the one pressed. A handler that returns `false` did not apply (nothing
 * focused to act on), so the key goes on as usual; otherwise the key's
 * default is prevented. Shortcuts stand aside while typing in a field, while
 * a dialog or menu is open, and when an element already handled the key,
 * unless the entry says otherwise.
 */
export function useShortcuts(
  handlers: Partial<Record<string, ShortcutHandler>>,
): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    let pending: string[] = [];
    let pendingAt = 0;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.key === "Dead") return;
      if (["Shift", "Meta", "Control", "Alt"].includes(e.key)) return;
      if (pending.length && Date.now() - pendingAt > SEQUENCE_MS) pending = [];
      const m = matchShortcut(eventChord(e), pending);
      pending = [];
      if (m.kind === "none") return;
      const { whileTyping = false, inDialogs = false } =
        m.kind === "match" ? m.shortcut : {};
      if (!inDialogs && (e.defaultPrevented || dialogOpen())) return;
      if (!whileTyping && isEditable(e.target)) return;
      if (m.kind === "prefix") {
        pending = m.pending;
        pendingAt = Date.now();
        return;
      }
      const handler = latest.current[m.shortcut.id];
      if (!handler) return;
      if (handler(e) !== false) e.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}
