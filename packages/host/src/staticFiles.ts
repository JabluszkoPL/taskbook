/**
 * Serving the built web app (apps/web/dist) from the host, adapted from
 * Planner. Files under the directory are served as they are; any other path
 * without an extension gets index.html, so client routes such as
 * /project/abc load the app. A missing file with an extension is a real 404.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

/** Resolve a request path inside `root`, or null if it would escape it. */
export function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]!.split("#")[0]!);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const full = normalize(join(root, decoded));
  const base = normalize(root.endsWith(sep) ? root : root + sep);
  return full === normalize(root) || full.startsWith(base) ? full : null;
}

export function hasWebBuild(dir: string | null | undefined): dir is string {
  return !!dir && existsSync(join(dir, "index.html"));
}

/** Returns false when the request isn't a static GET this handler owns. */
export function createStaticHandler(
  webDir: string,
): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    const urlPath = req.url ?? "/";
    const path = resolveInside(webDir, urlPath);
    if (path === null) {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("bad path");
      return true;
    }
    let file: string | null = null;
    try {
      if (statSync(path).isFile()) file = path;
    } catch {
      // Not a file; fall through to the app shell.
    }
    if (!file) {
      if (extname(urlPath.split("?")[0]!) !== "") return false;
      file = join(webDir, "index.html");
    }
    const body = readFileSync(file);
    const isShell = file.endsWith(`${sep}index.html`);
    res.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "content-length": body.length,
      // Vite fingerprints everything under assets/; the shell is not.
      "cache-control":
        !isShell && urlPath.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : body);
    return true;
  };
}
