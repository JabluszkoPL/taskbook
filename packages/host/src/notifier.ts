/**
 * How a fired notification reaches the user. Injected: Electron passes one
 * that shows a native `Notification` (and calls `actions.open()` on click);
 * standalone mode logs to the console, and an open page can show it with the
 * browser Notification API from the `notification` SSE event.
 */
import type { Notification } from "@taskbook/core";

export interface NotifierActions {
  /**
   * Open what the notification is about: its task, or its view (the
   * Someday review opens Someday); a no-op for the digests.
   */
  open(): void;
}

export interface Notifier {
  notify(
    notification: Notification,
    actions: NotifierActions,
  ): void | Promise<void>;
}

export function consoleNotifier(
  log: (line: string) => void = console.log,
): Notifier {
  return {
    notify(n) {
      log(`[notify] ${n.kind}: ${n.title}${n.body ? ` - ${n.body}` : ""}`);
    },
  };
}
