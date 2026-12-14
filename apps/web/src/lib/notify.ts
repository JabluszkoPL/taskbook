/**
 * Browser notifications for the standalone host: when a notification fires
 * the host sends it over SSE and an open page shows it with the Notification
 * API. Inside the Mac app the main process shows native ones instead, so
 * this stays quiet there.
 */
import type { Notification as TaskbookNotification } from "@taskbook/core";
import { isDesktop } from "./hostBridge";

export function browserNotificationsSupported(): boolean {
  return (
    !isDesktop() && typeof window !== "undefined" && "Notification" in window
  );
}

export function browserNotificationPermission():
  NotificationPermission | "unsupported" {
  return browserNotificationsSupported()
    ? Notification.permission
    : "unsupported";
}

export async function requestBrowserNotifications(): Promise<
  NotificationPermission | "unsupported"
> {
  if (!browserNotificationsSupported()) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showBrowserNotification(
  n: TaskbookNotification,
  onClick: (n: TaskbookNotification) => void,
): boolean {
  if (!browserNotificationsSupported() || Notification.permission !== "granted")
    return false;
  try {
    const shown = new Notification(n.title, { body: n.body, tag: n.id });
    shown.onclick = () => {
      window.focus();
      onClick(n);
      shown.close();
    };
    return true;
  } catch {
    return false;
  }
}
