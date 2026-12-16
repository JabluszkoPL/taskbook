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
} as const;

/** The DOM event main dispatches on the page for "Quick add" (see main.ts). */
export const QUICK_ADD_EVENT = "taskbook:quick-add";
