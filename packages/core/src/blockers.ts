/**
 * "Blocked by" links between tasks (see {@link BlockerLink}): the rules a
 * new link must pass, and what "blocked" means. Pure: the store hands in the
 * links it has and the titles to name in a message.
 */
import type { ID, TaskRef, TaskStatus } from "./types";
import { isClosed } from "./types";

/** A link as the rules see it: `taskId` waits for `blockedById`. */
export interface BlockerEdge {
  taskId: ID;
  blockedById: ID;
}

/**
 * The chain of blocked-by links from `from` to `to` (both included), or null
 * when `from` does not (directly or through others) wait for `to`.
 */
export function blockerPath(
  links: readonly BlockerEdge[],
  from: ID,
  to: ID,
): ID[] | null {
  const next = new Map<ID, ID[]>();
  for (const l of links) {
    const list = next.get(l.taskId);
    if (list) list.push(l.blockedById);
    else next.set(l.taskId, [l.blockedById]);
  }
  // Breadth first, so the loop named in a message is the shortest one.
  const cameFrom = new Map<ID, ID | null>([[from, null]]);
  const queue: ID[] = [from];
  while (queue.length) {
    const id = queue.shift()!;
    if (id === to) {
      const path: ID[] = [];
      for (let at: ID | null = id; at !== null; at = cameFrom.get(at) ?? null)
        path.unshift(at);
      return path;
    }
    for (const n of next.get(id) ?? []) {
      if (cameFrom.has(n)) continue;
      cameFrom.set(n, id);
      queue.push(n);
    }
  }
  return null;
}

/**
 * The loop that linking `taskId` as blocked by `blockedById` would close,
 * from `taskId` round to `taskId` again, or null when there is none. A task
 * linked to itself is the shortest loop: `[id, id]`.
 */
export function findBlockerCycle(
  links: readonly BlockerEdge[],
  taskId: ID,
  blockedById: ID,
): ID[] | null {
  if (taskId === blockedById) return [taskId, taskId];
  const back = blockerPath(links, blockedById, taskId);
  return back ? [taskId, ...back] : null;
}

const quote = (s: string) => `"${s}"`;

/**
 * Why `taskId` can't be blocked by `blockedById`, as a sentence for the
 * person or model asking, or null when the link is fine. An existing link
 * is fine (adding it again changes nothing).
 */
export function blockerProblem(
  links: readonly BlockerEdge[],
  taskId: ID,
  blockedById: ID,
  titleOf: (id: ID) => string,
): string | null {
  if (taskId === blockedById) return "A task can't block itself.";
  if (links.some((l) => l.taskId === taskId && l.blockedById === blockedById))
    return null;
  const loop = findBlockerCycle(links, taskId, blockedById);
  if (!loop) return null;
  const names = loop.map((id) => quote(titleOf(id)));
  return `That would make a loop: ${names.join(" waits for ")}. Remove one of those links first.`;
}

/** The blockers still open (not done or cancelled). */
export function openBlockers<T extends { status: TaskStatus }>(
  blockers: readonly T[],
): T[] {
  return blockers.filter((b) => !isClosed(b.status));
}

/** Whether a task with these blockers is blocked: one of them is open. */
export function isBlocked(
  blockers: readonly { status: TaskStatus }[],
): boolean {
  return blockers.some((b) => !isClosed(b.status));
}

/**
 * "Blocked by "A"", "Blocked by "A" and "B"", "Blocked by "A", "B" and 2
 * more": names the (open) blockers, for a tooltip.
 */
export function blockedByText(
  blockers: readonly Pick<TaskRef, "title">[],
  max = 3,
): string {
  const names = blockers.map((b) => quote(b.title));
  if (names.length === 0) return "Not blocked";
  if (names.length === 1) return `Blocked by ${names[0]}`;
  if (names.length <= max)
    return `Blocked by ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Blocked by ${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}
