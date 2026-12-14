/**
 * IPC channel names, shared by main and preload. Listing them means the
 * preload can only ever invoke calls that exist.
 */
export const CHANNELS = {
  /** Renderer -> main: store `openAtLogin` (main applies it to macOS). */
  setOpenAtLogin: "taskbook:set-open-at-login",
} as const;

/** The DOM event main dispatches on the page for "Quick add" (see main.ts). */
export const QUICK_ADD_EVENT = "taskbook:quick-add";
