/**
 * "Unblocked: <title>" toasts. The host's `change` event names the tasks a
 * closed blocker left unblocked (ChangeEvent.unblocked) and which blocker
 * that was. Like celebrations, only the window that closed the blocker says
 * so (every window, when an AI assistant closed it over MCP): lib/api.ts
 * marks the tasks this page closes before the request leaves, since the
 * event can arrive before the answer.
 */
import type { ChangeEvent, UnblockedTask } from "@taskbook/contracts";
import type { ID } from "@taskbook/core";

/** How long a close made here still claims the unblocks it causes. */
const CLAIM_MS = 30_000;

const closedHere = new Map<ID, number>();

/** This page is about to mark these tasks done or cancelled. */
export function markClosedHere(ids: readonly ID[]): void {
  const now = Date.now();
  for (const [id, at] of closedHere)
    if (now - at > CLAIM_MS) closedHere.delete(id);
  for (const id of ids) closedHere.set(id, now);
}

export function wasClosedHere(id: ID | null): boolean {
  if (!id) return false;
  const at = closedHere.get(id);
  return at !== undefined && Date.now() - at < CLAIM_MS;
}

/** The unblocked tasks this window should announce for a change event. */
export function unblockedToAnnounce(event: ChangeEvent): UnblockedTask[] {
  const list = event.unblocked ?? [];
  if (event.actor === "mcp") return list;
  if (event.actor !== "user") return [];
  return list.filter((u) => wasClosedHere(u.by));
}

/** How many tasks get their own toast before one more sums up the rest. */
export const UNBLOCKED_TOASTS = 3;

/**
 * The toasts for tasks just unblocked: "Unblocked: <title>" each (with the
 * task to open), and past a few one more counting the rest.
 */
export function unblockedMessages(
  tasks: readonly UnblockedTask[],
): { message: string; taskId: ID | null }[] {
  const out: { message: string; taskId: ID | null }[] = tasks
    .slice(0, UNBLOCKED_TOASTS)
    .map((u) => ({ message: `Unblocked: ${u.title}`, taskId: u.id }));
  const rest = tasks.length - UNBLOCKED_TOASTS;
  if (rest > 0)
    out.push({
      message: `${rest} more task${rest === 1 ? "" : "s"} unblocked`,
      taskId: null,
    });
  return out;
}

/** Forget every mark (tests). */
export function resetClosedHere(): void {
  closedHere.clear();
}
