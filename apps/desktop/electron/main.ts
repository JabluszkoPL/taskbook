/**
 * Electron main process: the Mac app.
 *
 * It starts the Taskbook host (packages/host) in this process on
 * 127.0.0.1:5291 with the data in ~/Library/Application Support/Taskbook, and
 * the window loads the host's URL - the same web app a browser gets. On top it
 * adds what only a Mac app can: native notifications (click opens the task),
 * a menu-bar item with today's count (or, during a focus session, the time
 * left and the task: logic.ts focusTrayLabel), staying alive when the window closes,
 * and the login item behind the `openAtLogin` setting.
 *
 * Mini Today: a click on the menu-bar item opens a small popover window under
 * it that loads the web app's `/mini` (logic.ts popoverBounds,
 * trayClickAction); it hides on blur and Esc and never shows in the Dock.
 * The item's menu is a right-click (or Ctrl-click) away, and the popover's
 * "..." button pops the same menu.
 *
 * Links: `taskbook://add`, `/task/<id>`, `/today` and `/search` (logic.ts
 * parseDeepLink, docs/URL-SCHEME.md) arrive as `open-url`, also before the
 * host is up (they wait in pendingLinks) and as the launch itself.
 *
 * Background mode: opened at login, or with `--hidden`, the app starts the
 * host and the menu-bar item but no window and no Dock icon; the Dock icon
 * comes with the window and goes when it is closed. The main process never
 * shows a free-standing modal dialog: on macOS that runs a nested modal loop
 * that stops Node's event loop, so the host (and /mcp) stops answering while
 * the process looks alive. Dialogs are sheets on the window instead, an
 * uncaught exception is logged rather than shown, and a failed start
 * notifies and exits.
 *
 * Environment:
 *   TASKBOOK_DEV_URL     load this (the Vite dev server) instead of the host
 *   TASKBOOK_DATA_DIR    data dir override (dev default: <repo>/.dev-data)
 *   TASKBOOK_PORT        host port (default 5291)
 *   TASKBOOK_WEB_DIR     web build to serve (default: the bundled renderer/)
 *   TASKBOOK_LOGIN_ITEM  `off` never touches the macOS login item
 *   TASKBOOK_UPDATES     `off` never checks GitHub for a new version by itself
 *   TASKBOOK_UPDATE_REPO `owner/repo` to check instead of package.json's
 *   TASKBOOK_UPDATE_FEED a loopback server standing in for GitHub (tests)
 */
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type MessageBoxOptions,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  Notification as NativeNotification,
  powerMonitor,
  screen,
  session,
  shell,
  Tray,
  type MenuItemConstructorOptions,
} from "electron";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  accessSync,
  constants as fsConstants,
  createWriteStream,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { DEFAULT_HOST_PORT } from "@taskbook/contracts";
import {
  startHost,
  type FetchLike,
  type Notifier,
  type RunningHost,
} from "@taskbook/host";
import { CHANNELS } from "./ipc";
import {
  deepLinkFromArgv,
  dispatchScript,
  dockIconVisible,
  isAppUrl,
  isExternalWebUrl,
  launchWindow,
  miniUrl,
  MINI_SIZE,
  slackAppUrl,
  loginItemOnBoot,
  loginItemOnChange,
  MIN_WINDOW,
  notificationClick,
  parseDeepLink,
  permissionAllowed,
  planDeepLink,
  planOpenTask,
  popoverBounds,
  POPOVER_WORKSPACES,
  planOpenView,
  portHolderFromHealth,
  registerProtocolClient,
  relaunchOpenArgs,
  restoreWindow,
  startFailure,
  startHidden,
  startRetryDelay,
  silentAddNotice,
  trayClickAction,
  trayLabel,
  focusTrayLabel,
  type TrayFocus,
  URL_SCHEME,
  type DeepLinkEvent,
  type PortHolder,
  type WindowPhase,
} from "./logic";
import {
  automaticChecks,
  CHECK_INTERVAL_MS,
  checkForUpdate,
  downloadFailureMessage,
  downloadProgress,
  FIRST_CHECK_DELAY_MS,
  githubRepoSlug,
  initialUpdateState,
  installPlan,
  macArch,
  releasesPageUrl,
  shouldNotify,
  SWAP_SCRIPT,
  updateCheckResult,
  updateDialog,
  updateFeed,
  updateMenuItem,
  updateView,
  type InstallPlan,
  type LatestRelease,
  type UpdateState,
  type UpdateView,
} from "./updates";
import {
  readWindowState,
  trackWindowState,
  writeWindowState,
} from "./windowState";

/** Injected by build.mjs from the workspace root package.json. */
declare const __TASKBOOK_VERSION__: string;
const VERSION = __TASKBOOK_VERSION__;
/** The root package.json's `repository`, also from build.mjs. */
declare const __TASKBOOK_REPOSITORY__: unknown;
/** Where releases are published: `owner/repo`, or null (no update checks). */
const UPDATE_REPO = githubRepoSlug(
  process.env.TASKBOOK_UPDATE_REPO || __TASKBOOK_REPOSITORY__,
);
const UPDATE_FEED = updateFeed(process.env.TASKBOOK_UPDATE_FEED);
const UPDATE_ARCH = macArch(process.arch, app.runningUnderARM64Translation);

const DEV = !app.isPackaged;
const DEV_URL = process.env.TASKBOOK_DEV_URL || null;
const PORT = process.env.TASKBOOK_PORT
  ? Number(process.env.TASKBOOK_PORT)
  : DEFAULT_HOST_PORT;

const log = (line: string) => console.log(`[taskbook] ${line}`);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Without a listener Electron shows "A JavaScript error occurred in the main
// process" as a modal box, which freezes the host until someone clicks it -
// and in the background no one sees it. Log and keep serving instead.
process.on("uncaughtException", (err) => {
  console.error("[taskbook] uncaught exception:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[taskbook] unhandled rejection:", reason);
});

// Pin the name before anything asks for a path: otherwise userData follows
// package.json's scoped name (@taskbook/desktop).
app.setName("Taskbook");

// dist/main.cjs -> the repo root, for development only.
const repoRoot = resolve(__dirname, "../../..");

/**
 * Packaged: ~/Library/Application Support/Taskbook (Electron's userData).
 * Development: the repo's .dev-data, shared with `pnpm dev:host`, so real
 * data never meets test data. With an override (or in development) Chromium's
 * own files go to `<dataDir>/electron` to keep everything in one place.
 */
