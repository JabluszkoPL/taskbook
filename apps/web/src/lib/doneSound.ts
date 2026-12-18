/**
 * The short sound when a task is marked done in this window. lib/api.ts
 * plays it as a completing request leaves (the checkbox, the task panel,
 * row menus, keys, bulk, Mini Today); a completion that only arrives over
 * SSE (another window, the AI assistant over MCP) never comes through
 * there, so it stays silent. Reopening is not a completion.
 *
 * The setting (`doneTasks.sound`) reaches this module from
 * lib/appData.tsx, so api.ts needs no React. The sounds themselves are in
 * lib/celebrationSound.ts.
 */
import { DONE_SOUNDS, playDoneSound, type DoneSound } from "./celebrationSound";

/**
 * A done sound picked at random, never `last` again. Pure, for tests:
 * `random` answers in [0, 1) like Math.random.
 */
export function pickDoneSound(
  last: DoneSound | null,
  random: () => number = Math.random,
): DoneSound {
  const choices = DONE_SOUNDS.filter((s) => s !== last);
  const i = Math.floor(random() * choices.length);
  return choices[Math.min(Math.max(i, 0), choices.length - 1)]!;
}

/** Off until the settings arrive: nothing completes before that. */
let enabled = false;
let last: DoneSound | null = null;

export const doneSound = {
  /** The `doneTasks.sound` setting, as the bootstrap last said. */
  configure(on: boolean): void {
    enabled = on;
  },

  /** A task is being marked done here: play a sound, if the setting says so. */
  completed(): void {
    if (enabled) this.preview();
  },

  /** Play one whatever the setting (Settings' "Play" button). */
  preview(): void {
    last = pickDoneSound(last);
    this.play(last);
  },

  /** The audio itself; app tests spy on it (jsdom has no Web Audio). */
  play(name: DoneSound): void {
    playDoneSound(name);
  },

  /** Tests: the setting off and no sound played yet. */
  reset(): void {
    enabled = false;
    last = null;
  },
};
