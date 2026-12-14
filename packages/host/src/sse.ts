/**
 * The live-event hub: every open `GET /api/events` stream, and broadcast.
 */
import type { ServerResponse } from "node:http";
import { encodeSse, type LiveEvent } from "@taskbook/contracts";

export const HEARTBEAT_MS = 25_000;

export class SseHub {
  private readonly clients = new Set<ServerResponse>();
  private readonly heartbeat: ReturnType<typeof setInterval>;

  constructor(heartbeatMs = HEARTBEAT_MS) {
    this.heartbeat = setInterval(() => {
      for (const res of this.clients) res.write(": ping\n\n");
    }, heartbeatMs);
    this.heartbeat.unref?.();
  }

  get size(): number {
    return this.clients.size;
  }

  /** Take over a response as an event stream and send `hello`. */
  add(res: ServerResponse, hello: LiveEvent): void {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write("retry: 2000\n\n");
    res.write(encodeSse(hello));
    this.clients.add(res);
    res.on("close", () => this.clients.delete(res));
  }

  broadcast(event: LiveEvent): void {
    const frame = encodeSse(event);
    for (const res of this.clients) res.write(frame);
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const res of this.clients) res.end();
    this.clients.clear();
  }
}
