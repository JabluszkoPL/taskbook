/**
 * The desktop app's decisions, kept free of Electron so they can be tested:
 * what to do with the login item, where a notification click goes, what the
 * menu-bar item says, which URL quick add opens, and where the window goes
 * when it is restored. main.ts only carries these out.
 */
import { notificationPath, type Notification } from "@taskbook/core";

/* ------------------------------ open at login ----------------------------- */

/**
 * The login item follows the `openAtLogin` setting only when the setting
 * changes; at start the setting follows macOS instead, so removing Taskbook
 * from System Settings -> Login Items sticks. Only a packaged app is
 * registered: in development the executable is the bare Electron binary,
 * which must never start at login. `disabled` is an environment override
 * (TASKBOOK_LOGIN_ITEM=off) for test runs. `current` is what macOS reports
 * (`app.getLoginItemSettings().openAtLogin`), a function so macOS is not
 * asked when the answer is "skip" anyway.
 */
interface LoginItemContext {
  current: () => boolean;
  packaged: boolean;
  disabled?: boolean;
}

export type LoginItemSkip = {
  kind: "skip";
  reason: "unchanged" | "not-packaged" | "disabled";
};

/** At start: copy macOS's answer into the setting when they differ. */
export function loginItemOnBoot(
  input: LoginItemContext & { setting: boolean },
): { kind: "sync-setting"; openAtLogin: boolean } | LoginItemSkip {
  if (input.disabled) return { kind: "skip", reason: "disabled" };
  if (!input.packaged) return { kind: "skip", reason: "not-packaged" };
  const actual = input.current();
  if (actual === input.setting) return { kind: "skip", reason: "unchanged" };
  return { kind: "sync-setting", openAtLogin: actual };
}

/** After a settings change: register or unregister only if `openAtLogin` itself changed. */
export function loginItemOnChange(
  input: LoginItemContext & { previous: boolean; setting: boolean },
): { kind: "set"; openAtLogin: boolean } | LoginItemSkip {
  if (input.disabled) return { kind: "skip", reason: "disabled" };
  if (!input.packaged) return { kind: "skip", reason: "not-packaged" };
  if (input.previous === input.setting)
    return { kind: "skip", reason: "unchanged" };
  if (input.current() === input.setting)
    return { kind: "skip", reason: "unchanged" };
  return { kind: "set", openAtLogin: input.setting };
}

/* --------------------------- notification clicks -------------------------- */

export type NotificationClick =
  | { kind: "task"; taskId: string; markRead: string }
  /** A view of the app, like `/someday` (the monthly Someday review). */
  | { kind: "view"; path: string; markRead: string }
  | { kind: "window"; markRead: string };

/**
 * A click marks the notification read; a task's notification opens the task,
 * the Someday review opens Someday, a digest just brings the window up.
 */
export function notificationClick(
  n: Pick<Notification, "id" | "taskId" | "kind">,
): NotificationClick {
  if (n.taskId) return { kind: "task", taskId: n.taskId, markRead: n.id };
  const path = notificationPath(n);
  return path
    ? { kind: "view", path, markRead: n.id }
    : { kind: "window", markRead: n.id };
}

export type WindowPhase = "none" | "loading" | "ready";

export type OpenTaskPlan =
  /** The page is up and listening: the host's `open_task` SSE event opens it. */
  | { kind: "event" }
  /**
   * No page listening yet (cold start, or still loading): the SSE event would
   * be lost, so load the app with `?task=<id>`, which opens the panel.
   */
  | { kind: "load"; url: string; create: boolean };

/** What `onOpenTask` must do, given the window's state. */
export function planOpenTask(
  phase: WindowPhase,
  base: string,
  taskId: string,
): OpenTaskPlan {
  if (phase === "ready") return { kind: "event" };
  return { kind: "load", url: taskUrl(base, taskId), create: phase === "none" };
}

/** What `onOpenView` must do, given the window's state (as for a task). */
export function planOpenView(
  phase: WindowPhase,
  base: string,
  path: string,
): OpenTaskPlan {
  if (phase === "ready") return { kind: "event" };
  // Only a path in the app: never another origin (`//x`) or a full URL.
  const safe = path.startsWith("/") && !path.startsWith("//") ? path : "/";
  return {
    kind: "load",
    url: new URL(safe, base).toString(),
    create: phase === "none",
  };
}

/** The app's root with the task panel open. */
export function taskUrl(base: string, taskId: string): string {
  const url = new URL("/", base);
  url.searchParams.set("task", taskId);
  return url.toString();
}

/* ------------------------------- permissions ------------------------------ */

/**
 * What the page may ask Chromium for: notifications, and writing to the
 * clipboard (Settings -> MCP copy buttons use navigator.clipboard.writeText).
 * Only for the app's own origins; everything else is denied.
 */
export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  "notifications",
  "clipboard-sanitized-write",
]);

