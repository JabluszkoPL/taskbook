/**
 * Electron main process: the Mac app.
 *
 * It starts the Taskbook host (packages/host) in this process on
 * 127.0.0.1:5291 with the data in ~/Library/Application Support/Taskbook, and
 * the window loads the host's URL - the same web app a browser gets. On top it
 * adds what only a Mac app can: native notifications (click opens the task),
 * a menu-bar item with today's count, staying alive when the window closes,
 * and the login item behind the `openAtLogin` setting.
 *
 * Environment:
 *   TASKBOOK_DEV_URL     load this (the Vite dev server) instead of the host
 *   TASKBOOK_DATA_DIR    data dir override (dev default: <repo>/.dev-data)
 *   TASKBOOK_PORT        host port (default 5291)
 *   TASKBOOK_WEB_DIR     web build to serve (default: the bundled renderer/)
 *   TASKBOOK_LOGIN_ITEM  `off` never touches the macOS login item
 */
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification as NativeNotification,
  screen,
  session,
  shell,
  Tray,
  type MenuItemConstructorOptions,
} from "electron";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_HOST_PORT } from "@taskbook/contracts";
import { startHost, type Notifier, type RunningHost } from "@taskbook/host";
import { CHANNELS, QUICK_ADD_EVENT } from "./ipc";
import {
  isAppUrl,
  isExternalWebUrl,
  loginItemOnBoot,
  loginItemOnChange,
  MIN_WINDOW,
  notificationClick,
  permissionAllowed,
  planOpenTask,
  quickAddUrl,
  restoreWindow,
  trayLabel,
  type WindowPhase,
} from "./logic";
import {
  readWindowState,
  trackWindowState,
  writeWindowState,
} from "./windowState";

/** Injected by build.mjs from the workspace root package.json. */
declare const __TASKBOOK_VERSION__: string;
const VERSION = __TASKBOOK_VERSION__;

const DEV = !app.isPackaged;
const DEV_URL = process.env.TASKBOOK_DEV_URL || null;
const PORT = process.env.TASKBOOK_PORT
  ? Number(process.env.TASKBOOK_PORT)
  : DEFAULT_HOST_PORT;

const log = (line: string) => console.log(`[taskbook] ${line}`);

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
const assetsDir = join(__dirname, "../assets");

let host: RunningHost | null = null;
let appBase = "";
let window: BrowserWindow | null = null;
let pageReady = false;
/** The `openAtLogin` value last seen, so only a change to it touches macOS. */
let lastOpenAtLogin = false;
let tray: Tray | null = null;
let quitting = false;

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

  w.once("ready-to-show", () => w.show());
  trackWindowState(stateFile, w);

  // Closing the window hides it: the app (host, scheduler, menu-bar item)
  // keeps running, as Mac apps do. Quit really quits.
  w.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    w.hide();
  });
  w.on("closed", () => {
    if (window === w) window = null;
    pageReady = false;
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
    if (isExternalWebUrl(url)) void shell.openExternal(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isExternalWebUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  if (DEV && process.env.TASKBOOK_DEVTOOLS !== "0") {
    contents.openDevTools({ mode: "detach" });
  }
  void w.loadURL(url);
  return w;
}

/** Bring the window up, making one if needed (a new one shows when painted). */
function showWindow(): BrowserWindow {
  let w = window && !window.isDestroyed() ? window : null;
  if (w) {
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

/**
 * Quick add: ask the page first (a cancelable `taskbook:quick-add` event the
 * web app handles by opening quick add and calling preventDefault); if
 * nothing handled it, load `/?quickadd=1`.
 */
async function quickAdd(): Promise<void> {
  const w = showWindow();
  if (phase() === "ready") {
    const handled = await w.webContents
      .executeJavaScript(
        `!window.dispatchEvent(new CustomEvent(${JSON.stringify(QUICK_ADD_EVENT)}, { cancelable: true }))`,
        true,
      )
      .catch(() => false);
    if (handled === true) return;
  }
  void w.loadURL(quickAddUrl(appBase));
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
      if (target.kind === "task") actions.open();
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
  tray.setTitle(label.title, { fontType: "monospacedDigit" });
  tray.setToolTip(label.tooltip);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: label.summary, enabled: false },
      { type: "separator" },
      { label: "Open Taskbook", click: () => showWindow() },
      { label: "Quick Add…", click: () => void quickAdd() },
      { type: "separator" },
      { label: "Quit Taskbook", click: () => app.quit() },
    ]),
  );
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

/* ------------------------------- app menu --------------------------------- */

function appMenu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    { role: "appMenu" },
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

async function boot(): Promise<void> {
  if (DEV && process.platform === "darwin") {
    app.dock?.setIcon(join(__dirname, "../build/icon.png"));
  }
  app.setAboutPanelOptions({
    applicationName: "Taskbook",
    applicationVersion: VERSION,
  });

  try {
    host = await startHost({
      dataDir,
      port: PORT,
      staticDir: process.env.TASKBOOK_WEB_DIR || join(__dirname, "../renderer"),
      version: VERSION,
      notifier,
      onOpenTask,
      log: (line) => console.log(`[host] ${line}`),
    });
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    const message =
      e.code === "EADDRINUSE"
        ? `Port ${PORT} is already in use. Is Taskbook (or \`pnpm dev:host\`) already running?`
        : (e.message ?? String(err));
    console.error("[taskbook] could not start the host:", err);
    dialog.showErrorBox(
      "Taskbook could not start",
      `${message}\n\nData: ${dataDir}\nNode ${process.versions.node} / Electron ${process.versions.electron}`,
    );
    app.exit(1);
    return;
  }
  log(`Taskbook ${VERSION}: ${host.url} (data ${dataDir})`);

  appBase = await pickAppBase(host.url);

  ipcMain.handle(CHANNELS.setOpenAtLogin, (event, value: unknown) => {
    if (!isAppUrl(event.senderFrame?.url ?? "", allowedOrigins())) {
      throw new Error("Not allowed from this page.");
    }
    if (typeof value !== "boolean" || !host) {
      throw new Error("openAtLogin must be true or false.");
    }
    // The store's change listener below applies it to macOS.
    return host.store.updateSettings({ openAtLogin: value }).openAtLogin;
  });

  host.store.onChange((event) => {
    if (event.entities.includes("settings")) applyLoginItemChange();
    if (event.entities.includes("tasks")) refreshTraySoon();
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
  refreshTray();
  // Day rollover and overdue changes happen without a write.
  setInterval(refreshTray, 60_000).unref();

  createWindow();
}

if (!app.requestSingleInstanceLock()) {
  // Another Taskbook owns the data dir and the port: it shows itself instead.
  app.quit();
} else {
  app.on("second-instance", () => {
    if (host) showWindow();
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
