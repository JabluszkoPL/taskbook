/**
 * The desktop app's decisions, kept free of Electron so they can be tested:
 * what to do with the login item, where a notification click goes, what the
 * menu-bar item says, which URL quick add opens, and where the window goes
 * when it is restored. main.ts only carries these out.
 */
import {
  clockText,
  notificationPath,
  quickAddLinkText,
  shortTitle,
  type Notification,
} from "@taskbook/core";
import { NAVIGATE_EVENT, QUICK_ADD_EVENT, SEARCH_EVENT } from "./ipc";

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

/* ------------------------------ focus in the tray ------------------------- */

/** What the menu bar needs of the host's active focus session. */
export interface TrayFocus {
  title: string;
  running: boolean;
  /** As of the host's reading; while running, `endsAt` is what counts. */
  remainingSeconds: number;
  endsAt: string | null;
}

export interface FocusTrayLabel {
  /** Next to the menu-bar icon: time left and a short task title. */
  title: string;
  /** The icon's tooltip, with the time left. */
  tooltip: string;
  /**
   * The disabled first line of the menu: no time, since an open menu does
   * not change.
   */
  summary: string;
  running: boolean;
}

/** Seconds left at `nowMs` (rounded up: a countdown shows 0:00 only at the end). */
export function focusSecondsLeft(focus: TrayFocus, nowMs: number): number {
  if (focus.running && focus.endsAt) {
    const left = (Date.parse(focus.endsAt) - nowMs) / 1000;
    return Math.max(0, Math.ceil(left));
  }
  return Math.max(0, Math.round(focus.remainingSeconds));
}

/**
 * The menu-bar title while a focus session is on: "18:42 · Write the spec"
 * (the task title cut to about 20 characters), "Paused 18:42 · ..." while
 * paused.
 */
export function focusTrayLabel(
  focus: TrayFocus,
  nowMs: number,
): FocusTrayLabel {
  const left = clockText(focusSecondsLeft(focus, nowMs));
  const name = shortTitle(focus.title) || "Focus";
  const full = focus.title.replace(/\s+/g, " ").trim() || "a task";
  const paused = focus.running ? "" : " (paused)";
  return {
    title: `${focus.running ? "" : "Paused "}${left} · ${name}`,
    tooltip: `Taskbook - Focus: ${full} · ${left} left${paused}`,
    summary: `Focus${paused}: ${full}`,
    running: focus.running,
  };
}

/* --------------------------------- URLs ----------------------------------- */

/**
 * The app's root with `?quickadd=1`, which the web app opens quick add for;
 * `text` prefills its line (`&text=`).
 */
export function quickAddUrl(base: string, text = ""): string {
  const url = new URL("/", base);
  url.searchParams.set("quickadd", "1");
  if (text) url.searchParams.set("text", text);
  return url.toString();
}

