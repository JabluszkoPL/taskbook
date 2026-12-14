/**
 * The context bridge. The page runs with contextIsolation and the sandbox on;
 * this is all it gets from the desktop app:
 *
 *   window.taskbook = { isDesktop: true, version, setOpenAtLogin(b) }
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
});
