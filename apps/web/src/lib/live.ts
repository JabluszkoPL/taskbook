/**
 * Live updates: the host's Server-Sent Events (`/api/events`) and a small
 * in-page invalidation bus.
 *
 * Screens never poll. They subscribe to the kinds of data they show
 * (`ChangeEntity`), and refetch when either
 *  - the host says something changed (a `change` event: an edit from MCP,
 *    another window, the scheduler), or
 *  - this page just wrote something (lib/api.ts calls {@link invalidate}).
 * After a reconnect everything is invalidated, because events are not
 * replayed.
 */
import type { ChangeEntity, LiveEvent } from "@taskbook/contracts";
import { EVENTS_PATH } from "@taskbook/contracts";

export const ALL_ENTITIES: ChangeEntity[] = [
  "projects",
  "tasks",
  "people",
  "templates",
  "checklists",
  "talkingPoints",
  "history",
  "notifications",
  "settings",
  "achievements",
  "focus",
];

type InvalidateListener = (entities: ReadonlySet<ChangeEntity>) => void;
type EventListener = (event: LiveEvent) => void;

const invalidateListeners = new Set<InvalidateListener>();
const eventListeners = new Set<EventListener>();

let pending: Set<ChangeEntity> | null = null;

/**
 * Mark data as stale. Calls within a few milliseconds are coalesced, so a
 * write followed by its own SSE echo refetches once per screen.
 */
export function invalidate(entities: readonly ChangeEntity[] = ALL_ENTITIES) {
  if (!entities.length) return;
  if (!pending) {
    pending = new Set();
    setTimeout(() => {
      const set = pending ?? new Set<ChangeEntity>();
      pending = null;
      for (const l of [...invalidateListeners]) l(set);
    }, 15);
  }
  for (const e of entities) pending.add(e);
}

export function onInvalidate(listener: InvalidateListener): () => void {
  invalidateListeners.add(listener);
  return () => invalidateListeners.delete(listener);
}

/** Every live event from the host (hello, change, notification, open_task, open_view, settings). */
export function onLiveEvent(listener: EventListener): () => void {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}

/** Hand an event to the listeners; exported so tests can play the host. */
export function dispatchLiveEvent(event: LiveEvent): void {
  if (event.type === "change") invalidate(event.entities);
  for (const l of [...eventListeners]) l(event);
}

export type LiveStatus = "connecting" | "live" | "offline";

let source: EventSource | null = null;
let status: LiveStatus = "connecting";
const statusListeners = new Set<() => void>();

function setStatus(next: LiveStatus) {
  if (status === next) return;
  status = next;
  for (const l of [...statusListeners]) l();
}

export function liveStatus(): LiveStatus {
  return status;
}

export function onLiveStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

const EVENT_TYPES: LiveEvent["type"][] = [
  "hello",
  "change",
  "notification",
  "open_task",
  "open_view",
  "settings",
];

/** Reconnect delays after the stream closes for good: 1 s doubling to 30 s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
}

let wanted = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
let connectedBefore = false;

function open(): void {
  if (!wanted || source) return;
  const es = new EventSource(EVENTS_PATH);
  source = es;
  for (const type of EVENT_TYPES) {
    es.addEventListener(type, (msg) => {
      let event: LiveEvent;
      try {
        event = JSON.parse((msg as MessageEvent<string>).data) as LiveEvent;
      } catch {
        return;
      }
      if (event.type === "hello") {
        setStatus("live");
        attempt = 0;
        if (connectedBefore) invalidate(ALL_ENTITIES);
        connectedBefore = true;
      }
      dispatchLiveEvent(event);
    });
  }
  es.onerror = () => {
    setStatus("offline");
    // EventSource retries a dropped connection by itself, but gives up for
    // good after a non-200 answer (the dev proxy's 500 while the host
    // restarts). Then open a new one, backing off.
    if (es.readyState === EventSource.CLOSED) {
      es.close();
      if (source === es) source = null;
      if (wanted && !retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          open();
        }, reconnectDelay(attempt++));
      }
    }
  };
}

/**
 * Open the event stream once per page and keep it open. Every `hello` after
 * the first means events may have been missed, so everything is refetched.
 */
export function connectLive(): () => void {
  if (typeof EventSource === "undefined") {
    setStatus("offline");
    return () => {};
  }
  if (wanted) return () => {};
  wanted = true;
  open();
  return () => {
    wanted = false;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    source?.close();
    source = null;
  };
}
