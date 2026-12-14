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
}

/**
 * The desktop app's menu-bar "Quick add" dispatches this cancelable window
 * event; the page opens quick add and calls `preventDefault()` to say it did.
 */
export const QUICK_ADD_EVENT = "taskbook:quick-add";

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
