import { useSyncExternalStore } from "react";

/**
 * Whether the sidebar shows icons only. The user's choice (the sidebar's
 * button, `[`, the palette) is kept in localStorage; a narrow window shows
 * icons only whatever the choice.
 */
const KEY = "taskbook_sidebar_collapsed_v1";
const NARROW = "(max-width: 760px)";

const listeners = new Set<() => void>();
let chosen = read();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The user's choice, ignoring the window width. */
export function sidebarCollapsed(): boolean {
  return chosen;
}

/** Tests: forget the cached window-width query. */
export function resetSidebarQuery(): void {
  narrowList = undefined;
}

export function setSidebarCollapsed(next: boolean): void {
  if (next === chosen) return;
  chosen = next;
  try {
    localStorage.setItem(KEY, next ? "1" : "0");
  } catch {
    // Storage blocked: the choice holds for this page.
  }
  for (const fn of listeners) fn();
}

export function toggleSidebar(): void {
  setSidebarCollapsed(!chosen);
}

// Held here: a MediaQueryList nobody references can be collected along
// with its change listener. jsdom has no matchMedia (tests stub it per test,
// so the list is not cached when there is none).
let narrowList: MediaQueryList | undefined;
function narrowQuery(): MediaQueryList | undefined {
  if (typeof window.matchMedia !== "function") return undefined;
  narrowList ??= window.matchMedia(NARROW);
  return narrowList;
}

function subscribeNarrow(fn: () => void): () => void {
  const q = narrowQuery();
  q?.addEventListener?.("change", fn);
  return () => q?.removeEventListener?.("change", fn);
}

/**
 * `collapsed`: icons only, by choice or because the window is narrow.
 * `forced`: narrow, so expanding is not offered.
 */
export function useSidebar(): { collapsed: boolean; forced: boolean } {
  const choice = useSyncExternalStore(subscribe, sidebarCollapsed);
  const forced = useSyncExternalStore(
    subscribeNarrow,
    () => narrowQuery()?.matches ?? false,
  );
  return { collapsed: choice || forced, forced };
}