function resolveDataDir(): string {
  const override = process.env.TASKBOOK_DATA_DIR;
  if (override || DEV) {
    const dir = resolve(override || join(repoRoot, ".dev-data"));
    app.setPath("userData", join(dir, "electron"));
    return dir;
  }
  return app.getPath("userData");
}

const dataDir = resolveDataDir();
const stateFile = join(app.getPath("userData"), "window-state.json");
const updateFile = join(app.getPath("userData"), "update-state.json");
const assetsDir = join(__dirname, "../assets");

let host: RunningHost | null = null;
let appBase = "";
let window: BrowserWindow | null = null;
let pageReady = false;
/** The `openAtLogin` value last seen, so only a change to it touches macOS. */
let lastOpenAtLogin = false;
let tray: Tray | null = null;
/** The menu-bar item's menu: a right-click, or Mini Today's "..." button. */
let trayMenu: Menu | null = null;
/** Mini Today, the menu-bar popover (made on the first click). */
let popover: BrowserWindow | null = null;
/** Whether its page has painted, so it can show without a blank flash. */
let popoverPainted = false;
/** Show it as soon as it has painted (a click came before that). */
let popoverWanted = false;
/** When it last hid (see trayClickAction). */
let popoverHiddenAt: number | null = null;
let quitting = false;
/** Whether the Dock icon is up; it follows the window (dockIconVisible). */
let dockShown = true;

/* -------------------------------- window ---------------------------------- */

function phase(): WindowPhase {
  if (!window || window.isDestroyed()) return "none";
  return pageReady ? "ready" : "loading";
}

function allowedOrigins(): string[] {
  return [host?.url, appBase].filter((u): u is string => !!u);
}

