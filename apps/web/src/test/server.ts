/**
 * A fake host for component tests: `fetch` is replaced by a small router.
 * Each route returns a JSON body (or `{ status, body, headers }`); every
 * request is recorded so tests can assert what the UI sent. Like the host,
 * a successful write answers with an undo token (`undo-<n>` in the
 * Taskbook-Undo header) unless the reply sets that header itself (to ""
 * for none); `POST /api/undo` gets none.
 */
import { UNDO_HEADER } from "@taskbook/contracts";
import { vi } from "vitest";

export interface FakeRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

type Reply =
  | unknown
  | { status: number; body?: unknown; headers?: Record<string, string> };
export type Handler = (
  req: FakeRequest,
  params: Record<string, string>,
) => Reply | Promise<Reply>;

export interface FakeServer {
  calls: FakeRequest[];
  /** Calls matching a method and path pattern (e.g. "POST /api/tasks/:id/postpone"). */
  called(route: string): FakeRequest[];
  on(route: string, handler: Handler): void;
}

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split("/");
  const b = path.split("/");
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.startsWith(":"))
      params[a[i]!.slice(1)] = decodeURIComponent(b[i]!);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export function fakeServer(routes: Record<string, Handler>): FakeServer {
  const table = new Map(Object.entries(routes));
  const calls: FakeRequest[] = [];
  let undoTokens = 0;
  const find = (method: string, path: string) => {
    for (const [route, handler] of table) {
      const [m, p] = route.split(" ");
      if (m !== method) continue;
      const params = match(p!, path);
      if (params) return { handler, params };
    }
    return null;
  };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, "http://127.0.0.1:5290");
      const method = (init.method ?? "GET").toUpperCase();
      const body =
        typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      const req: FakeRequest = {
        method,
        path: url.pathname,
        query: url.searchParams,
        body,
      };
      calls.push(req);
      const hit = find(method, url.pathname);
      if (!hit) {
        return new Response(
          JSON.stringify({
            error: {
              code: "not_found",
              message: `No route ${method} ${url.pathname}`,
            },
          }),
          { status: 404, headers: { "content-type": "application/json" } },
        );
      }
      const reply = await hit.handler(req, hit.params);
      const explicit =
        reply &&
        typeof reply === "object" &&
        "status" in reply &&
        typeof (reply as { status: unknown }).status === "number"
          ? (reply as {
              status: number;
              body?: unknown;
              headers?: Record<string, string>;
            })
          : null;
      const status = explicit ? explicit.status : 200;
      const payload = explicit ? explicit.body : reply;
      const headers: Record<string, string> = {};
      if (method !== "GET" && status < 300 && url.pathname !== "/api/undo")
        headers[UNDO_HEADER] = `undo-${++undoTokens}`;
      Object.assign(headers, explicit?.headers);
      if (!headers[UNDO_HEADER]) delete headers[UNDO_HEADER];
      if (status === 204 || payload === undefined)
        return new Response(null, {
          status: status === 200 ? 204 : status,
          headers,
        });
      return new Response(JSON.stringify(payload), {
        status,
        headers: { ...headers, "content-type": "application/json" },
      });
    }),
  );

  return {
    calls,
    called(route) {
      const [m, p] = route.split(" ");
      return calls.filter((c) => c.method === m && match(p!, c.path));
    },
    on(route, handler) {
      table.set(route, handler);
    },
  };
}
