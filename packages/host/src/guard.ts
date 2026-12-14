/**
 * Who may talk to the host.
 *
 * The host listens on loopback only, but any web page the user has open can
 * try to reach `http://127.0.0.1:5291`, and any program on the Mac can open a
 * loopback socket. So (adapted from Planner's access.ts and mcpGuard.ts):
 *
 *  - **Host header** must be a loopback name (`localhost`, `*.localhost`,
 *    `127.0.0.1`, `[::1]`). Defeats DNS rebinding, where a site re-points its
 *    own name at 127.0.0.1 to look same-origin.
 *  - **REST + SSE + static**: an `Origin` header, when a browser sends one,
 *    must be the app's own (loopback, the host's port) or the Vite dev
 *    server's (loopback, 5290); on `/api`, `Sec-Fetch-Site: cross-site` is
 *    refused too. Requests without Origin (curl, Node) are not browsers.
 *    This keeps web pages out; it does not keep out other programs running
 *    as this user (the REST API has no token - see docs/MCP.md, Security).
 *  - **`/mcp`**: stricter. Any `Origin` is refused (MCP clients send none,
 *    browsers always do), a Bearer token is required and compared in
 *    constant time, and only POST is accepted.
 */
import { createHash, timingSafeEqual } from "node:crypto";

export interface GuardRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}

export type GuardResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      message: string;
      headers?: Record<string, string>;
    };

function header(req: GuardRequest, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function hostnameOf(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    return end > 0 ? h.slice(0, end + 1) : h;
  }
  const colon = h.lastIndexOf(":");
  return colon > 0 ? h.slice(0, colon) : h;
}

function isLoopbackName(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

export function isLoopbackHost(host: string | undefined): boolean {
  return host !== undefined && isLoopbackName(hostnameOf(host));
}

export function isLoopbackOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const h = url.hostname.toLowerCase();
  return isLoopbackName(h.includes(":") && !h.startsWith("[") ? `[${h}]` : h);
}

/** The Vite dev server, whose page calls the host through its proxy. */
export const DEV_WEB_ORIGIN_PORT = 5290;

/** A loopback origin on one of `ports` (the host's own, the dev server's). */
export function isAllowedOrigin(
  origin: string,
  ports: readonly number[],
): boolean {
  if (!isLoopbackOrigin(origin)) return false;
  const url = new URL(origin);
  const port = url.port
    ? Number(url.port)
    : url.protocol === "https:"
      ? 443
      : 80;
  return ports.includes(port);
}

/**
 * REST, SSE and static files. `port` is the host's own port. A browser's
 * `Origin` must be the app itself or the dev server; a request a browser
 * marks `Sec-Fetch-Site: cross-site` is refused on the API even without an
 * Origin (a cross-site EventSource or image GET sends none).
 */
export function checkAppRequest(
  req: GuardRequest,
  options: { port: number; api: boolean },
): GuardResult {
  if (!isLoopbackHost(header(req, "host"))) {
    return { ok: false, status: 403, message: "Forbidden host." };
  }
  const origin = header(req, "origin");
  if (
    origin !== undefined &&
    !isAllowedOrigin(origin, [options.port, DEV_WEB_ORIGIN_PORT])
  ) {
    return { ok: false, status: 403, message: "Forbidden origin." };
  }
  if (options.api && header(req, "sec-fetch-site") === "cross-site") {
    return {
      ok: false,
      status: 403,
      message: "Cross-site requests are not allowed.",
    };
  }
  return { ok: true };
}

/** Equal-length digests, so the comparison takes the same time either way. */
export function tokenMatches(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b) && expected.length > 0;
}

function bearer(req: GuardRequest): string | null {
  const auth = header(req, "authorization");
  if (!auth) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(auth);
  return m ? m[1] : null;
}

/** `/mcp`. */
export function checkMcpRequest(req: GuardRequest, token: string): GuardResult {
  if (!isLoopbackHost(header(req, "host"))) {
    return { ok: false, status: 403, message: "Forbidden host." };
  }
  if (header(req, "origin") !== undefined) {
    return {
      ok: false,
      status: 403,
      message: "Browsers may not use this endpoint.",
    };
  }
  const presented = bearer(req);
  if (presented === null || !tokenMatches(presented, token)) {
    return {
      ok: false,
      status: 401,
      message:
        "Missing or wrong token. Copy the setup again from Taskbook: Settings -> MCP.",
      headers: { "www-authenticate": 'Bearer realm="taskbook"' },
    };
  }
  if (req.method !== "POST") {
    return {
      ok: false,
      status: 405,
      message: "Only POST is supported.",
      headers: { allow: "POST" },
    };
  }
  return { ok: true };
}
