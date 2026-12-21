/**
 * When to celebrate. The host counts the tasks the user (or their AI
 * assistant, over MCP) finished today (bootstrap `doneToday`); every Nth one
 * (settings `celebrations.every`, 3 by default) earns a full-window
 * celebration in the window that made the completion (every open window, for
 * the MCP), and nowhere else.
 *
 * Two things must meet: the count crosses a multiple of N between two
 * bootstrap answers, and a completion was seen in the last seconds (the
 * mark): one this window sent (set by lib/api.ts before its request
 * leaves), or one an AI assistant made over MCP (set when the host's
 * `change` event names it, so every open window joins in). So a first load,
 * a restore or another window's click never start one here.
 *
 * Settings can preview the variants. A preview is only a demonstration: an
 * earned celebration replaces it, and each preview of "Play all" starts
 * with the sound setting of that moment.
 *
 * This is only the trigger and what is playing; the scene and the sound
 * belong to components/celebration and lib/celebrationSound.ts. It must not
 * import lib/api.ts, which imports this.
 */
import { useSyncExternalStore } from "react";
import type {
  CelebrationSettings,
  CelebrationVolume,
  IsoDate,
} from "@taskbook/core";

/** The step of the previews' counts (5, 10, 15, 20: each its own cheer). */
export const PREVIEW_STEP = 5;

/** How long a local completion may wait for the count that proves it. */
export const MARK_MS = 10_000;

export const CELEBRATION_VARIANTS = [
  "cannons",
  "stage",
  "loot",
  "fireworks",
] as const;

export type CelebrationVariant = (typeof CELEBRATION_VARIANTS)[number];

export const VARIANT_LABEL: Record<CelebrationVariant, string> = {
  cannons: "Confetti cannons",
  stage: "Stage clear",
  loot: "Loot drop",
  fireworks: "Fireworks finale",
};

/** The host's day and its count, from the same bootstrap answer. */
export interface DoneToday {
  day: IsoDate;
  count: number;
}

export interface Celebration {
  /** New for every start: the host keys its scene on it. */
  id: number;
  variant: CelebrationVariant;
  /** Tasks done today, as the banner says it. */
  count: number;
  /** Started from Settings, not earned. */
  preview: boolean;
  sound: boolean;
  volume: CelebrationVolume;
}

/** A usable step from the setting: a whole number, at least 1. */
function stepOf(every: number): number {
  return Number.isFinite(every) ? Math.max(1, Math.floor(every)) : 1;
}

/**
 * The highest multiple of `every` the count passed between two answers, or
 * null: on the first answer, without a crossing and when the count went
 * down. A new day starts from 0, whatever the day before reached. Pure, for
 * tests.
 */
export function milestoneCrossed(
  prev: DoneToday | null,
  next: DoneToday,
  every: number,
): number | null {
  if (!prev) return null;
  const step = stepOf(every);
  const before = prev.day === next.day ? Math.floor(prev.count / step) : 0;
  const after = Math.floor(next.count / step);
  return after > before ? after * step : null;
}

/**
 * Which variant a milestone gets: they rotate through the day, and the day
 * of the month shifts where the rotation starts. Pure, for tests.
 */
export function variantFor(
  day: IsoDate,
  milestone: number,
  every: number,
): CelebrationVariant {
  const dayOfMonth = Number(day.slice(8, 10)) || 0;
  const step = Math.max(0, Math.floor(milestone / stepOf(every)));
  const n = CELEBRATION_VARIANTS.length;
  return CELEBRATION_VARIANTS[(dayOfMonth + step) % n]!;
}

/** The banner's cheer: it grows with the day's count. */
export function tierWord(count: number): string {
  if (count >= 25) return "Legendary";
  if (count >= 20) return "Unstoppable";
  if (count >= 15) return "Awesome";
  if (count >= 10) return "Great";
  return "Nice";
}

type Pending = Omit<Celebration, "id">;

/** A preview waiting its turn; sound and volume are read when it starts. */
type Queued = Pick<Celebration, "variant" | "count">;

type SoundSettings = Pick<CelebrationSettings, "sound" | "volume">;

const NO_SOUND: SoundSettings = { sound: false, volume: "medium" };

interface Mark {
  at: number;
}

let current: Celebration | null = null;
/** Previews still to play after the current one (Play all). */
let queue: Queued[] = [];
/** The sound settings as last heard, for the previews in the queue. */
let latest: SoundSettings = NO_SOUND;
let prev: DoneToday | null = null;
/** Completions this window sent (or saw from the MCP) not yet celebrated. */
let marks: Mark[] = [];
let lastId = 0;
/** When this window last sent a completion (achievements look at it). */
let lastLocalAt = Number.NEGATIVE_INFINITY;
const listeners = new Set<() => void>();

