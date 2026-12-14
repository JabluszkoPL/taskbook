/**
 * A very small router: method + path pattern (`/api/tasks/:id`) -> handler.
 * Handlers return a value (sent as JSON, 200), {@link created} (201),
 * `undefined` (204), or throw: {@link HttpError}, or a StoreError which maps
 * to 400 / 404 / 409.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiError, ApiErrorCode } from "@taskbook/contracts";
import { StoreError } from "@taskbook/store";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string) =>
  new HttpError(400, "bad_request", message);

export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
}

export type Handler = (c: RouteContext) => unknown;

const CREATED = Symbol("created");
export interface Created {
  [CREATED]: true;
  value: unknown;
}
export const created = (value: unknown): Created => ({
  [CREATED]: true,
  value,
});

/** Handled the response itself (SSE, downloads): send nothing more. */
export const HANDLED = Symbol("handled");

interface Route {
  method: string;
  re: RegExp;
  keys: string[];
  handler: Handler;
}

export const MAX_BODY_BYTES = 25 * 1024 * 1024;

/**
 * Read a request body up to `max` bytes. Too large: rejects with a 413 and
 * stops keeping the data (it is drained, not buffered), so the 413 can still
 * be sent; send it with `connection: close` (see {@link sendError}).
 */
export function readBody(
  req: IncomingMessage,
  max = MAX_BODY_BYTES,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const tooLarge = () =>
      new HttpError(
        413,
        "bad_request",
        `Request body too large (max ${Math.round(max / 1024 / 1024)} MB).`,
      );
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > max) {
      req.resume();
      reject(tooLarge());
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on("data", (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      if (size > max) {
        over = true;
        chunks.length = 0;
        reject(tooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!over) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  const payload = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    ...(payload ? { "content-type": "application/json; charset=utf-8" } : {}),
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function sendError(
  res: ServerResponse,
  status: number,
  code: ApiErrorCode,
  message: string,
): void {
  const body: ApiError = { error: { code, message } };
  sendJson(res, status, body);
}

export class Router {
  private readonly routes: Route[] = [];

  add(method: string, pattern: string, handler: Handler): this {
    const keys: string[] = [];
    const re = new RegExp(
      `^${pattern.replace(/\/:([a-zA-Z]+)/g, (_m, key: string) => {
        keys.push(key);
        return "/([^/]+)";
      })}/?$`,
    );
    this.routes.push({ method, re, keys, handler });
    return this;
  }

  get(p: string, h: Handler) {
    return this.add("GET", p, h);
  }
  post(p: string, h: Handler) {
    return this.add("POST", p, h);
  }
  patch(p: string, h: Handler) {
    return this.add("PATCH", p, h);
  }
  delete(p: string, h: Handler) {
    return this.add("DELETE", p, h);
  }

  /** Every route, for docs and tests. */
  list(): { method: string; path: string }[] {
    return this.routes.map((r) => ({ method: r.method, path: r.re.source }));
  }

  /** Handle the request if a route matches its path. False when none does. */
  async handle(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): Promise<boolean> {
    const path = url.pathname;
    const matching = this.routes.filter((r) => r.re.test(path));
    if (matching.length === 0) return false;
    const route = matching.find((r) => r.method === req.method);
    if (!route) {
      res.setHeader(
        "allow",
        [...new Set(matching.map((r) => r.method))].join(", "),
      );
      sendError(
        res,
        405,
        "bad_request",
        `${req.method} is not supported here.`,
      );
      return true;
    }
    try {
      const m = route.re.exec(path)!;
      const params: Record<string, string> = {};
      route.keys.forEach((k, i) => {
        try {
          params[k] = decodeURIComponent(m[i + 1]);
        } catch {
          throw badRequest("The path is not valid URL encoding.");
        }
      });
      let body: unknown = {};
      if (req.method !== "GET" && req.method !== "HEAD") {
        const raw = await readBody(req);
        if (raw.trim()) {
          try {
            body = JSON.parse(raw);
          } catch {
            throw badRequest("Body is not valid JSON.");
          }
        }
      }
      const result = await route.handler({
        req,
        res,
        params,
        query: url.searchParams,
        body,
      });
      if (result === HANDLED) return true;
      if (result === undefined) sendJson(res, 204, undefined);
      else if (
        typeof result === "object" &&
        result !== null &&
        CREATED in result
      ) {
        sendJson(res, 201, (result as Created).value);
      } else sendJson(res, 200, result);
    } catch (err) {
      if (res.headersSent) {
        res.end();
      } else if (err instanceof HttpError) {
        // After a 413 the rest of the body is not read: close the connection.
        if (err.status === 413) res.setHeader("connection", "close");
        sendError(res, err.status, err.code, err.message);
      } else if (err instanceof StoreError) {
        const status =
          err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400;
        sendError(res, status, err.code, err.message);
      } else {
        sendError(res, 500, "internal", "Something went wrong in the host.");
        throw err;
      }
    }
    return true;
  }
}
