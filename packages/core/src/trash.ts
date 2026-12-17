/**
 * The trash: deleting a task moves it there (with its subtasks) instead of
 * deleting it. It can be restored for {@link TRASH_DAYS} days; after that
 * the host deletes it for good.
 */
import type { Instant } from "./types";

/** How long a task stays in the trash before it is deleted for good. */
export const TRASH_DAYS = 30;

const DAY_MS = 86_400_000;

/**
 * Tasks moved to the trash before this instant are due to be deleted for
 * good at `now`.
 */
export function trashCutoff(now: Date): Instant {
  return new Date(now.getTime() - TRASH_DAYS * DAY_MS).toISOString();
}

/**
 * Whole days left before a task trashed at `deletedAt` is deleted for good,
 * counted up (a few hours left is 1 day); 0 once it is due.
 */
export function trashDaysLeft(deletedAt: Instant, now: Date): number {
  const end = Date.parse(deletedAt) + TRASH_DAYS * DAY_MS;
  const left = end - now.getTime();
  return left <= 0 ? 0 : Math.ceil(left / DAY_MS);
}
