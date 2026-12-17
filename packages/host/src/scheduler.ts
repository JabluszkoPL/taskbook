/**
 * The notification scheduler. Every tick (30 s by default) it works out
 * which notifications are due and fires the ones not fired before:
 *
 *  - `due`: an open task's due date at its due time (09:00 when none).
 *  - `reminder`: an open task's explicit reminder moment.
 *  - `daily_digest` / `overdue_digest`: on weekdays at the digest time, a
 *    count of tasks due today (and overdue, which makes it an
 *    `overdue_digest`). Nothing is sent when both counts are zero.
 *  - `jira_done`: stored by the store itself when Jira turns every ticket
 *    of an open task done (store jiraDone.ts); the tick only delivers it,
 *    like anything stored and not yet delivered. The host also ticks as
 *    soon as such a change commits.
 *  - `someday_review`: on the first Monday of each month at the digest time,
 *    how many tasks wait in Someday (none: nothing is sent). One a month.
 *
 * Tasks parked in Someday never notify and are not counted in digests (the
 * store's `openTasks` leaves them out).
 *
 * Each notification is a stored row with a unique dedupe key (kind, task,
 * fire time), inserted before it is delivered, so neither two ticks nor a
 * restart can fire it twice; the digest is keyed by day, so moving the
 * digest time later the same day does not send another. Only moments in the
 * last 24 hours are considered: after a long time closed the app catches up
 * on today's, not on a backlog. A due or reminder moment that had already
 * passed when it was set does not fire (rescheduling an overdue task to
 * "today" does not ping you for 09:00 at 11:00); other edits don't matter.
 *
 * Each tick first moves repeating tasks past missed dates to their latest
 * one (the store's `catchUpRecurring`), so after time away only that
 * occurrence notifies. It also deletes for good what has been in the trash
 * for 30 days (the store's `purgeTrash`; a failure there is logged and the
 * tick goes on).
 *
 * Each tick also ends a focus session whose time is up (the host ticks at
 * that moment too, see {@link NotificationScheduler.tickNow}) with a
 * `focus_end` notification "Focus done: <title>"; one that ran out before
 * the host started (the app was not running) ends quietly. A Mac that slept
 * with the app running still gets it, when it wakes.
 *
 * Settings: each kind can be turned off; "quiet weekends" silences due
 * notifications on Saturday and Sunday (explicit reminders still fire).
 */
import {
  focusDurationText,
  isSomedayReviewDay,
  isWeekend,
  localDateTimeToInstant,
  notificationPath,
  somedayReviewTitle,
  warsawParts,
  warsawToInstant,
  type Notification,
  type Task,
} from "@taskbook/core";
import { dueInstant, type NewNotification, type Store } from "@taskbook/store";
import type { Notifier } from "./notifier";

export const TICK_MS = 30_000;
export const CATCH_UP_MS = 24 * 60 * 60 * 1000;

export interface SchedulerOptions {
  store: Store;
  notifier: Notifier;
  /** Called after a notification was delivered (the host broadcasts it). */
  onFired?(n: Notification): void;
  /** Open a task in the window (a notification was clicked). */
  openTask?(taskId: string): void;
  /** Open a view of the web app, like `/someday` (a notification was clicked). */
  openView?(path: string): void;
  log?(line: string): void;
}

function fmtTime(t: string | null): string {
  return t ?? "09:00";
}

