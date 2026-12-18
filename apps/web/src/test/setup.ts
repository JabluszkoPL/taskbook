import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { achievements } from "../lib/achievements";
import { celebrate } from "../lib/celebrate";
import { resetCelebrationSound } from "../lib/celebrationSound";
import { doneSound } from "../lib/doneSound";
import { lingering } from "../lib/lingering";
import { resetSidebarQuery, setSidebarCollapsed } from "../lib/sidebar";
import { undoStack } from "../lib/undo";

// jsdom has no canvas: its getContext answers null and logs "Not
// implemented" on every call. Answer null quietly, so a celebration scene
// skips painting (as it must) and the test output stays readable.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext;

// A fixed clock (Monday 14 December 2026, 11:00 in Warsaw) for dates only;
// timers stay real so user-event and waitFor work as usual.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T10:00:00Z") });
});

afterEach(() => {
  cleanup();
  lingering.reset();
  celebrate.reset();
  achievements.reset();
  undoStack.reset();
  resetCelebrationSound();
  doneSound.reset();
  setSidebarCollapsed(false);
  resetSidebarQuery();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});