export function permissionAllowed(
  permission: string,
  requestingUrl: string,
  allowedOrigins: readonly string[],
): boolean {
  return (
    ALLOWED_PERMISSIONS.has(permission) &&
    isAppUrl(requestingUrl, allowedOrigins)
  );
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

/**
 * A Slack web permalink as a `slack://` deep link, so it opens in the Slack
 * app instead of the browser. `teams` maps a workspace domain (`acme` of
 * `acme.slack.com`) to its team id. Null when the URL is not a Slack
 * archives link or the workspace is unknown.
 */
export function slackAppUrl(
  url: string,
  teams: Record<string, string>,
): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || !host.endsWith(".slack.com")) return null;
  const team = teams[host.slice(0, -".slack.com".length)];
  const m = /^\/archives\/([A-Z0-9]+)(?:\/p(\d{10})(\d{6}))?\/?$/.exec(
    u.pathname,
  );
  if (!team || !m) return null;
  const q = new URLSearchParams({ team, id: m[1] });
  if (m[2]) q.set("message", `${m[2]}.${m[3]}`);
  const thread = u.searchParams.get("thread_ts");
  if (m[2] && thread) q.set("thread_ts", thread);
  return `slack://channel?${q.toString()}`;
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

/* ---------------------------- background start ---------------------------- */

/** The argument that starts the app without a window (watchdog, update relaunch). */
export const HIDDEN_ARG = "--hidden";

/**
 * Start in the background (host and menu-bar item, no window, no Dock icon)
 * when macOS opened the app as a login item, or when it was launched with
 * `--hidden` (`open -g -a Taskbook --args --hidden`, or the relaunch after an
 * update that was installed while no window was open). On macOS 13 and up
 * `wasOpenedAtLogin` is the only login-item hint left; `openAsHidden` and
 * login-item `args` do nothing there.
 */
export function startHidden(input: {
  argv: readonly string[];
  wasOpenedAtLogin: boolean;
}): boolean {
  return input.wasOpenedAtLogin || input.argv.includes(HIDDEN_ARG);
}

/**
 * `open` arguments that start the updated bundle again: in the background,
 * without activating it, when no window was open, so an update installed
 * while Taskbook sat in the menu bar does not pop a window.
 */
export function relaunchOpenArgs(
  bundlePath: string,
  hidden: boolean,
  env: Readonly<Record<string, string | undefined>> = {},
): string[] {
  // A copy started with TASKBOOK_* overrides (a test run on its own data dir
  // and port) comes back with them, never on the real data.
  const keep = Object.keys(env)
    .filter((k) => k.startsWith("TASKBOOK_") && env[k] !== undefined)
    .sort()
    .flatMap((k) => ["--env", `${k}=${env[k]}`]);
  return hidden
    ? [...keep, "-g", bundlePath, "--args", HIDDEN_ARG]
    : [...keep, bundlePath];
}

/** The Dock icon is there while the window is on screen or minimized to the Dock. */
export function dockIconVisible(window: {
  visible: boolean;
  minimized: boolean;
} | null): boolean {
  return !!window && (window.visible || window.minimized);
}

/* ---------------------------- host start failure -------------------------- */

/**
 * A taken port is retried for a while before giving up: right after an
 * update or a quick relaunch the previous copy may still be closing.
 */
export const START_RETRY = { attempts: 10, delayMs: 500 };

/** Milliseconds to wait before trying to start the host again, or null to give up. */
export function startRetryDelay(
  code: string | undefined,
  attempt: number,
): number | null {
  if (code !== "EADDRINUSE" || attempt >= START_RETRY.attempts) return null;
  return START_RETRY.delayMs;
}

/**
 * Who holds the port, from a GET /api/health on it: another Taskbook,
 * something else that answers, or something that accepts and never answers
 * (as a stuck Taskbook did).
 */
export type PortHolder = "taskbook" | "other" | "silent";

export function portHolderFromHealth(
  answer: { status: number; body: unknown } | null,
): PortHolder {
  if (!answer) return "silent";
  const body = answer.body as { ok?: unknown; schemaVersion?: unknown } | null;
  return answer.status === 200 &&
    body?.ok === true &&
    typeof body.schemaVersion === "number"
    ? "taskbook"
    : "other";
}

/**
 * What to do when the host cannot start. The app never shows a modal box
 * here: a modal in the main process stops the whole event loop, and a copy
 * started in the background has no one to click it. Another Taskbook
 * already serving the port is not an error: this copy just leaves.
 * Otherwise one notification says why, and the app exits.
 */
export function startFailure(input: {
  code: string | undefined;
  message: string;
  port: number;
  holder: PortHolder | null;
}): { exitCode: 0 | 1; notify: string | null; log: string } {
  if (input.code === "EADDRINUSE") {
    if (input.holder === "taskbook")
      return {
        exitCode: 0,
        notify: null,
        log: `another Taskbook already answers on port ${input.port}; exiting`,
      };
    const notify =
      input.holder === "silent"
        ? `Port ${input.port} is held by a program that does not answer, possibly a stuck Taskbook. Quit it in Activity Monitor, then open Taskbook again.`
        : `Port ${input.port} is in use by another program (pnpm dev:host?). Stop it, then open Taskbook again.`;
    return { exitCode: 1, notify, log: `port ${input.port} in use (${input.holder ?? "unknown"})` };
  }
  return {
    exitCode: 1,
    notify: input.message,
    log: `could not start the host: ${input.message}`,
  };
}