export class NotificationScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<Notification[]> | null = null;
  /** A tick was asked for while one ran: run one more after it. */
  private again = false;
  private stopped = false;

  constructor(private readonly options: SchedulerOptions) {}

  start(intervalMs = TICK_MS): void {
    if (this.timer) return;
    this.stopped = false;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** What should have fired by now, whether or not it already did. */
  candidates(now: Date): NewNotification[] {
    const { store } = this.options;
    const settings = store.settings().notifications;
    const nowMs = now.getTime();
    const from = nowMs - CATCH_UP_MS;
    const inWindow = (d: Date) => d.getTime() <= nowMs && d.getTime() > from;
    // A moment already past when it was set does not fire; other edits
    // (notes, title, status) do not matter.
    const times = store.scheduleTimes();
    const setAfter = (
      t: Task,
      d: Date,
      which: "dueChangedAt" | "reminderChangedAt",
    ) => Date.parse(times.get(t.id)?.[which] ?? t.createdAt) > d.getTime();
    const projects = store.projectNames();
    const out: NewNotification[] = [];
    const tasks = store.openTasks();

    for (const t of tasks) {
      if (settings.due && t.dueDate) {
        const at = dueInstant(t)!;
        const quiet = settings.quietWeekends && isWeekend(t.dueDate);
        if (!quiet && inWindow(at) && !setAfter(t, at, "dueChangedAt")) {
          out.push({
            kind: "due",
            taskId: t.id,
            title: t.title,
            body: `Due ${t.dueDate === warsawParts(now).date ? "today" : t.dueDate} ${fmtTime(t.dueTime)} · ${projects.get(t.projectId) ?? ""}`,
            fireAt: at.toISOString(),
          });
        }
      }
      if (settings.reminder && t.reminderAt) {
        const at = localDateTimeToInstant(t.reminderAt);
        if (inWindow(at) && !setAfter(t, at, "reminderChangedAt")) {
          out.push({
            kind: "reminder",
            taskId: t.id,
            title: t.title,
            body: `Reminder${t.dueDate ? ` · due ${t.dueDate}${t.dueTime ? ` ${t.dueTime}` : ""}` : ""} · ${projects.get(t.projectId) ?? ""}`,
            fireAt: at.toISOString(),
          });
        }
      }
    }

    const today = warsawParts(now).date;
    if (settings.digest && !isWeekend(today)) {
      const at = warsawToInstant(today, settings.digestTime);
      if (inWindow(at)) {
        const overdue = tasks.filter((t) => t.dueDate && t.dueDate < today);
        const dueToday = tasks.filter((t) => t.dueDate === today);
        if (overdue.length + dueToday.length > 0) {
          const parts = [
            ...(overdue.length ? [`${overdue.length} overdue`] : []),
            `${dueToday.length} due today`,
          ];
          const names = [...overdue, ...dueToday]
            .slice(0, 5)
            .map((t) => t.title);
          out.push({
            kind: overdue.length ? "overdue_digest" : "daily_digest",
            taskId: null,
            title: parts.join(", "),
            body:
              names.join(" · ") +
              (overdue.length + dueToday.length > 5 ? " · ..." : ""),
            fireAt: at.toISOString(),
          });
        }
      }
    }

    if (settings.somedayReview && isSomedayReviewDay(today)) {
      const at = warsawToInstant(today, settings.digestTime);
      const parked = inWindow(at) ? store.somedayCount() : 0;
      if (parked > 0) {
        out.push({
          kind: "someday_review",
          taskId: null,
          title: somedayReviewTitle(parked),
          body: "Schedule what is ready, delete what is not.",
          fireAt: at.toISOString(),
        });
      }
    }
    return out;
  }

  /**
   * Deliver what was just stored (a "Jira done" notification) without
   * waiting for the next interval. A tick already running may have read
   * the pending notifications before this one was stored, so one more tick
   * follows it.
   */
  requestTick(): void {
    if (this.running) this.again = true;
    else void this.tick();
  }

  /**
   * Tick now, or right after the tick that is running (which may have read
   * the clock too early for what is due now, like a focus session's end).
   */
  async tickNow(): Promise<Notification[]> {
    if (this.running) await this.running.catch(() => []);
    return this.tick();
  }

  /** End a focus session whose time is up; its notification, if any is due. */
  private finishFocus(): NewNotification | null {
    const { store } = this.options;
    const done = store.finishDueFocus();
    // Off in Settings: the session still ends (and the window still asks).
    if (!done || done.late || !store.settings().notifications.focusEnd)
      return null;
    const project = store
      .listProjects({ includeArchived: true })
      .find((p) => p.id === done.task.projectId);
    return {
      kind: "focus_end",
      taskId: done.task.id,
      title: `Focus done: ${done.task.title}`,
      body: [
        `${focusDurationText(done.session.seconds)} focused`,
        ...(project && !project.isInbox ? [project.name] : []),
      ].join(" · "),
      fireAt: done.session.endedAt!,
    };
  }

  /** Fire what is due. Returns the notifications delivered by this tick. */
  tick(): Promise<Notification[]> {
    // Ticks never overlap: a slow notifier just delays the next one.
    if (this.running) return this.running;
    this.running = this.runTick().finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        if (!this.stopped) void this.tick();
      }
    });
    return this.running;
  }

  private async runTick(): Promise<Notification[]> {
    const { store, log } = this.options;
    const now = store.now();
    const fresh: Notification[] = [];
    try {
      store.pruneHistory();
      // Every tick (one indexed query when there is nothing to do), so a
      // task goes on the minute its 30 days are up.
      try {
        const purged = store.purgeTrash();
        if (purged)
          log?.(`scheduler: deleted ${purged} task(s) from the trash for good`);
      } catch (err) {
        log?.(`scheduler: trash purge failed: ${(err as Error).message}`);
      }
      const caughtUp = store.catchUpRecurring();
      if (caughtUp.length)
        log?.(`scheduler: caught up ${caughtUp.length} repeating task(s)`);
      const focusEnd = this.finishFocus();
      if (focusEnd) store.addNotification(focusEnd);
      for (const c of this.candidates(now)) {
        // One digest per Warsaw day: the store's dedupe key sees to that.
        const row = store.addNotification(c);
        if (row) fresh.push(row);
      }
      // Anything stored but not delivered (a crash between the two) goes now.
      const pending = store
        .undeliveredNotifications()
        .filter((n) => Date.parse(n.fireAt) > now.getTime() - CATCH_UP_MS);
      const delivered: Notification[] = [];
      for (const n of pending) {
        await this.deliver(n);
        delivered.push(n);
      }
      return delivered;
    } catch (err) {
      log?.(`scheduler: ${(err as Error).message}`);
      return fresh;
    }
  }

  private async deliver(n: Notification): Promise<void> {
    const { store, notifier, onFired, openTask, openView, log } = this.options;
    try {
      await notifier.notify(n, {
        open: () => {
          const path = notificationPath(n);
          if (n.taskId) openTask?.(n.taskId);
          else if (path) openView?.(path);
        },
      });
    } catch (err) {
      log?.(`notifier failed for ${n.kind} ${n.id}: ${(err as Error).message}`);
    }
    store.markNotificationDelivered(n.id);
    onFired?.({ ...n, deliveredAt: store.now().toISOString() });
  }
}
