/**
 * Notification rows. The host's scheduler decides what is due; this file
 * only stores it. `dedupe_key` (kind + task + fire time) is UNIQUE, so the
 * same notification can never be inserted twice - not by two ticks, not
 * after a restart.
 */
import {
  warsawToday,
  type ID,
  type Notification,
  type NotificationKind,
} from "@taskbook/core";
import type { SqliteDriver, SqlValue } from "./driver";
import { notificationFromRow } from "./rows";

export interface NewNotification {
  taskId: ID | null;
  kind: NotificationKind;
  title: string;
  body: string;
  /** ISO instant. */
  fireAt: string;
}

/**
 * What makes two notifications the same. A task's due / reminder: kind,
 * task and moment. The digest: one per Warsaw day, whichever kind it is and
 * whenever it fired, so moving the digest time later the same day does not
 * send a second one. The Someday review: one per Warsaw month.
 */
export function dedupeKey(
  n: Pick<NewNotification, "kind" | "taskId" | "fireAt">,
): string {
  if (n.kind === "daily_digest" || n.kind === "overdue_digest") {
    return `digest:${warsawToday(new Date(n.fireAt))}`;
  }
  // One a month, whatever time it fired.
  if (n.kind === "someday_review") {
    return `someday_review:${warsawToday(new Date(n.fireAt)).slice(0, 7)}`;
  }
  return `${n.kind}:${n.taskId ?? ""}:${n.fireAt}`;
}

/** Insert unless the same notification exists. Returns the new row, or null. */
export function insertNotification(
  db: SqliteDriver,
  n: NewNotification,
  id: ID,
  nowIso: string,
): Notification | null {
  const key = dedupeKey(n);
  if (db.get("SELECT 1 AS x FROM notifications WHERE dedupe_key = ?", [key]))
    return null;
  db.run(
    "INSERT OR IGNORE INTO notifications (id, task_id, kind, title, body, fire_at, created_at, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [id, n.taskId, n.kind, n.title, n.body, n.fireAt, nowIso, key],
  );
  const row = db.get<Record<string, SqlValue>>(
    "SELECT * FROM notifications WHERE id = ?",
    [id],
  );
  return row ? notificationFromRow(row) : null;
}

export function hasNotification(
  db: SqliteDriver,
  n: Pick<NewNotification, "kind" | "taskId" | "fireAt">,
): boolean {
  return !!db.get("SELECT 1 AS x FROM notifications WHERE dedupe_key = ?", [
    dedupeKey(n),
  ]);
}

export function getNotification(db: SqliteDriver, id: ID): Notification | null {
  const row = db.get<Record<string, SqlValue>>(
    "SELECT * FROM notifications WHERE id = ?",
    [id],
  );
  return row ? notificationFromRow(row) : null;
}

export function listNotifications(
  db: SqliteDriver,
  options: { unreadOnly?: boolean; undelivered?: boolean; limit?: number } = {},
): Notification[] {
  const where = options.undelivered
    ? "WHERE delivered_at IS NULL"
    : options.unreadOnly
      ? "WHERE delivered_at IS NOT NULL AND read_at IS NULL"
      : "WHERE delivered_at IS NOT NULL";
  const limit = Math.max(1, Math.min(options.limit ?? 100, 1000));
  return db
    .all<Record<string, SqlValue>>(
      `SELECT * FROM notifications ${where} ORDER BY fire_at DESC, created_at DESC LIMIT ?`,
      [limit],
    )
    .map(notificationFromRow);
}

export function unreadCount(db: SqliteDriver): number {
  const r = db.get<{ n: SqlValue }>(
    "SELECT COUNT(*) AS n FROM notifications WHERE delivered_at IS NOT NULL AND read_at IS NULL",
  );
  return Number(r?.n ?? 0);
}

export function markDelivered(db: SqliteDriver, id: ID, at: string): void {
  db.run(
    "UPDATE notifications SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL",
    [at, id],
  );
}

/** False when there is no such notification. */
export function markRead(db: SqliteDriver, id: ID, at: string): boolean {
  if (!getNotification(db, id)) return false;
  db.run(
    "UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?",
    [at, id],
  );
  return true;
}

export function markAllRead(db: SqliteDriver, at: string): number {
  const n = unreadCount(db);
  db.run(
    "UPDATE notifications SET read_at = ? WHERE delivered_at IS NOT NULL AND read_at IS NULL",
    [at],
  );
  return n;
}
