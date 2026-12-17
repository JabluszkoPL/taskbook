/**
 * The context bridge. The page runs with contextIsolation and the sandbox on;
 * this is all it gets from the desktop app:
 *
 *   window.taskbook = {
 *     isDesktop: true, version, setOpenAtLogin(b), update, mini
 *   }
 *
 * `update` drives the sidebar's update button: view() and onChange(cb) give
 * the state (updates.ts UpdateView), check() asks GitHub now (resolves to an
 * UpdateCheckResult, for Settings > About), start() downloads, restart()
 * installs and relaunches, openInBrowser() hands the download to the browser.
 *
 * `mini` is for the menu-bar popover (Mini Today, `/mini`): hide() closes it
 * (Esc), showMenu() pops the menu-bar item's menu at the pointer (its
 * "..." button) and openApp() brings up the main window. Main ignores them
 * from any other window.
 *
 * Everything else (data, settings, notifications, the open_task event) goes
 * through the host's REST API and SSE, exactly as in a browser. The web app
 * treats `window.taskbook` as optional.
 */
import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS } from "./ipc";

/** `--taskbook-<name>=<value>` from the main process's additionalArguments. */
function arg(name: string): string | null {
  const prefix = `--taskbook-${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

contextBridge.exposeInMainWorld("taskbook", {
  isDesktop: true,
  version: arg("version") ?? "0.0.0",
  /** Resolves to the stored value. Same effect as PATCH /api/settings. */
  setOpenAtLogin: (openAtLogin: boolean): Promise<boolean> =>
    ipcRenderer.invoke(CHANNELS.setOpenAtLogin, openAtLogin === true),
  update: {
    view: (): Promise<unknown> => ipcRenderer.invoke(CHANNELS.updateView),
    onChange: (listener: (view: unknown) => void): (() => void) => {
      const handler = (_event: unknown, view: unknown) => listener(view);
      ipcRenderer.on(CHANNELS.updateChanged, handler);
      return () => {
        ipcRenderer.removeListener(CHANNELS.updateChanged, handler);
      };
    },
    check: (): Promise<unknown> => ipcRenderer.invoke(CHANNELS.updateCheck),
    start: (): Promise<void> => ipcRenderer.invoke(CHANNELS.updateStart),
    restart: (): Promise<void> => ipcRenderer.invoke(CHANNELS.updateRestart),
    openInBrowser: (): Promise<void> =>
      ipcRenderer.invoke(CHANNELS.updateOpenInBrowser),
  },
  mini: {
    hide: (): Promise<void> => ipcRenderer.invoke(CHANNELS.miniHide),
    showMenu: (): Promise<void> => ipcRenderer.invoke(CHANNELS.miniMenu),
    openApp: (): Promise<void> => ipcRenderer.invoke(CHANNELS.miniOpenApp),
  },
});
