/**
 * Checklists: reusable lists of subtasks. Validation of their items, and
 * which items applying one to a task adds (titles the task already has as
 * subtasks are skipped).
 */
import { normName } from "./match";
import type { Checklist, ChecklistItem } from "./types";

export const CHECKLIST_LIMITS = {
  name: 200,
  items: 200,
  title: 1000,
  notes: 100_000,
} as const;

/** A checklist or item title as stored: single-spaced and trimmed. */
export function cleanChecklistText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Items as stored, or a message saying what is wrong. Titles are trimmed and
 * single-spaced and may not be empty; empty notes are left out.
 */
export function parseChecklistItems(
  value: unknown,
): { items: ChecklistItem[] } | { error: string } {
  if (!Array.isArray(value)) return { error: "items must be a list." };
  if (value.length > CHECKLIST_LIMITS.items)
    return {
      error: `A checklist holds at most ${CHECKLIST_LIMITS.items} items.`,
    };
  const items: ChecklistItem[] = [];
  for (let i = 0; i < value.length; i++) {
    const raw = value[i] as Record<string, unknown> | null;
    if (typeof raw !== "object" || raw === null)
      return { error: `items[${i}] must be an object with a title.` };
    if (typeof raw.title !== "string")
      return { error: `items[${i}].title must be text.` };
    const title = cleanChecklistText(raw.title);
    if (!title) return { error: `items[${i}] needs a title.` };
    if (title.length > CHECKLIST_LIMITS.title)
      return { error: `items[${i}].title is too long.` };
    if (raw.notes !== undefined && typeof raw.notes !== "string")
      return { error: `items[${i}].notes must be text.` };
    const notes = typeof raw.notes === "string" ? raw.notes.trim() : "";
    if (notes.length > CHECKLIST_LIMITS.notes)
      return { error: `items[${i}].notes are too long.` };
    items.push(notes ? { title, notes } : { title });
  }
  return { items };
}

/**
 * What applying a checklist adds under a task that already has subtasks
 * titled `existing`: every item whose title (ignoring case and spacing) is
 * not there yet, once. The rest are reported as skipped, by title.
 */
export function planChecklist(
  items: readonly ChecklistItem[],
  existing: readonly string[],
): { add: ChecklistItem[]; skipped: string[] } {
  const seen = new Set(existing.map(normName));
  const add: ChecklistItem[] = [];
  const skipped: string[] = [];
  for (const item of items) {
    const key = normName(item.title);
    if (seen.has(key)) {
      skipped.push(item.title);
      continue;
    }
    seen.add(key);
    add.push(item);
  }
  return { add, skipped };
}

/** The generic example seeded once into a new database. Safe to delete. */
export const RELEASE_CHECKLIST: Omit<
  Checklist,
  "id" | "createdAt" | "updatedAt"
> = {
  name: "Release checklist",
  items: [
    { title: "Smoke test" },
    { title: "Update changelog" },
    { title: "Tag build" },
    { title: "Announce release" },
  ],
};
