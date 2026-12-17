/**
 * IPC channel names, shared by main and preload. Listing them means the
 * preload can only ever invoke calls that exist.
 */
export const CHANNELS = {
  /** Renderer -> main: store `openAtLogin` (main applies it to macOS). */
  setOpenAtLogin: "taskbook:set-open-at-login",
  /** Renderer -> main: the update button's state now (UpdateView). */
  updateView: "taskbook:update-view",
  /** Main -> renderer: the update button's state changed (UpdateView). */
  updateChanged: "taskbook:update-changed",
  /** Renderer -> main: check for an update now (UpdateCheckResult). */
  updateCheck: "taskbook:update-check",
  /** Renderer -> main: download the update (or open it in the browser). */
  updateStart: "taskbook:update-start",
  /** Renderer -> main: the user agreed to restart into the downloaded update. */
  updateRestart: "taskbook:update-restart",
  /** Renderer -> main: open the release's download in the browser instead. */
  updateOpenInBrowser: "taskbook:update-open-in-browser",
  /** Renderer -> main: hide the menu-bar popover (Mini Today; Esc). */
  miniHide: "taskbook:mini-hide",
  /** Renderer -> main: show the menu-bar item's menu (Mini Today's "..."). */
  miniMenu: "taskbook:mini-menu",
  /** Renderer -> main: close the popover and show the main window. */
  miniOpenApp: "taskbook:mini-open-app",
} as const;

/*
 * Cancelable window events main dispatches on the page (see main.ts and
 * logic.ts planDeepLink); the page calls preventDefault when it handled one,
 * and main loads a URL instead when nothing did. The web app's names are in
 * apps/web/src/lib/hostBridge.ts.
 */
/** "Quick add" (menus, `taskbook://add`); `detail.text` prefills the line. */
export const QUICK_ADD_EVENT = "taskbook:quick-add";
/** `taskbook://search`: the command palette with `detail.query`. */
export const SEARCH_EVENT = "taskbook:search";
/** `taskbook://today`: go to the app path `detail.path`. */
export const NAVIGATE_EVENT = "taskbook:navigate";