function set(next: Celebration | null): void {
  if (next === current) return;
  current = next;
  for (const l of [...listeners]) l();
}

function start(p: Pending): void {
  lastId += 1;
  set({ id: lastId, ...p });
}

function hear(settings: CelebrationSettings): void {
  latest = { sound: settings.sound, volume: settings.volume };
}

/** Drop the marks that waited too long; true when one is left. */
function freshMark(): boolean {
  const now = performance.now();
  marks = marks.filter((m) => now - m.at <= MARK_MS);
  return marks.length > 0;
}

function visible(): boolean {
  return (
    typeof document === "undefined" || document.visibilityState === "visible"
  );
}

export const celebrate = {
  /**
   * This window is about to ask the host to mark tasks done. Call it before
   * the request leaves: the host's `change` event, and the bootstrap it
   * brings, can beat the answer. Returns an undo for a request that failed.
   * The mark lasts MARK_MS and survives a count that crosses nothing, so
   * the 4th and 5th task ticked in a row still celebrate.
   */
  markLocalCompletion(): () => void {
    // Old marks go here too: a count that never crosses would keep them.
    freshMark();
    const mark: Mark = { at: performance.now() };
    lastLocalAt = mark.at;
    marks = [...marks, mark];
    return () => {
      marks = marks.filter((m) => m !== mark);
    };
  },

  /**
   * A bootstrap answer arrived (or the settings changed). Always remembers
   * the count and the sound settings; starts a celebration only for a
   * crossing this window caused, with celebrations on, the window visible
   * and no earned celebration playing. A preview gives way, and the rest
   * of "Play all" with it.
   */
  observe(next: DoneToday, settings: CelebrationSettings): void {
    // Before the early return: a settings change brings the same count.
    hear(settings);
    const before = prev;
    // The same answer again (StrictMode runs effects twice): nothing new.
    if (before && before.day === next.day && before.count === next.count)
      return;
    prev = { day: next.day, count: next.count };
    const milestone = milestoneCrossed(before, next, settings.every);
    if (milestone === null) return;
    if (!freshMark()) return;
    if (!settings.enabled || !visible()) return;
    if (current && !current.preview) return;
    marks = [];
    queue = [];
    start({
      variant: variantFor(next.day, milestone, settings.every),
      count: next.count,
      preview: false,
      sound: settings.sound,
      volume: settings.volume,
    });
  },

  /**
   * Settings: show one variant now, whether celebrations are on or not,
   * with the sound setting as it is. Replaces whatever is playing.
   */
  preview(
    variant: CelebrationVariant,
    settings: CelebrationSettings,
    count: number = PREVIEW_STEP,
  ): void {
    hear(settings);
    queue = [];
    start({
      variant,
      count,
      preview: true,
      sound: settings.sound,
      volume: settings.volume,
    });
  },

  /**
   * Settings: every variant, one after another (`finish` starts the next).
   * The counts climb 5, 10, 15, 20, so each banner shows its own cheer.
   * Each one starts with the sound setting of its moment, so turning Sound
   * off while they play silences the ones still to come.
   */
  previewAll(settings: CelebrationSettings): void {
    hear(settings);
    const [first, ...rest] = CELEBRATION_VARIANTS.map((variant, i): Queued => ({
      variant,
      count: (i + 1) * PREVIEW_STEP,
    }));
    queue = rest;
    start({ ...first!, preview: true, ...latest });
  },

  /**
   * The scene with this id ended or was cancelled. An id that is no longer
   * playing is ignored (a replaced preview unmounting late).
   */
  finish(id: number): void {
    if (!current || current.id !== id) return;
    const next = queue[0];
    if (next) {
      queue = queue.slice(1);
      start({ ...next, preview: true, ...latest });
    } else {
      set(null);
    }
  },

  /** End whatever is playing and drop the queue. */
  stop(): void {
    queue = [];
    set(null);
  },

  /** What is playing now, outside React. */
  current(): Celebration | null {
    return current;
  },

  /**
   * Whether this window sent a completion in the last MARK_MS. Unlike the
   * marks, a celebration does not use it up: achievements earned by the
   * same click announce here too.
   */
  completedHereRecently(): boolean {
    return performance.now() - lastLocalAt <= MARK_MS;
  },

  /** Tests: drop everything, the last count and the mark included. */
  reset(): void {
    lastLocalAt = Number.NEGATIVE_INFINITY;
    queue = [];
    marks = [];
    prev = null;
    latest = NO_SOUND;
    set(null);
  },
};

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The celebration to show, or null. */
export function useCelebration(): Celebration | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  );
}
