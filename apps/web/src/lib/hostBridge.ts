/**
 * The Electron host, as seen from the page.
 *
 * The Mac app's preload script exposes `window.taskbook`; in a browser tab it
 * is undefined and every caller falls back to plain web behaviour. Keeping
 * the detection in one typed place means the rest of the app never reaches
 * for `window.taskbook` itself, and an older or newer desktop build that lacks
 * a method degrades instead of throwing.
 */
export interface TaskbookHost {
  isDesktop: true;
  /** The desktop app's version. */
  version?: string;
  /** e.g. "darwin" (not sent by every build). */
  platform?: string;
  /** Register (or remove) the app as a login item; resolves to the new state. */
  setOpenAtLogin?(on: boolean): Promise<boolean> | boolean | void;
  /** The in-app update (desktop builds from 0.1.3). */
  update?: HostUpdate;
  /** The menu-bar popover (Mini Today, `/mini`); main ignores other windows. */
  mini?: HostMini;
}

export interface HostMini {
  /** Close the popover (Esc). */
  hide(): Promise<void> | void;
  /** Pop the menu-bar item's menu at the pointer (the "..." button). */
  showMenu(): Promise<void> | void;
  /** Close the popover and bring up the main window. */
  openApp?(): Promise<void> | void;
}

/** The bridge's popover half, when this desktop build has it. */
export function hostMini(): HostMini | null {
  const mini = hostBridge()?.mini;
  return mini && typeof mini.hide === "function" ? mini : null;
}

/**
 * The desktop app's update, as the sidebar's update button sees it (the
 * desktop's updates.ts UpdateView): nothing to do, a newer version to get
 * (`install` false means it can only open in the browser), downloading,
 * downloaded and waiting for a restart, restarting, or failed.
 */
export type UpdateView =
  | { kind: "none" }
  | { kind: "available"; version: string; install: boolean }
  | { kind: "downloading"; version: string; progress: number | null }
  | { kind: "ready"; version: string }
  | { kind: "installing"; version: string }
  | { kind: "failed"; version: string; message: string };

export interface HostUpdate {
  view(): Promise<unknown>;
  /** Check GitHub now; resolves to an UpdateCheckResult (desktop builds from 0.1.13). */
  check?(): Promise<unknown>;
  /** Called with each new view; returns the unsubscribe. */
  onChange(listener: (view: unknown) => void): () => void;
  start(): Promise<void>;
  restart(): Promise<void>;
  openInBrowser(): Promise<void>;
}

const NONE: UpdateView = { kind: "none" };

/**
 * Check what the desktop sent: anything unexpected (an older or newer build
 * with another shape) reads as "nothing to show" rather than a broken button.
 */
export function parseUpdateView(raw: unknown): UpdateView {
  if (typeof raw !== "object" || raw === null) return NONE;
  const v = raw as Record<string, unknown>;
  const version = typeof v.version === "string" ? v.version : null;
  if (!version) return NONE;
  switch (v.kind) {
    case "available":
      return { kind: "available", version, install: v.install === true };
    case "downloading": {
      const p = v.progress;
      const progress =
        typeof p === "number" && Number.isFinite(p)
          ? Math.min(1, Math.max(0, p))
          : null;
      return { kind: "downloading", version, progress };
    }
    case "ready":
    case "installing":
      return { kind: v.kind, version };
    case "failed":
      return {
        kind: "failed",
        version,
        message:
          typeof v.message === "string" && v.message
            ? v.message
            : "The update could not be downloaded.",
      };
    default:
      return NONE;
  }
}

/**
 * What a "Check for updates" found (the desktop's updates.ts
 * UpdateCheckResult): up to date, a newer version (then offered through
 * UpdateView), a failed check, or no update checks in this build.
 */
export type UpdateCheckResult =
  | { kind: "current"; version: string; note: string | null }
  | { kind: "newer"; version: string }
  | { kind: "error"; message: string }
  | { kind: "off" };

/** Check what the desktop answered; anything unexpected reads as a failed check. */
export function parseUpdateCheck(raw: unknown): UpdateCheckResult {
  const failed: UpdateCheckResult = {
    kind: "error",
    message: "The check did not answer as expected.",
  };
  if (typeof raw !== "object" || raw === null) return failed;
  const v = raw as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" && x ? x : null);
  switch (v.kind) {
    case "current": {
      const version = str(v.version);
      return version ? { kind: "current", version, note: str(v.note) } : failed;
    }
    case "newer": {
      const version = str(v.version);
      return version ? { kind: "newer", version } : failed;
    }
    case "error":
      return {
        kind: "error",
        message: str(v.message) ?? "Something went wrong.",
      };
    case "off":
      return { kind: "off" };
    default:
      return failed;
  }
}

/** The bridge's update half, when this desktop build has it. */
export function hostUpdate(): HostUpdate | null {
  const update = hostBridge()?.update;
  return update && typeof update.view === "function" ? update : null;
}

/*
 * Cancelable window events the desktop app dispatches (its menus and
 * `taskbook://` links, docs/URL-SCHEME.md); the page does the work and calls
 * `preventDefault()` to say it did, else the desktop loads a URL that does the
 * same at start (`/?quickadd=1&text=`, `/?search=`, the path).
 */
/** Open quick add; `detail.text` (optional) prefills the line. */
export const QUICK_ADD_EVENT = "taskbook:quick-add";
/** Open the command palette with `detail.query`. */
export const SEARCH_EVENT = "taskbook:search";
/** Go to the app path `detail.path` (like "/"). */
export const NAVIGATE_EVENT = "taskbook:navigate";

/** A string field of a host event's `detail`, or "" when there is none. */
export function eventDetail(event: Event, key: string): string {
  const detail = (event as CustomEvent<unknown>).detail;
  if (typeof detail !== "object" || detail === null) return "";
  const value = (detail as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

/** An in-app path to go to: "/..." but never "//host", which leaves the app. */
export function appPath(path: string): string | null {
  return /^\/(?![/\\])/.test(path) ? path : null;
}

declare global {
  interface Window {
    taskbook?: TaskbookHost;
  }
}

export function hostBridge(): TaskbookHost | null {
  if (typeof window === "undefined") return null;
  const host = window.taskbook;
  return host && typeof host === "object" && host.isDesktop ? host : null;
}

export function isDesktop(): boolean {
  return hostBridge() !== null;
}

/**
 * Tell the desktop app about the open-at-login choice. Resolves to the state
 * the OS now has (the desktop's answer), or null when there is no desktop app
 * or it failed.
 */
export async function setOpenAtLogin(on: boolean): Promise<boolean | null> {
  const host = hostBridge();
  if (!host?.setOpenAtLogin) return null;
  try {
    const result = await host.setOpenAtLogin(on);
    return typeof result === "boolean" ? result : on;
  } catch {
    return null;
  }
}

/**
 * Record the host on <html> so stylesheets can reserve the Mac window's
 * title-bar strip (components/layout/layout.css). Nothing in a browser tab.
 */
export function applyHostAttributes(): void {
  const host = hostBridge();
  if (!host) return;
  document.documentElement.dataset.host = "electron";
  if (host.platform) document.documentElement.dataset.platform = host.platform;
}
