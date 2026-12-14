/**
 * The desktop app's decisions, kept free of Electron so they can be tested:
 * what to do with the login item, where a notification click goes, what the
 * menu-bar item says, which URL quick add opens, and where the window goes
 * when it is restored. main.ts only carries these out.
 */
import type { Notification, Settings } from "@taskbook/core";

/* ------------------------------ open at login ----------------------------- */

export type LoginItemAction =
  | { kind: "set"; openAtLogin: boolean }
  | { kind: "skip"; reason: "unchanged" | "not-packaged" | "disabled" };

/**
 * Bring the macOS login item in line with the `openAtLogin` setting. Only a
 * packaged app is registered: in development the executable is the bare
 * Electron binary, which must never start at login. `disabled` is an
 * environment override (TASKBOOK_LOGIN_ITEM=off) for test runs.
 */
export function loginItemAction(input: {
  settings: Pick<Settings, "openAtLogin">;
  /**
   * What macOS reports now (`app.getLoginItemSettings().openAtLogin`). A
   * function, so nothing asks macOS when the answer is "skip" anyway.
   */
  current: () => boolean;
  packaged: boolean;
  disabled?: boolean;
}): LoginItemAction {
  if (input.disabled) return { kind: "skip", reason: "disabled" };
  if (!input.packaged) return { kind: "skip", reason: "not-packaged" };
  const wanted = input.settings.openAtLogin === true;
  if (wanted === input.current()) return { kind: "skip", reason: "unchanged" };
  return { kind: "set", openAtLogin: wanted };
}

/* --------------------------- notification clicks -------------------------- */

export type NotificationClick =
  { kind: "task"; taskId: string } | { kind: "window" };

/** A task's notification opens the task; a digest just brings the window up. */
export function notificationClick(
  n: Pick<Notification, "taskId">,
): NotificationClick {
  return n.taskId ? { kind: "task", taskId: n.taskId } : { kind: "window" };
}

export type WindowPhase = "none" | "loading" | "ready";

export interface OpenTaskPlan {
  /** Make a window first (there is none). */
  create: boolean;
  /**
   * The page is not listening yet, so the host's `open_task` SSE event would
   * be lost: remember the task and broadcast it again once the page is up.
   */
  replayWhenLoaded: boolean;
}

/** What `onOpenTask` must do, given the window's state. */
export function planOpenTask(phase: WindowPhase): OpenTaskPlan {
  switch (phase) {
    case "ready":
      return { create: false, replayWhenLoaded: false };
    case "loading":
      return { create: false, replayWhenLoaded: true };
    case "none":
      return { create: true, replayWhenLoaded: true };
  }
}

/* -------------------------------- tray label ------------------------------ */

export interface TrayLabel {
  /** Next to the menu-bar icon; empty when nothing is due. */
  title: string;
  tooltip: string;
  /** The disabled summary line at the top of the menu. */
  summary: string;
}

export function trayLabel(counts: {
  overdue: number;
  dueToday: number;
}): TrayLabel {
  const overdue = Math.max(0, counts.overdue);
  const dueToday = Math.max(0, counts.dueToday);
  const parts: string[] = [];
  if (dueToday > 0) parts.push(`${dueToday} due today`);
  if (overdue > 0) parts.push(`${overdue} overdue`);
  const text = parts.length > 0 ? parts.join(", ") : "nothing due today";
  const total = overdue + dueToday;
  return {
    title: total > 0 ? String(total) : "",
    tooltip: `Taskbook - ${text}`,
    summary: `Today: ${text}`,
  };
}

/* --------------------------------- URLs ----------------------------------- */

/** The app's root with `?quickadd=1`, which the web app opens quick add for. */
export function quickAddUrl(base: string): string {
  const url = new URL("/", base);
  url.searchParams.set("quickadd", "1");
  return url.toString();
}

/** Same origin as one of `allowed` (the host or the dev server). */
export function isAppUrl(url: string, allowed: readonly string[]): boolean {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return false;
  }
  return allowed.some((a) => {
    try {
      return new URL(a).origin === origin;
    } catch {
      return false;
    }
  });
}

/** Links the app may hand to the default browser. */
export function isExternalWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return (
      protocol === "https:" || protocol === "http:" || protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

/* ------------------------------ window bounds ----------------------------- */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  bounds: Rect;
  maximized: boolean;
}

export const DEFAULT_WINDOW = { width: 1280, height: 840 };
export const MIN_WINDOW = { width: 820, height: 560 };

function isRect(v: unknown): v is Rect {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return ["x", "y", "width", "height"].every(
    (k) => typeof r[k] === "number" && Number.isFinite(r[k]),
  );
}

function overlap(a: Rect, b: Rect): { w: number; h: number } {
  return {
    w: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    h: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

/**
 * Where to open the window: the saved bounds when enough of them (the title
 * strip) is still on a connected display, shrunk to fit it; otherwise the
 * default size, centred by Electron (no x/y).
 */
export function restoreWindow(
  saved: unknown,
  workAreas: readonly Rect[],
): {
  bounds: Partial<Rect> & { width: number; height: number };
  maximized: boolean;
} {
  const fallback = { bounds: { ...DEFAULT_WINDOW }, maximized: false };
  if (typeof saved !== "object" || saved === null) return fallback;
  const s = saved as Record<string, unknown>;
  if (!isRect(s.bounds)) return fallback;
  const maximized = s.maximized === true;
  const b = s.bounds;
  const area = workAreas.find((a) => {
    const o = overlap(b, a);
    return o.w >= 100 && o.h >= 40;
  });
  if (!area) return { bounds: { ...DEFAULT_WINDOW }, maximized };
  const width = Math.round(
    Math.min(Math.max(b.width, MIN_WINDOW.width), area.width),
  );
  const height = Math.round(
    Math.min(Math.max(b.height, MIN_WINDOW.height), area.height),
  );
  const x = Math.round(
    Math.min(Math.max(b.x, area.x), area.x + area.width - width),
  );
  const y = Math.round(
    Math.min(Math.max(b.y, area.y), area.y + area.height - height),
  );
  return { bounds: { x, y, width, height }, maximized };
}
