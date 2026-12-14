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
 *    must be loopback too (any port, so the Vite dev server on 5290 works).
 *    Requests without Origin (curl, Node) are not browsers.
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

/** REST, SSE and static files. */
export function checkAppRequest(req: GuardRequest): GuardResult {
  if (!isLoopbackHost(header(req, "host"))) {
    return { ok: false, status: 403, message: "Forbidden host." };
  }
  const origin = header(req, "origin");
  if (origin !== undefined && !isLoopbackOrigin(origin)) {
    return { ok: false, status: 403, message: "Forbidden origin." };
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
