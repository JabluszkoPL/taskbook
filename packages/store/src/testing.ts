/**
 * Test helpers: an in-memory store with a settable clock and predictable
 * ids (a per-instance prefix and a counter). Used by this package's tests and by @taskbook/mcp and @taskbook/host.
 */
import { openNodeDatabase } from "./node";
import { Store } from "./store";

export interface TestStore {
  store: Store;
  /** Set the clock (ISO instant). */
  setNow(iso: string): void;
}

/** Default "now": Monday 2026-12-14, 10:00 in Warsaw. */
export const TEST_NOW = "2026-12-14T09:00:00.000Z";

export function makeTestStore(now = TEST_NOW, path = ":memory:"): TestStore {
  let current = new Date(now);
  let n = 0;
  // A per-instance prefix keeps ids unique when a test reopens a file.
  const prefix = Math.random().toString(36).slice(2, 6);
  const store = new Store(openNodeDatabase(path), {
    now: () => current,
    newId: () => `${prefix}${String(++n).padStart(4, "0")}`,
  });
  return {
    store,
    setNow(iso) {
      current = new Date(iso);
    },
  };
}
