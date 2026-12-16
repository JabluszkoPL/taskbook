/**
 * Which achievement banner shows, outside React.
 *
 * The host sends the badges a change unlocked on its `change` event
 * (`achievements`). They are announced in the window that made the
 * completion (every window, for one by an AI assistant over MCP), one after
 * another. A hidden window keeps them until it is shown again, so nothing
 * earned goes by unseen. The Achievements page can replay one (`preview`).
 */
import { useSyncExternalStore } from "react";
import type { ChangeEvent } from "@taskbook/contracts";
import { achievementById, type AchievementDef } from "@taskbook/core";
import { celebrate } from "./celebrate";

export interface Announcement {
  id: number;
  achievement: AchievementDef;
  preview: boolean;
}

let current: Announcement | null = null;
let queue: Omit<Announcement, "id">[] = [];
let lastId = 0;
const listeners = new Set<() => void>();

function set(next: Announcement | null): void {
  current = next;
  for (const l of [...listeners]) l();
}

function visible(): boolean {
  return (
    typeof document === "undefined" || document.visibilityState === "visible"
  );
}

function advance(): void {
  if (current || !visible()) return;
  const next = queue[0];
  if (!next) return;
  queue = queue.slice(1);
  lastId += 1;
  set({ id: lastId, ...next });
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", advance);
}

export const achievements = {
  /** A live `change` event: queue what it unlocked, if it is ours to show. */
  observe(event: ChangeEvent): void {
    const unlocks = event.achievements;
    if (!unlocks?.length) return;
    if (event.actor !== "mcp" && !celebrate.completedHereRecently()) return;
    for (const u of unlocks) {
      const def = achievementById(u.id);
      if (def) queue.push({ achievement: def, preview: false });
    }
    advance();
  },

  /** Show one badge's banner now (the Achievements page), ahead of the queue. */
  preview(id: string): void {
    const def = achievementById(id);
    if (!def) return;
    queue = [
      { achievement: def, preview: true },
      ...queue.filter((q) => !q.preview),
    ];
    if (current?.preview) set(null);
    advance();
  },

  /** The banner with this id is over; the next one, if any, follows. */
  finish(id: number): void {
    if (current?.id !== id) return;
    set(null);
    advance();
  },

  current(): Announcement | null {
    return current;
  },

  /** Tests: drop everything. */
  reset(): void {
    queue = [];
    set(null);
  },
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The banner showing now, or null. */
export function useAnnouncement(): Announcement | null {
  return useSyncExternalStore(subscribe, achievements.current, () => null);
}
