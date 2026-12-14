/**
 * Remembering where the window was: `<userData>/window-state.json`.
 * Best effort; a missing or broken file means the default size.
 */
import type { BrowserWindow } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import type { WindowState } from "./logic";

export function readWindowState(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null; // First run or a broken file: defaults.
  }
}

export function writeWindowState(file: string, window: BrowserWindow): void {
  if (window.isDestroyed()) return;
  const state: WindowState = {
    bounds: window.getNormalBounds(),
    maximized: window.isMaximized(),
  };
  try {
    writeFileSync(file, JSON.stringify(state));
  } catch {
    // Best effort: losing the position is not worth an error.
  }
}

/** Save on move / resize (debounced) and when the window closes or hides. */
export function trackWindowState(file: string, window: BrowserWindow): void {
  let timer: NodeJS.Timeout | null = null;
  const later = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => writeWindowState(file, window), 400);
  };
  for (const e of ["resize", "move", "maximize", "unmaximize"] as const) {
    window.on(e as "resize", later);
  }
  window.on("close", () => {
    if (timer) clearTimeout(timer);
    writeWindowState(file, window);
  });
}