function createWindow(url: string = appBase): BrowserWindow {
  const restored = restoreWindow(
    readWindowState(stateFile),
    screen.getAllDisplays().map((d) => d.workArea),
  );
  const w = new BrowserWindow({
    ...restored.bounds,
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    title: "Taskbook",
    // As Planner: no system title bar on macOS; the page's own header is the
    // top of the window and the traffic lights sit in its 34 px drag strip.
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hidden" as const,
          trafficLightPosition: { x: 14, y: 11 },
        }
      : {}),
    // The page's background, so the window never flashes white first.
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1b1916" : "#f6f1e8",
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      additionalArguments: [`--taskbook-version=${VERSION}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window = w;
  pageReady = false;
  if (restored.maximized) w.maximize();

  w.once("ready-to-show", () => {
    syncDock(true);
    w.show();
  });
  trackWindowState(stateFile, w);

  // Closing the window hides it (and the Dock icon): the app (host,
  // scheduler, menu-bar item) keeps running. Quit really quits.
  w.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    hideWindow(w);
  });
  w.on("closed", () => {
    if (window === w) window = null;
    pageReady = false;
    syncDock();
  });

  const contents = w.webContents;
  contents.on("did-navigate", () => {
    pageReady = false;
  });
  contents.on("did-finish-load", () => {
    pageReady = true;
  });
  contents.on("render-process-gone", (_e, details) => {
    log(`renderer gone (${details.reason}); reloading`);
    if (!w.isDestroyed()) contents.reload();
  });

  // The app's own pages stay in the window; links go to the default browser.
  contents.on("will-navigate", (event, url) => {
    if (isAppUrl(url, allowedOrigins())) return;
    event.preventDefault();
    if (isExternalWebUrl(url)) openLink(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isExternalWebUrl(url)) openLink(url);
    return { action: "deny" };
  });

  if (DEV && process.env.TASKBOOK_DEVTOOLS !== "0") {
    contents.openDevTools({ mode: "detach" });
  }
  void w.loadURL(url);
  return w;
}

/**
 * The Dock icon follows the window: up while it is on screen (or minimized
 * into the Dock), gone when it is closed or was never opened. `showing` is
 * for the moment just before a window shows, so the app is a regular one
 * again (menu bar, Cmd-Tab) when it does.
 */
function syncDock(showing = false): void {
  if (process.platform !== "darwin" || !app.dock) return;
  const w = window && !window.isDestroyed() ? window : null;
  const want =
    showing ||
    dockIconVisible(
      w ? { visible: w.isVisible(), minimized: w.isMinimized() } : null,
    );
  if (want === dockShown) return;
  dockShown = want;
  if (want) void app.dock.show();
  else app.dock.hide();
}

function hideWindow(w: BrowserWindow): void {
  if (w.isDestroyed()) return;
  w.hide();
  syncDock();
}

/** Bring the window up, making one if needed (a new one shows when painted). */
function showWindow(): BrowserWindow {
  let w = window && !window.isDestroyed() ? window : null;
  if (w) {
    syncDock(true);
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  } else {
    w = createWindow();
  }
  if (process.platform === "darwin") app.focus({ steal: true });
  return w;
}

/** Called by the host: a notification was clicked, or POST /api/tasks/:id/open. */
function onOpenTask(taskId: string): void {
  // A row clicked in Mini Today: the popover makes way for the window.
  hidePopover();
  const plan = planOpenTask(phase(), appBase || host?.url || "", taskId);
  if (plan.kind === "event") {
    // The page hears the host's open_task event.
    showWindow();
  } else if (plan.create) {
    createWindow(plan.url);
    if (process.platform === "darwin") app.focus({ steal: true });
  } else {
    void showWindow().loadURL(plan.url);
  }
}

/** Called by the host: a notification about a view (Someday) was clicked. */
function onOpenView(path: string): void {
  const plan = planOpenView(phase(), appBase || host?.url || "", path);
  if (plan.kind === "event") {
    // The page hears the host's open_view event.
    showWindow();
  } else if (plan.create) {
    createWindow(plan.url);
    if (process.platform === "darwin") app.focus({ steal: true });
  } else {
    void showWindow().loadURL(plan.url);
  }
}

/**
 * Something for the page to do (quick add, the palette, a view): ask a page
 * that is up first, with a cancelable window event it handles by calling
 * preventDefault; with no page yet, or when nothing handled it, load `url`,
 * whose query does the same at start.
 */
async function toPage(event: DeepLinkEvent, url: string): Promise<void> {
  if (phase() === "none") {
    createWindow(url);
    if (process.platform === "darwin") app.focus({ steal: true });
    return;
  }
  const w = showWindow();
  if (phase() === "ready") {
    const handled = await w.webContents
      .executeJavaScript(dispatchScript(event), true)
      .catch(() => false);
    if (handled === true) return;
  }
  if (!w.isDestroyed()) void w.loadURL(url);
}

/** Quick add from the menus: what `taskbook://add` does, without text. */
function quickAdd(): Promise<void> {
  const plan = planDeepLink({ kind: "add", text: "", silent: false }, appBase);
  return plan.kind === "page" ? toPage(plan.event, plan.url) : Promise.resolve();
}

/* ---------------------------- taskbook:// links --------------------------- */

/** Links that came before the host was up; boot() opens them. */
const pendingLinks: string[] = [];

/** Carry out a `taskbook://` link (logic.ts parseDeepLink / planDeepLink). */
async function openDeepLink(raw: string): Promise<void> {
  if (!host || !appBase) {
    pendingLinks.push(raw);
    return;
  }
  const parsed = parseDeepLink(raw);
  if (parsed.kind === "ignore") {
    log(`link ignored (${parsed.reason}): ${raw.slice(0, 200)}`);
    // A refused add would otherwise vanish without a word.
    if (parsed.route === "add") {
      const notice = silentAddNotice({ ok: false, message: parsed.reason });
      notifyOnce(notice.title, notice.body, () => showWindow());
    }
    return;
  }
  const plan = planDeepLink(parsed.link, appBase);
  log(`link: ${parsed.link.kind}${"silent" in parsed.link && parsed.link.silent ? " (silent)" : ""}`);
  if (plan.kind === "silent-add") silentAdd(plan.text);
  else if (plan.kind === "open-task") host.openTask(plan.taskId);
  else await toPage(plan.event, plan.url);
}

/**
 * `taskbook://add?silent=1`: save the line through the host's quick add (the
 * same parsing as the dialog) and say so in a notification that opens the
 * task. No window comes up.
 */
function silentAdd(text: string): void {
  if (!host) return;
  try {
    const task = host.store.quickAdd({ line: text }).task;
    if (!task) throw new Error("Nothing was saved.");
    const notice = silentAddNotice({ ok: true, title: task.title });
    log(`link: added task ${task.id}`);
    notifyOnce(notice.title, notice.body, () => host?.openTask(task.id));
  } catch (err) {
    const message = (err as Error).message || String(err);
    log(`link: silent add failed: ${message}`);
    const notice = silentAddNotice({ ok: false, message });
    notifyOnce(notice.title, notice.body, () => void quickAddWith(text));
  }
}

/** Quick add prefilled with `text`, so a failed silent add can be fixed by hand. */
function quickAddWith(text: string): Promise<void> {
  const url = new URL(`${URL_SCHEME}://add`);
  url.searchParams.set("text", text);
  return openDeepLink(url.toString());
}

/**
 * Make Taskbook the default `taskbook://` handler, when this copy should be
 * (logic.ts registerProtocolClient).
 */
function registerScheme(): void {
  if (
    !registerProtocolClient({ packaged: app.isPackaged, env: process.env })
  ) {
    log(`${URL_SCHEME}:// not registered (development or test copy)`);
    return;
  }
  if (!app.isDefaultProtocolClient(URL_SCHEME))
    log(
      app.setAsDefaultProtocolClient(URL_SCHEME)
        ? `registered as the ${URL_SCHEME}:// handler`
        : `could not register as the ${URL_SCHEME}:// handler`,
    );
}

/**
 * A message box as a sheet on the window, never a free-standing one: without
 * a visible parent Electron runs NSAlert's modal loop, which stops Node's
 * event loop - the host stops answering, timers and SIGTERM wait - until the
 * box is clicked. The window comes up for the question and, if it was not
 * open before, goes away again after. Null when no window could show.
 */
async function messageBox(options: MessageBoxOptions): Promise<number | null> {
  const wasOpen = !!window && !window.isDestroyed() && window.isVisible();
  const w = showWindow();
  if (!w.isVisible()) {
    await Promise.race([once(w, "show"), sleep(10_000)]);
  }
  if (w.isDestroyed() || !w.isVisible()) {
    log(`dialog not shown (no window): ${options.message}`);
    return null;
  }
  const { response } = await dialog.showMessageBox(w, options);
  if (!wasOpen) hideWindow(w);
  return response;
}

/** One notification, for when there is nothing else to show it in. */
function notifyOnce(title: string, body: string, onClick?: () => void): void {
  if (!NativeNotification.isSupported()) return;
  const note = new NativeNotification({ title, body });
  liveNotifications.add(note);
  const forget = () => liveNotifications.delete(note);
  note.on("close", forget);
  note.on("click", () => {
    forget();
    onClick?.();
  });
  note.show();
}

/* ------------------------------ notifications ----------------------------- */

// Electron drops click handlers of notifications that were garbage collected,
// so the live ones are held here until clicked or dismissed.
const liveNotifications = new Set<NativeNotification>();

const notifier: Notifier = {
  notify(n, actions) {
    if (!NativeNotification.isSupported()) {
      log(`notifications unsupported: ${n.title}`);
      return;
    }
    const note = new NativeNotification({ title: n.title, body: n.body });
    liveNotifications.add(note);
    const forget = () => liveNotifications.delete(note);
    note.on("click", () => {
      forget();
      const target = notificationClick(n);
      try {
        host?.store.markNotificationRead(target.markRead);
      } catch (err) {
        log(`mark read failed: ${(err as Error).message}`);
      }
      if (target.kind === "task" || target.kind === "view") actions.open();
      else showWindow();
    });
    note.on("close", forget);
    note.on("failed", (_e, error) => {
      forget();
      log(`notification failed: ${error}`);
    });
    note.show();
  },
};

/* --------------------------------- tray ----------------------------------- */

function trayImage(): Electron.NativeImage {
  // Read through fs (asar-aware) rather than createFromPath.
  const image = nativeImage.createFromBuffer(
    readFileSync(join(assetsDir, "trayTemplate.png")),
    { scaleFactor: 1 },
  );
  image.addRepresentation({
    scaleFactor: 2,
    buffer: readFileSync(join(assetsDir, "trayTemplate@2x.png")),
  });
  image.setTemplateImage(true);
  return image;
}

/* ------------------------------- Mini Today ------------------------------- */

/**
 * The popover: frameless, rounded, on top, on whichever Space is showing,
 * not resizable or movable, and never in the Dock (the Dock icon follows the
 * main window only, syncDock). It loads `/mini` once and then only hides
 * and shows; the page stays live over SSE meanwhile.
 */
function createPopover(): BrowserWindow {
  const w = new BrowserWindow({
    ...MINI_SIZE,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    roundedCorners: true,
    hasShadow: true,
    title: "Taskbook - Today",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1b1916" : "#f6f1e8",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      additionalArguments: [`--taskbook-version=${VERSION}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  popover = w;
  popoverPainted = false;
  w.setVisibleOnAllWorkspaces(true, POPOVER_WORKSPACES);
  w.once("ready-to-show", () => {
    popoverPainted = true;
    if (popoverWanted) revealPopover(w);
  });
  w.on("blur", () => hidePopover());
  w.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    hidePopover();
  });
  w.on("closed", () => {
    if (popover === w) popover = null;
    popoverPainted = false;
  });
  const contents = w.webContents;
  contents.on("render-process-gone", (_e, details) => {
    log(`popover renderer gone (${details.reason}); reloading`);
    if (!w.isDestroyed()) contents.reload();
  });
  contents.on("will-navigate", (event, url) => {
    if (isAppUrl(url, allowedOrigins())) return;
    event.preventDefault();
    if (isExternalWebUrl(url)) openLink(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isExternalWebUrl(url)) openLink(url);
    return { action: "deny" };
  });
  void w.loadURL(miniUrl(appBase));
  return w;
}

function popoverShown(): boolean {
  return !!popover && !popover.isDestroyed() && popover.isVisible();
}

/** Under the menu-bar icon, on its display (logic.ts popoverBounds). */
function placePopover(w: BrowserWindow): void {
  if (!tray) return;
  const trayBounds = tray.getBounds();
  const cursor = screen.getCursorScreenPoint();
  const display =
    trayBounds.width > 0 && trayBounds.height > 0
      ? screen.getDisplayMatching(trayBounds)
      : screen.getDisplayNearestPoint(cursor);
  w.setBounds(
    popoverBounds({ tray: trayBounds, workArea: display.workArea, cursor }),
  );
}

function revealPopover(w: BrowserWindow): void {
  popoverWanted = false;
  if (w.isDestroyed()) return;
  placePopover(w);
  w.show();
  w.focus();
  if (process.platform === "darwin") app.focus({ steal: true });
}

function showPopover(): void {
  if (!host || !appBase) return;
  const w = popover && !popover.isDestroyed() ? popover : createPopover();
  if (popoverPainted) revealPopover(w);
  else popoverWanted = true;
}

/**
 * `returnFocus` (Esc, a second click on the icon) hands the focus back to
 * the app that had it, unless the main window is up. A blur needs no help,
 * and a hide that makes way for the window must not hide the app.
 */
function hidePopover(returnFocus = false): void {
  popoverWanted = false;
  if (!popoverShown()) return;
  popover!.hide();
  popoverHiddenAt = Date.now();
  const main = window && !window.isDestroyed() && window.isVisible();
  if (returnFocus && process.platform === "darwin" && !main) app.hide();
}

/** A left click on the menu-bar icon (Ctrl-click is the menu). */
function onTrayClick(event: Electron.KeyboardEvent): void {
  if (event.ctrlKey) {
    popUpTrayMenu();
    return;
  }
  const action = trayClickAction({
    visible: popoverShown(),
    hiddenAt: popoverHiddenAt,
    now: Date.now(),
  });
  if (action === "show") showPopover();
  else if (action === "hide") hidePopover(true);
}

function popUpTrayMenu(): void {
  if (!tray || !trayMenu) return;
  hidePopover();
  tray.popUpContextMenu(trayMenu);
}

function refreshTray(): void {
  if (!tray || !host) return;
  let counts = { overdue: 0, dueToday: 0 };
  try {
    const agenda = host.store.agenda(0);
    counts = {
      overdue: agenda.overdue.length,
      dueToday: agenda.dueToday.length,
    };
  } catch (err) {
    log(`agenda failed: ${(err as Error).message}`);
  }
  const label = trayLabel(counts);
  const focus = trayFocusLabel();
  tray.setTitle(focus?.title ?? label.title, { fontType: "monospacedDigit" });
  tray.setToolTip(focus?.tooltip ?? label.tooltip);
  syncFocusTicker(focus?.running ?? false);
  // Not set as the context menu: a left click opens Mini Today instead.
  trayMenu = Menu.buildFromTemplate([
    ...focusMenuItems(focus),
    { label: label.summary, enabled: false },
    { type: "separator" },
    { label: "Open Taskbook", click: () => showWindow() },
    { label: "Quick Add…", click: () => void quickAdd() },
    { type: "separator" },
    ...updateMenuItems(),
    { label: "Quit Taskbook", click: () => app.quit() },
  ]);
}

/** The host's active focus session as of the last refreshTray. */
let trayFocus: TrayFocus | null = null;

/** Read the host's active focus session and label it for the menu bar. */
function trayFocusLabel(): ReturnType<typeof focusTrayLabel> | null {
  if (!host) return null;
  try {
    trayFocus = host.store.focusState().active;
  } catch (err) {
    log(`focus state failed: ${(err as Error).message}`);
    trayFocus = null;
  }
  return trayFocus ? focusTrayLabel(trayFocus, Date.now()) : null;
}

/** Focus actions at the top of the menu, straight on the host's store. */
function focusMenuItems(
  focus: ReturnType<typeof focusTrayLabel> | null,
): MenuItemConstructorOptions[] {
  if (!focus) return [];
  const act = (fn: () => unknown) => () => {
    try {
      fn();
    } catch (err) {
      log(`focus action failed: ${(err as Error).message}`);
    }
  };
  return [
    { label: focus.summary, enabled: false },
    focus.running
      ? { label: "Pause Focus", click: act(() => host?.store.pauseFocus()) }
      : { label: "Resume Focus", click: act(() => host?.store.resumeFocus()) },
    { label: "+5 min", click: act(() => host?.store.extendFocus()) },
    { label: "Stop Focus", click: act(() => host?.store.stopFocus()) },
    { type: "separator" },
  ];
}

// While a session runs the title and tooltip count down every second from
// the session read by refreshTray (the menu is rebuilt on changes and once a
// minute; the host's change when the time is up refreshes it all).
let focusTicker: NodeJS.Timeout | null = null;
function syncFocusTicker(running: boolean): void {
  if (running && !focusTicker) {
    focusTicker = setInterval(() => {
      if (!tray || !trayFocus?.running) return;
      const focus = focusTrayLabel(trayFocus, Date.now());
      tray.setTitle(focus.title, { fontType: "monospacedDigit" });
      tray.setToolTip(focus.tooltip);
    }, 1000);
    focusTicker.unref();
  } else if (!running && focusTicker) {
    clearInterval(focusTicker);
    focusTicker = null;
  }
}

let trayTimer: NodeJS.Timeout | null = null;
function refreshTraySoon(): void {
  if (trayTimer) clearTimeout(trayTimer);
  trayTimer = setTimeout(refreshTray, 250);
}

/* ----------------------------- open at login ------------------------------ */

const loginItemContext = () => ({
  current: () => app.getLoginItemSettings().openAtLogin,
  packaged: app.isPackaged,
  disabled: process.env.TASKBOOK_LOGIN_ITEM === "off",
});

/**
 * At start the setting follows macOS, so removing Taskbook from System
 * Settings -> Login Items sticks instead of being re-added at every launch.
 */
function syncLoginItemOnBoot(): void {
  if (!host) return;
  const setting = host.store.settings().openAtLogin;
  lastOpenAtLogin = setting;
  const action = loginItemOnBoot({ ...loginItemContext(), setting });
  if (action.kind === "sync-setting") {
    lastOpenAtLogin = action.openAtLogin; // so the change below is not re-applied
    host.store.updateSettings({ openAtLogin: action.openAtLogin });
    log(
      `open at login: setting synced to macOS (${action.openAtLogin ? "on" : "off"})`,
    );
  } else if (action.reason !== "unchanged") {
    log(`open at login not applied (${action.reason})`);
  }
}

/** After a settings change: touch macOS only when `openAtLogin` itself changed. */
function applyLoginItemChange(): void {
  if (!host) return;
  const setting = host.store.settings().openAtLogin;
  const action = loginItemOnChange({
    ...loginItemContext(),
    previous: lastOpenAtLogin,
    setting,
  });
  lastOpenAtLogin = setting;
  if (action.kind === "set") {
    app.setLoginItemSettings({ openAtLogin: action.openAtLogin });
    log(`open at login: ${action.openAtLogin ? "on" : "off"}`);
  } else if (action.reason !== "unchanged") {
    log(`open at login not applied (${action.reason})`);
  }
}

/* -------------------------------- updates --------------------------------- */

/*
 * New versions are GitHub releases (see ./updates). The app asks GitHub
 * FIRST_CHECK_DELAY_MS after launch and then every CHECK_INTERVAL_MS; an
 * automatic check that finds a new version posts one notification per version.
 * The page's sidebar shows an update button (updateView), and the app menu and
 * the menu-bar menu have the same step as a line:
 *
 *   available -> (click) downloading -> ready -> (click, confirm) restart
 *
 * startUpdate downloads the release's .zip, checks and unpacks it next to
 * nothing else; restartToUpdate quits while a detached script swaps the new
 * bundle in and opens it. A failure leaves this copy as it is, with the reason
 * on the button and a retry. Where the app cannot replace itself, the click
 * opens the download in the browser instead.
 */
let update: UpdateState = initialUpdateState(VERSION);
let updateRun: Promise<UpdateState> | null = null;
/** The downloaded and checked bundle waiting for a restart. */
let staged: { app: string; work: string } | null = null;

/** The version last notified about, kept across launches. */
function lastNotifiedVersion(): string | null {
  try {
    const saved = JSON.parse(readFileSync(updateFile, "utf8")) as unknown;
    const v = (saved as { notifiedVersion?: unknown } | null)?.notifiedVersion;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

function rememberNotified(version: string): void {
  try {
    writeFileSync(updateFile, JSON.stringify({ notifiedVersion: version }));
  } catch (err) {
    log(`could not save update state: ${(err as Error).message}`);
  }
}

function currentUpdateView(): UpdateView {
  return updateView(update, canInstall(update.latest));
}

function setUpdate(next: UpdateState): void {
  update = next;
  Menu.setApplicationMenu(appMenu());
  refreshTray();
  if (window && !window.isDestroyed())
    window.webContents.send(CHANNELS.updateChanged, currentUpdateView());
}

/** One check at a time; a second request joins the running one. */
function checkUpdates(): Promise<UpdateState> {
  if (!UPDATE_REPO) return Promise.resolve(update);
  if (updateRun) return updateRun;
  // A download, a waiting restart or a restart owns the state.
  if (busyUpdating()) return Promise.resolve(update);
  const previous = update;
  setUpdate({ ...update, status: "checking" });
  updateRun = checkForUpdate({
    repo: UPDATE_REPO,
    currentVersion: VERSION,
    arch: UPDATE_ARCH,
    feed: UPDATE_FEED,
    // Electron's net follows the system proxy settings.
    fetch: (url, init) => net.fetch(url, init),
  })
    .then((next) => {
      // A failed check keeps offering a release found earlier.
      const kept =
        next.status === "error" && previous.latest
          ? {
              ...previous,
              status: "available" as const,
              checkedAt: next.checkedAt,
            }
          : next;
      if (busyUpdating()) return update;
      log(
        `update check: ${kept.status}${kept.latest ? ` (${kept.latest.version})` : ""}${next.message ? ` - ${next.message}` : ""}`,
      );
      setUpdate(kept);
      return kept;
    })
    .finally(() => {
      updateRun = null;
    });
  return updateRun;
}

/** Automatic check: quiet unless it finds a version not announced before. */
async function checkUpdatesInBackground(): Promise<void> {
  const state = await checkUpdates();
  if (!shouldNotify(state, lastNotifiedVersion()) || !state.latest) return;
  rememberNotified(state.latest.version);
  notifyOnce(
    `Taskbook ${state.latest.version} is available`,
    "Click to open Taskbook; the update button is in the sidebar.",
    () => showWindow(),
  );
}

/**
 * From a menu: check, then show the window when there is something to update
 * to (the sidebar button offers it), or say that there is nothing.
 */
async function checkUpdatesFromMenu(): Promise<void> {
  const state = await checkUpdates();
  if (updateView(state).kind !== "none") showWindow();
  else await showUpdateDialog(state);
}

async function showUpdateDialog(state: UpdateState): Promise<void> {
  if (!UPDATE_REPO) return;
  const d = updateDialog(state);
  const response = await messageBox({
    type: d.type,
    message: d.message,
    detail: d.detail,
    buttons: d.buttons,
    defaultId: 0,
    cancelId: d.actions.indexOf("close"),
  });
  if (response !== null && d.actions[response] === "releases")
    void shell.openExternal(releasesPageUrl(UPDATE_REPO, UPDATE_FEED));
}

/** Hand the build (or the release page) to the default browser. */
function openDownloadInBrowser(): void {
  const url = update.latest?.downloadUrl;
  if (url) void shell.openExternal(url);
}

function busyUpdating(): boolean {
  return (
    update.status === "downloading" ||
    update.status === "ready" ||
    update.status === "installing"
  );
}

/** Whether this copy can replace itself with `latest` (see installPlan). */
function planInstall(latest: LatestRelease | null): InstallPlan {
  return installPlan({
    platform: process.platform,
    packaged: app.isPackaged,
    execPath: process.execPath,
    latest,
    writable: (bundlePath) => {
      try {
        accessSync(bundlePath, fsConstants.W_OK);
        accessSync(dirname(bundlePath), fsConstants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
  });
}

function canInstall(latest: LatestRelease | null): boolean {
  return planInstall(latest).kind === "install";
}

const run = promisify(execFile);

/** Stream `url` to `file`, hashing it and reporting progress as it comes. */
async function downloadArchive(
  url: string,
  file: string,
  expectedSize: number | null,
  onProgress: (progress: number | null) => void,
): Promise<{ size: number; sha256: string }> {
  const res = await net.fetch(url);
  if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status}.`);
  const total = Number(res.headers.get("content-length")) || expectedSize;
  const hash = createHash("sha256");
  const out = createWriteStream(file);
  const reader = res.body.getReader();
  let received = 0;
  let shown: number | null = -1;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      hash.update(value);
      if (!out.write(value)) await once(out, "drain");
      const p = downloadProgress(received, total);
      const pct = p === null ? null : Math.floor(p * 100);
      if (pct !== shown) {
        shown = pct;
        onProgress(p);
      }
    }
  } finally {
    await new Promise<void>((done, fail) => {
      out.end((err?: Error | null) => (err ? fail(err) : done()));
    });
  }
  return { size: received, sha256: hash.digest("hex") };
}

/** Dock icon progress; above 1 is indeterminate, below 0 removes it. */
function dockProgress(p: number): void {
  if (window && !window.isDestroyed()) window.setProgressBar(p);
}

/**
 * Download the release's .zip, check and unpack it, and wait in "ready" for
 * the restart. Anything that goes wrong leaves this copy untouched and puts
 * the reason on the update button ("failed"), which offers a retry.
 */
async function startUpdate(): Promise<void> {
  const offered = update;
  const latest = offered.latest;
  if (!latest || !["available", "failed", "error"].includes(offered.status))
    return;
  const plan = planInstall(latest);
  if (plan.kind !== "install" || !latest.install) {
    log(
      `update: cannot replace this copy (${plan.kind === "browser" ? plan.reason : "no archive"}); opening the download`,
    );
    openDownloadInBrowser();
    return;
  }
  const archive = latest.install;
  const work = mkdtempSync(join(tmpdir(), "taskbook-update-"));
  setUpdate({ ...offered, status: "downloading", progress: 0, message: null });
  try {
    log(`update: downloading ${archive.url}`);
    const zip = join(work, archive.name);
    const got = await downloadArchive(archive.url, zip, archive.size, (p) => {
      setUpdate({ ...update, progress: p });
      dockProgress(p ?? 2);
    });
    if (archive.size !== null && got.size !== archive.size)
      throw new Error(
        `The download is ${got.size} bytes; GitHub lists ${archive.size}.`,
      );
    if (archive.sha256 !== null && got.sha256 !== archive.sha256)
      throw new Error("The download does not match GitHub's checksum.");

    dockProgress(2);
    const unpacked = join(work, "unpacked");
    await run("/usr/bin/ditto", ["-x", "-k", zip, unpacked]);
    rmSync(zip, { force: true });
    const bundles = readdirSync(unpacked).filter((n) => n.endsWith(".app"));
    if (bundles.length !== 1)
      throw new Error("The download does not hold exactly one app.");
    const stagedApp = join(unpacked, bundles[0]!);
    const { stdout } = await run("/usr/bin/plutil", [
      "-extract",
      "CFBundleShortVersionString",
      "raw",
      join(stagedApp, "Contents", "Info.plist"),
    ]);
    if (stdout.trim() !== latest.version)
      throw new Error(
        `The download is version ${stdout.trim()}, not ${latest.version}.`,
      );
    await run("/usr/bin/codesign", [
      "--verify",
      "--deep",
      "--strict",
      stagedApp,
    ]);
    // Written by this app, not a browser, so normally not quarantined; make
    // sure Gatekeeper does not stop the relaunch anyway.
    await run("/usr/bin/xattr", [
      "-dr",
      "com.apple.quarantine",
      stagedApp,
    ]).catch(() => undefined);

    staged = { app: stagedApp, work };
    dockProgress(-1);
    log(`update: ${latest.version} is ready; waiting for the restart`);
    setUpdate({ ...update, status: "ready", progress: null });
    if (!window || window.isDestroyed() || !window.isVisible())
      notifyOnce(
        `Taskbook ${latest.version} is ready`,
        "Restart Taskbook to finish the update.",
        () => showWindow(),
      );
  } catch (err) {
    const raw = (err as Error).message || String(err);
    log(`update: download failed: ${raw}`);
    const message = downloadFailureMessage(raw);
    rmSync(work, { recursive: true, force: true });
    dockProgress(-1);
    setUpdate({ ...offered, status: "failed", progress: null, message });
  }
}

/**
 * Quit and let SWAP_SCRIPT put the downloaded bundle in place of this one
 * and open it: in the background when no window is open, so an update
 * restarted from the menu bar does not pop a window.
 */
function restartToUpdate(): void {
  const plan = planInstall(update.latest);
  if (update.status !== "ready" || !staged || plan.kind !== "install") return;
  const hidden = !(window && !window.isDestroyed() && window.isVisible());
  log(
    `update: installing ${update.latest?.version} over ${plan.bundlePath}${hidden ? " (relaunching in the background)" : ""}`,
  );
  setUpdate({ ...update, status: "installing" });
  spawn(
    "/bin/sh",
    [
      "-c",
      SWAP_SCRIPT,
      "taskbook-update",
      String(process.pid),
      plan.bundlePath,
      staged.app,
      staged.work,
      "1",
      ...relaunchOpenArgs(plan.bundlePath, hidden, process.env),
    ],
    { detached: true, stdio: "ignore" },
  ).unref();
  app.quit();
}

/** A quit without the restart drops the download; the next launch offers it again. */
function dropStagedUpdate(): void {
  if (!staged || update.status === "installing") return;
  rmSync(staged.work, { recursive: true, force: true });
  staged = null;
}

/** The update line for both menus; nothing without a repository to ask. */
function updateMenuItems(): MenuItemConstructorOptions[] {
  if (!UPDATE_REPO) return [];
  const item = updateMenuItem(update, canInstall(update.latest));
  return [
    {
      label: item.label,
      enabled: item.action !== "none",
      click: () => {
        if (item.action === "download") void startUpdate();
        else if (item.action === "restart") restartToUpdate();
        else if (item.action === "check") void checkUpdatesFromMenu();
      },
    },
    { type: "separator" },
  ];
}

function scheduleUpdateChecks(): void {
  const plan = automaticChecks({
    repo: UPDATE_REPO,
    packaged: app.isPackaged,
    disabled: process.env.TASKBOOK_UPDATES === "off",
  });
  if (plan.kind === "skip") {
    log(`automatic update checks off (${plan.reason})`);
    return;
  }
  setTimeout(
    () => void checkUpdatesInBackground(),
    FIRST_CHECK_DELAY_MS,
  ).unref();
  setInterval(() => void checkUpdatesInBackground(), CHECK_INTERVAL_MS).unref();
}

/* ------------------------------- app menu --------------------------------- */

function appMenu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      // The standard app menu, plus the update line under About.
      label: "Taskbook",
      submenu: [
        { role: "about" },
        ...(UPDATE_REPO ? [{ type: "separator" as const }] : []),
        ...updateMenuItems().filter((i) => i.type !== "separator"),
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        { label: "Quick Add…", click: () => void quickAdd() },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  return Menu.buildFromTemplate(template);
}

/* -------------------------------- startup --------------------------------- */

/** In development, wait for Vite; fall back to the host's own pages. */
async function pickAppBase(hostUrl: string): Promise<string> {
  if (!DEV_URL) return hostUrl;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(DEV_URL, { method: "HEAD" });
      if (res.status < 500) return DEV_URL;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  log(`${DEV_URL} did not answer; loading ${hostUrl} instead`);
  return hostUrl;
}

let jiraSession: Electron.Session | null = null;

/**
 * Jira calls go through Chromium's network stack, not Node's `fetch`: Node
 * ignores the system proxy settings (PAC files included) and the macOS
 * keychain, so on a managed Mac (a corporate proxy, TLS inspection with a
 * company root certificate) it cannot reach a Jira that opens fine in the
 * browser. Chromium honours both. The session is in-memory and used for
 * nothing else, so no Jira cookie is written to disk or shared with the
 * window.
 */
const jiraFetch: FetchLike = (url, init) => {
  jiraSession ??= session.fromPartition("taskbook-jira");
  return jiraSession.fetch(url, init);
};

/**
 * Start the host, retrying a taken port for a few seconds: right after an
 * update or a quick relaunch the previous copy may still be closing.
 */
async function startHostRetrying(): Promise<RunningHost> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await startHost({
        dataDir,
        port: PORT,
        staticDir:
          process.env.TASKBOOK_WEB_DIR || join(__dirname, "../renderer"),
        version: VERSION,
        notifier,
        onOpenTask,
        onOpenView,
        jiraFetch,
        log: (line) => console.log(`[host] ${line}`),
      });
    } catch (err) {
      const delay = startRetryDelay(
        (err as NodeJS.ErrnoException).code,
        attempt,
      );
      if (delay === null) throw err;
      if (attempt === 0) log(`port ${PORT} is taken; trying again`);
      await sleep(delay);
    }
  }
}

/** Who answers GET /api/health on the port (see portHolderFromHealth). */
async function portHolder(): Promise<PortHolder> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, {
      signal: AbortSignal.timeout(2000),
    });
    const body: unknown = await res.json().catch(() => null);
    return portHolderFromHealth({ status: res.status, body });
  } catch {
    return portHolderFromHealth(null);
  }
}

async function boot(): Promise<void> {
  if (DEV && process.platform === "darwin") {
    app.dock?.setIcon(join(__dirname, "../build/icon.png"));
  }
  const hidden = startHidden({
    argv: process.argv,
    wasOpenedAtLogin:
      process.platform === "darwin" &&
      app.getLoginItemSettings().wasOpenedAtLogin,
  });
  // As early as possible, so the Dock icon of a background start barely shows.
  if (hidden) syncDock();
  app.setAboutPanelOptions({
    applicationName: "Taskbook",
    applicationVersion: VERSION,
  });

  try {
    host = await startHostRetrying();
  } catch (err) {
    // No modal error box: it would stop the event loop and, in the
    // background, wait for a click no one makes. Say why and leave.
    const e = err as NodeJS.ErrnoException;
    const plan = startFailure({
      code: e.code,
      message: e.message ?? String(err),
      port: PORT,
      holder: e.code === "EADDRINUSE" ? await portHolder() : null,
    });
    if (plan.exitCode === 0) log(plan.log);
    else
      console.error(
        `[taskbook] ${plan.log} (data ${dataDir}, Node ${process.versions.node}, Electron ${process.versions.electron})`,
        err,
      );
    if (plan.notify) {
      notifyOnce("Taskbook could not start", plan.notify);
      await sleep(1500); // let the notification reach Notification Center
    }
    app.exit(plan.exitCode);
    return;
  }
  log(
    `Taskbook ${VERSION}: ${host.url} (data ${dataDir})${hidden ? ", in the background" : ""}`,
  );

  appBase = await pickAppBase(host.url);

  const fromApp = (event: Electron.IpcMainInvokeEvent) => {
    if (!isAppUrl(event.senderFrame?.url ?? "", allowedOrigins())) {
      throw new Error("Not allowed from this page.");
    }
  };
  // The sidebar's update button (see the update section above).
  ipcMain.handle(CHANNELS.updateView, (event) => {
    fromApp(event);
    return currentUpdateView();
  });
  // Settings > About's "Check for updates".
  ipcMain.handle(CHANNELS.updateCheck, async (event) => {
    fromApp(event);
    return updateCheckResult(await checkUpdates(), UPDATE_REPO !== null);
  });
  ipcMain.handle(CHANNELS.updateStart, (event) => {
    fromApp(event);
    void startUpdate();
  });
  ipcMain.handle(CHANNELS.updateRestart, (event) => {
    fromApp(event);
    restartToUpdate();
  });
  ipcMain.handle(CHANNELS.updateOpenInBrowser, (event) => {
    fromApp(event);
    openDownloadInBrowser();
  });
  ipcMain.handle(CHANNELS.setOpenAtLogin, (event, value: unknown) => {
    fromApp(event);
    if (typeof value !== "boolean" || !host) {
      throw new Error("openAtLogin must be true or false.");
    }
    // The store's change listener below applies it to macOS.
    return host.store.updateSettings({ openAtLogin: value }).openAtLogin;
  });
  // Mini Today (the popover) only: Esc, and its "..." button.
  const fromPopover = (event: Electron.IpcMainInvokeEvent) =>
    !!popover && !popover.isDestroyed() && event.sender === popover.webContents;
  ipcMain.handle(CHANNELS.miniHide, (event) => {
    if (fromPopover(event)) hidePopover(true);
  });
  ipcMain.handle(CHANNELS.miniMenu, (event) => {
    if (!fromPopover(event) || !trayMenu || !popover) return;
    // At the pointer, over the popover, which stays open behind it.
    trayMenu.popup({ window: popover });
  });
  ipcMain.handle(CHANNELS.miniOpenApp, (event) => {
    if (!fromPopover(event)) return;
    hidePopover();
    showWindow();
  });

  // Node's timers do not count sleep: on wake, end a focus session whose
  // time ran out meanwhile (and notify) at once, not at the next tick.
  powerMonitor.on("resume", () => {
    void host?.scheduler.tickNow().catch(() => {});
    refreshTraySoon();
  });

  host.store.onChange((event) => {
    if (event.entities.includes("settings")) applyLoginItemChange();
    if (event.entities.includes("tasks") || event.entities.includes("focus"))
      refreshTraySoon();
  });
  syncLoginItemOnBoot();

  // Chromium permissions: notifications and clipboard writes for the app's
  // own pages, nothing else (camera, location, MIDI, ...).
  session.defaultSession.setPermissionRequestHandler(
    (_contents, permission, callback, details) =>
      callback(
        permissionAllowed(permission, details.requestingUrl, allowedOrigins()),
      ),
  );
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin) =>
      permissionAllowed(permission, requestingOrigin, allowedOrigins()),
  );

  Menu.setApplicationMenu(appMenu());
  tray = new Tray(trayImage());
  tray.setIgnoreDoubleClickEvents(true);
  tray.on("click", (event) => onTrayClick(event));
  tray.on("right-click", () => popUpTrayMenu());
  refreshTray();
  // Day rollover and overdue changes happen without a write.
  setInterval(refreshTray, 60_000).unref();
  scheduleUpdateChecks();

  registerScheme();
  // A link that started the app (open-url before boot, or an argument on
  // other systems) makes the window itself, so the app's root never loads
  // first; a silent add alone leaves the app in the menu bar.
  const fromArgv = deepLinkFromArgv(process.argv);
  if (fromArgv) pendingLinks.push(fromArgv);
  const links = pendingLinks.splice(0);
  const start = launchWindow({ hidden, links: links.map(parseDeepLink) });
  if (start === "window") createWindow();
  else if (start === "none") syncDock();
  for (const raw of links) await openDeepLink(raw);
}

if (!app.requestSingleInstanceLock()) {
  // Another Taskbook owns the data dir and the port: it shows itself instead.
  // Known limit: a second copy LaunchServices starts for a taskbook:// link
  // (`open -n`, a copy on a disk image) gets the link as open-url and loses it.
  app.quit();
} else {
  // Opening Taskbook again shows the window; a background start (watchdog,
  // `open -g -a Taskbook --args --hidden`) that finds it running does not.
  app.on("second-instance", (_event, argv) => {
    const link = deepLinkFromArgv(argv);
    if (link) void openDeepLink(link);
    else if (host && !startHidden({ argv, wasOpenedAtLogin: false }))
      showWindow();
  });
  // macOS hands `taskbook://` links over here, also the one that launches the
  // app (before "ready"): openDeepLink keeps them until the host is up.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    void openDeepLink(url);
  });
  app.on("activate", () => {
    if (host) showWindow();
  });
  // The window only hides, but if it is ever gone the app still runs.
  app.on("window-all-closed", () => {});

  // Quit: close the host (scheduler, SSE, server, database) first, then exit.
  // A second app.quit() after a prevented before-quit leaves the window
  // half-closed on macOS, so the process ends with app.exit once the host is
  // down; the window's position is saved by hand since no close event runs.
  let exiting = false;
  app.on("before-quit", (event) => {
    quitting = true;
    event.preventDefault();
    if (exiting) return;
    exiting = true;
    dropStagedUpdate();
    const closing = host;
    host = null;
    const timeout = new Promise<void>((r) => setTimeout(r, 3000));
    void Promise.race([closing?.close(), timeout])
      .catch((err) => log(`host close failed: ${(err as Error).message}`))
      .finally(() => {
        log("host closed; quitting");
        if (window && !window.isDestroyed())
          writeWindowState(stateFile, window);
        tray?.destroy();
        tray = null;
        app.exit(0);
      });
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => app.quit());
  }

  app.whenReady().then(boot, (err) => {
    console.error("[taskbook] failed to start:", err);
    app.exit(1);
  });
}

/** Workspace domain -> team id, from the Slack desktop app's own state. */
function slackTeams(): Record<string, string> {
  try {
    const file = join(
      app.getPath("appData"),
      "Slack",
      "storage",
      "root-state.json",
    );
    const state = JSON.parse(readFileSync(file, "utf8")) as {
      workspaces?: Record<string, { domain?: string; id?: string }>;
    };
    const out: Record<string, string> = {};
    for (const w of Object.values(state.workspaces ?? {})) {
      if (w.domain && w.id) out[w.domain] = w.id;
    }
    return out;
  } catch {
    return {};
  }
}

/** Slack permalinks open in the Slack app when it knows the workspace; the rest go to the browser. */
function openLink(url: string): void {
  const deep = slackAppUrl(url, slackTeams());
  void shell.openExternal(deep ?? url);
}
