import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { lingering } from "../lib/lingering";

// A fixed clock (Monday 14 December 2026, 11:00 in Warsaw) for dates only;
// timers stay real so user-event and waitFor work as usual.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T10:00:00Z") });
});

afterEach(() => {
  cleanup();
  lingering.reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});