/** The app's root with `?search=`, which the web app opens the palette with. */
export function searchUrl(base: string, query: string): string {
  const url = new URL("/", base);
  url.searchParams.set("search", query);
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

/* ------------------------------ taskbook:// links ------------------------- */

/** The URL scheme the Mac app registers (electron-builder.yml `protocols`). */
export const URL_SCHEME = "taskbook";

/**
 * What a `taskbook://` link asks for (docs/URL-SCHEME.md):
 *
 *   taskbook://add?text=<line>           quick add, prefilled; Enter saves
 *   taskbook://add?text=<line>&silent=1  save at once, say so in a notification
 *   taskbook://task/<id>                 open the task's panel
 *   taskbook://today                     the Today view
 *   taskbook://search?q=<query>          the command palette with the query
 */
export type DeepLink =
  | { kind: "add"; text: string; silent: boolean }
  | { kind: "task"; taskId: string }
  | { kind: "today" }
  | { kind: "search"; query: string };

export type DeepLinkParse =
  | { kind: "link"; link: DeepLink }
  /**
   * Not acted on; `reason` goes to the log. `route` is the route it named
   * when there was one, so an `add` that was refused can say so.
   */
  | { kind: "ignore"; route: string | null; reason: string };

/**
 * A link past this is not read at all. Room for the longest valid text
 * percent-encoded at its worst (QUICK_ADD_LINK_MAX characters at 9 encoded
 * characters each, as `%E4%BB%BB` for one CJK character; an emoji is 12 for
 * two) plus the route and the other parameters.
 */
const MAX_LINK_LENGTH = 16384;
/** Task ids are UUIDs; anything else that could only be an id is allowed too. */
const TASK_ID = /^[A-Za-z0-9-]{1,64}$/;
const KNOWN_ROUTES: ReadonlySet<string> = new Set([
  "add",
  "task",
  "today",
  "search",
]);

function flag(value: string | null): boolean {
  if (value === null) return false;
  return !["0", "false", "no", "off"].includes(value.trim().toLowerCase());
}

/**
 * Read a `taskbook://` link. The route is the host part (`taskbook://add`),
 * or the path when there is none (`taskbook:add`, `taskbook:///add`); route
 * names are case-insensitive, parameters are not. One link is one action:
 * unknown routes, extra path parts and over-long text are ignored with a
 * reason for the log.
 */
export function parseDeepLink(raw: string): DeepLinkParse {
  const ignore = (reason: string, route: string | null = null) =>
    ({ kind: "ignore", route, reason }) as const;
  if (typeof raw !== "string") return ignore("not a link");
  if (raw.length > MAX_LINK_LENGTH) {
    // Still name the route, so a refused add can say so.
    const named = /^\s*taskbook:\/*([a-z]+)/i.exec(raw.slice(0, 64));
    const route = named?.[1]?.toLowerCase() ?? null;
    return ignore(
      "the link is too long",
      route && KNOWN_ROUTES.has(route) ? route : null,
    );
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return ignore("not a URL");
  }
  if (url.protocol !== `${URL_SCHEME}:`)
    return ignore(`not a ${URL_SCHEME}:// link`);
  const parts = `${url.hostname}/${url.pathname}`
    .split("/")
    .filter((p) => p !== "");
  const route = (parts[0] ?? "").toLowerCase();
  const rest = parts.slice(1);
  const q = url.searchParams;
  switch (route) {
    case "add": {
      if (rest.length > 0) return ignore("unexpected path after add", route);
      const text = quickAddLinkText(q.get("text"));
      if (!text.ok) return ignore(text.reason, route);
      const silent = flag(q.get("silent"));
      if (silent && !text.text)
        return ignore("nothing to add: the text is empty", route);
      return { kind: "link", link: { kind: "add", text: text.text, silent } };
    }
    case "task": {
      let id: string;
      try {
        id = decodeURIComponent(rest[0] ?? "");
      } catch {
        return ignore("the task id is not readable", route);
      }
      if (rest.length !== 1 || !TASK_ID.test(id))
        return ignore("expected taskbook://task/<id>", route);
      return { kind: "link", link: { kind: "task", taskId: id } };
    }
    case "today":
      if (rest.length > 0) return ignore("unexpected path after today", route);
      return { kind: "link", link: { kind: "today" } };
    case "search": {
      if (rest.length > 0) return ignore("unexpected path after search", route);
      const text = quickAddLinkText(q.get("q"));
      if (!text.ok) return ignore(text.reason, route);
      return { kind: "link", link: { kind: "search", query: text.text } };
    }
    default:
      return ignore(route ? `unknown route "${route}"` : "no route", null);
  }
}

/**
 * The first `taskbook://` link among command-line arguments: how Windows and
 * Linux hand a link to the app (macOS sends `open-url` instead), and how a
 * development run can be given one.
 */
export function deepLinkFromArgv(argv: readonly string[]): string | null {
  const prefix = `${URL_SCHEME}:`;
  return argv.find((a) => a.toLowerCase().startsWith(prefix)) ?? null;
}

/** The window event that does a link's work in a page that is up. */
export interface DeepLinkEvent {
  name: string;
  detail: Record<string, string>;
}

export type DeepLinkPlan =
  /** Save through the host now and notify; no window. */
  | { kind: "silent-add"; text: string }
  /** host.openTask: the page's `open_task` event, or `?task=` when not up. */
  | { kind: "open-task"; taskId: string }
  /**
   * Show the window and dispatch `event` (cancelable; the page calls
   * preventDefault when it handled it); without a page, or when nothing
   * handled it, load `url`.
   */
  | { kind: "page"; event: DeepLinkEvent; url: string };

/** How main carries out a link. `base` is the app's origin. */
export function planDeepLink(link: DeepLink, base: string): DeepLinkPlan {
  switch (link.kind) {
    case "add":
      return link.silent
        ? { kind: "silent-add", text: link.text }
        : {
            kind: "page",
            event: { name: QUICK_ADD_EVENT, detail: { text: link.text } },
            url: quickAddUrl(base, link.text),
          };
    case "task":
      return { kind: "open-task", taskId: link.taskId };
    case "today":
      return {
        kind: "page",
        event: { name: NAVIGATE_EVENT, detail: { path: "/" } },
        url: new URL("/", base).toString(),
      };
    case "search":
      return {
        kind: "page",
        event: { name: SEARCH_EVENT, detail: { query: link.query } },
        url: searchUrl(base, link.query),
      };
  }
}

/**
 * The window at start, given the links the launch brought: the app's root
 * ("window") as usual; none when the links open it themselves ("links"); or
 * none at all ("none") when started in the background, or when every link
 * is a silent add, which only needs the menu bar and a notification.
 */
export function launchWindow(input: {
  hidden: boolean;
  links: readonly DeepLinkParse[];
}): "window" | "links" | "none" {
  const opensWindow = input.links.some(
    (p) => p.kind === "link" && !(p.link.kind === "add" && p.link.silent),
  );
  if (opensWindow) return "links";
  if (input.hidden) return "none";
  const onlySilent =
    input.links.length > 0 &&
    input.links.every(
      (p) => p.kind === "link" && p.link.kind === "add" && p.link.silent,
    );
  return onlySilent ? "none" : "window";
}

/** JavaScript that dispatches `event` and evaluates to true when the page handled it. */
export function dispatchScript(event: DeepLinkEvent): string {
  return `!window.dispatchEvent(new CustomEvent(${JSON.stringify(event.name)}, { cancelable: true, detail: ${JSON.stringify(event.detail)} }))`;
}

/**
 * The notification after a silent add: the title it was saved under, or why
 * it was not saved.
 */
export function silentAddNotice(
  result: { ok: true; title: string } | { ok: false; message: string },
): { title: string; body: string } {
  return result.ok
    ? { title: `Added: ${result.title}`, body: "Click to open the task." }
    : { title: "Taskbook could not add the task", body: result.message };
}

/**
 * Whether to make Taskbook the system's handler for `taskbook://`. Only a
 * packaged app on its real data: a development run would register the bare
 * Electron binary, and a test copy (TASKBOOK_DATA_DIR or TASKBOOK_PORT set)
 * must not take links away from the installed app. Info.plist already names
 * the scheme (electron-builder.yml), so this only settles who is default.
 */
export function registerProtocolClient(input: {
  packaged: boolean;
  env: Readonly<Record<string, string | undefined>>;
}): boolean {
  return (
    input.packaged && !input.env.TASKBOOK_DATA_DIR && !input.env.TASKBOOK_PORT
  );
}

/* ------------------------------- Mini Today ------------------------------- */

/**
 * The menu-bar popover (Mini Today, the web app's `/mini`): its size, where
 * it opens, what a click on the menu-bar icon does, and its URL.
 */
export const MINI_SIZE = { width: 360, height: 480 };
/** Space kept between the popover and the work area's edges. */
export const MINI_MARGIN = 8;
/** Space between the menu-bar icon and the popover. */
export const MINI_GAP = 4;
/**
 * A click on the icon right after the popover hid (the click itself took the
 * focus away, so its blur came first) closes it rather than reopening it.
 */
export const MINI_REOPEN_MS = 300;

/**
 * Where the popover goes: centred under the menu-bar icon (above it when the
 * icon sits in the lower half, as a taskbar at the bottom), kept inside the
 * display's work area with MINI_MARGIN to spare, and no taller than the work
 * area allows. With no usable icon bounds (some systems report zeros) it
 * opens at the pointer.
 */
export function popoverBounds(input: {
  tray: Rect;
  workArea: Rect;
  cursor?: { x: number; y: number };
  size?: { width: number; height: number };
}): Rect {
  const { workArea: wa } = input;
  const size = input.size ?? MINI_SIZE;
  const usable = input.tray.width > 0 && input.tray.height > 0;
  const anchor: Rect = usable
    ? input.tray
    : {
        ...(input.cursor ?? { x: input.tray.x, y: input.tray.y }),
        width: 0,
        height: 0,
      };
  const width = Math.max(0, Math.min(size.width, wa.width - 2 * MINI_MARGIN));
  const height = Math.max(
    0,
    Math.min(size.height, wa.height - 2 * MINI_MARGIN),
  );
  const clamp = (v: number, lo: number, hi: number) =>
    Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)));
  const x = clamp(
    anchor.x + anchor.width / 2 - width / 2,
    wa.x + MINI_MARGIN,
    wa.x + wa.width - MINI_MARGIN - width,
  );
  const below = anchor.y + anchor.height / 2 < wa.y + wa.height / 2;
  const wanted = below
    ? Math.max(anchor.y + anchor.height, wa.y) + MINI_GAP
    : Math.min(anchor.y, wa.y + wa.height) - MINI_GAP - height;
  const y = clamp(
    wanted,
    wa.y + (below ? 0 : MINI_MARGIN),
    wa.y + wa.height - (below ? MINI_MARGIN : 0) - height,
  );
  return { x, y, width, height };
}

/** What a left click on the menu-bar icon does to the popover. */
export function trayClickAction(input: {
  /** Whether the popover is on screen now. */
  visible: boolean;
  /** When it last hid (ms), or null. */
  hiddenAt: number | null;
  now: number;
}): "show" | "hide" | "none" {
  if (input.visible) return "hide";
  if (input.hiddenAt !== null && input.now - input.hiddenAt < MINI_REOPEN_MS)
    return "none";
  return "show";
}

/**
 * How the popover joins every Space (`setVisibleOnAllWorkspaces(true, ...)`):
 * over a full-screen app too, and without Electron turning the process into
 * a foreground app for it, which would bring up the Dock icon and a Cmd-Tab
 * entry that syncDock (it never sees that change) would not take away.
 */
export const POPOVER_WORKSPACES = {
  visibleOnFullScreen: true,
  skipTransformProcessType: true,
} as const;

/** The page the popover loads: the web app's `/mini`. */
export function miniUrl(base: string): string {
  return new URL("/mini", base).toString();
}
