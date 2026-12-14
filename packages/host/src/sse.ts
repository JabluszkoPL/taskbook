/**
 * The live-event hub: every open `GET /api/events` stream, and broadcast.
 *
 * Bounded, so a misbehaving local page or program can't make the host hold
 * unlimited streams or buffer unlimited data:
 *  - at most {@link MAX_SSE_CLIENTS} streams; a new one closes the oldest
 *    (the newest tab is the one someone is looking at);
 *  - a stream that doesn't read (writes keep returning false, or its
 *    buffer grows past {@link MAX_BUFFERED_BYTES}) is dropped. EventSource
 *    reconnects by itself when the page is alive.
 */
import type { ServerResponse } from "node:http";
import { encodeSse, type LiveEvent } from "@taskbook/contracts";

export const HEARTBEAT_MS = 25_000;
export const MAX_SSE_CLIENTS = 16;
/** Consecutive writes the socket refused (backpressure) before dropping it. */
export const MAX_STALLED_WRITES = 20;
export const MAX_BUFFERED_BYTES = 1024 * 1024;

export class SseHub {
  /** Insertion order = oldest first. */
  private readonly clients = new Map<ServerResponse, { stalled: number }>();
  private readonly heartbeat: ReturnType<typeof setInterval>;

  constructor(
    heartbeatMs = HEARTBEAT_MS,
    private readonly maxClients = MAX_SSE_CLIENTS,
  ) {
    this.heartbeat = setInterval(() => {
      for (const res of [...this.clients.keys()]) this.write(res, ": ping\n\n");
    }, heartbeatMs);
    this.heartbeat.unref?.();
  }

  get size(): number {
    return this.clients.size;
  }

  /** Take over a response as an event stream and send `hello`. */
  add(res: ServerResponse, hello: LiveEvent): void {
    while (this.clients.size >= this.maxClients) {
      const oldest = this.clients.keys().next().value as ServerResponse;
      this.drop(oldest);
    }
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const state = { stalled: 0 };
    this.clients.set(res, state);
    res.on("close", () => this.clients.delete(res));
    res.on("drain", () => {
      state.stalled = 0;
    });
    this.write(res, "retry: 2000\n\n");
    this.write(res, encodeSse(hello));
  }

  broadcast(event: LiveEvent): void {
    const frame = encodeSse(event);
    for (const res of [...this.clients.keys()]) this.write(res, frame);
  }

  private write(res: ServerResponse, chunk: string): void {
    const state = this.clients.get(res);
    if (!state) return;
    const ok = res.write(chunk);
    state.stalled = ok ? 0 : state.stalled + 1;
    if (
      state.stalled >= MAX_STALLED_WRITES ||
      res.writableLength > MAX_BUFFERED_BYTES
    ) {
      this.drop(res);
    }
  }

  private drop(res: ServerResponse): void {
    this.clients.delete(res);
    res.destroy();
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const res of this.clients.keys()) res.end();
    this.clients.clear();
  }
}
