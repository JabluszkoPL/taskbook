/**
 * The host: one Node HTTP server on loopback with
 *
 *  - the REST API under `/api` and live events at `/api/events` (SSE),
 *  - the MCP endpoint at `/mcp` (Bearer token, writes toggle),
 *  - the built web app from `staticDir`, when there is one,
 *  - the notification scheduler (notifier injected) and daily snapshots.
 *
 * {@link startHost} is what both entry points call: `pnpm dev:host`
 * (./main.ts, data in ./.dev-data) and, later, Electron's main process with
 * its own data dir, a native notifier and `onOpenTask` to show the window.
 */
import { mkdirSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { join, resolve } from "node:path";
import { DEFAULT_HOST_PORT, MCP_PATH } from "@taskbook/contracts";
import {
  RPC_ERRORS,
  SERVER_INSTRUCTIONS,
  availableTools,
  callTool,
  handleMcpMessage,
} from "@taskbook/mcp";
import { Store } from "@taskbook/store";
import { openNodeDatabase } from "@taskbook/store/node";
import { buildApi } from "./api";
import { checkAppRequest, checkMcpRequest } from "./guard";
import { McpTokenFile } from "./mcpToken";
import { consoleNotifier, type Notifier } from "./notifier";
import { MAX_BODY_BYTES, sendError, sendJson } from "./router";
import { NotificationScheduler, TICK_MS } from "./scheduler";
import { Snapshots } from "./snapshots";
import { SseHub } from "./sse";
import { createStaticHandler, hasWebBuild } from "./staticFiles";

export const DB_FILE = "taskbook.sqlite";

export interface HostOptions {
  /** Where the database, the MCP token file and backups live. Created if missing. */
  dataDir: string;
  /** Default 5291. 0 picks a free port (tests). */
  port?: number;
  /** Default 127.0.0.1. Keep it loopback. */
  hostname?: string;
  /** Default: log to the console. */
  notifier?: Notifier;
  /** The web build to serve at `/` (apps/web/dist). Ignored when it has no index.html. */
  staticDir?: string | null;
  /** Reported by /api/health and in backups. */
  version?: string;
  /** Called when a task should be shown (a notification was clicked, or POST /api/tasks/:id/open). */
  onOpenTask?: (taskId: string) => void;
  /** Scheduler interval in ms, or false not to start it (tests tick by hand). Default 30 s. */
  tickMs?: number | false;
  /** Take a snapshot on start and once a day. Default true. */
  snapshots?: boolean;
  /** Clock override (tests). */
  now?: () => Date;
  log?: (line: string) => void;
}

export interface RunningHost {
  port: number;
  /** `http://127.0.0.1:<port>` */
  url: string;
  version: string;
  store: Store;
  scheduler: NotificationScheduler;
  snapshots: Snapshots;
  /** Ask the window to show a task (calls onOpenTask and broadcasts `open_task`). */
  openTask(taskId: string): void;
  mcpToken(): string;
  close(): Promise<void>;
}

function readMcpBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        done(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

export async function startHost(options: HostOptions): Promise<RunningHost> {
  const version = options.version ?? "0.0.0-dev";
  const log = options.log ?? ((line: string) => console.log(`[host] ${line}`));
  const dataDir = resolve(options.dataDir);
  mkdirSync(dataDir, { recursive: true });

  const store = new Store(
    openNodeDatabase(join(dataDir, DB_FILE)),
    options.now ? { now: options.now } : {},
  );
  const token = new McpTokenFile(dataDir);
  const hub = new SseHub();
  const snapshots = new Snapshots(dataDir, store, version);
  const notifier = options.notifier ?? consoleNotifier((l) => log(l));
  let port = options.port ?? DEFAULT_HOST_PORT;
  const hostname = options.hostname ?? "127.0.0.1";

  const openTask = (taskId: string) => {
    try {
      options.onOpenTask?.(taskId);
    } catch (err) {
      log(`onOpenTask failed: ${(err as Error).message}`);
    }
    hub.broadcast({ type: "open_task", taskId });
  };

  // Every committed change goes to every open page.
  const unsubscribe = store.onChange((event) => {
    hub.broadcast(event);
    if (event.entities.includes("settings"))
      hub.broadcast({ type: "settings", settings: store.settings() });
  });

  const scheduler = new NotificationScheduler({
    store,
    notifier,
    openTask,
    log,
    onFired: (notification) =>
      hub.broadcast({ type: "notification", notification }),
  });

  const api = buildApi({
    store,
    version,
    hub,
    token,
    mcpUrl: () => `http://127.0.0.1:${port}${MCP_PATH}`,
    snapshots,
    openTask,
  });
  const serveStatic = hasWebBuild(options.staticDir)
    ? createStaticHandler(options.staticDir)
    : null;

  async function handleMcp(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const rpcError = (
      status: number,
      code: number,
      message: string,
      headers: Record<string, string> = {},
    ) => {
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      sendJson(res, status, {
        jsonrpc: "2.0",
        id: null,
        error: { code, message },
      });
    };
    const verdict = checkMcpRequest(req, token.get());
    if (!verdict.ok) {
      log(`mcp refused ${req.method}: ${verdict.status}`);
      rpcError(
        verdict.status,
        RPC_ERRORS.invalidRequest,
        verdict.message,
        verdict.headers,
      );
      return;
    }
    const { enabled, allowWrites } = store.settings().mcp;
    if (!enabled) {
      rpcError(
        403,
        RPC_ERRORS.invalidRequest,
        "MCP is turned off in Taskbook: Settings -> MCP.",
      );
      return;
    }
    const raw = await readMcpBody(req).catch(() => null);
    if (raw === null) {
      rpcError(413, RPC_ERRORS.invalidRequest, "Too large.");
      return;
    }
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      rpcError(400, RPC_ERRORS.parse, "Body is not JSON.");
      return;
    }
    const reply = await handleMcpMessage(message, {
      serverInfo: { name: "taskbook", title: "Taskbook", version },
      instructions: SERVER_INSTRUCTIONS,
      listTools: () => availableTools({ allowWrites }),
      callTool: async (name, args) => {
        log(`mcp tool ${name}`);
        return callTool(name, args, { store }, { allowWrites });
      },
    });
    if (reply === null) sendJson(res, 202, undefined);
    else sendJson(res, 200, reply);
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === MCP_PATH) return handleMcp(req, res);

      const verdict = checkAppRequest(req);
      if (!verdict.ok) {
        sendError(res, verdict.status, "forbidden", verdict.message);
        return;
      }
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        if (!(await api.handle(req, res, url)))
          sendError(res, 404, "not_found", `No endpoint ${url.pathname}.`);
        return;
      }
      if (serveStatic && serveStatic(req, res)) return;
      if (
        url.pathname === "/" &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        const text = `Taskbook host ${version} is running. The web app is not built: run \`pnpm build:web\`, or \`pnpm dev:web\` and open http://localhost:5290.\n`;
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        res.end(req.method === "HEAD" ? undefined : text);
        return;
      }
      sendError(res, 404, "not_found", "Not found.");
    })().catch((err) => {
      log(`error: ${(err as Error).stack ?? String(err)}`);
      if (!res.headersSent)
        sendError(res, 500, "internal", "Something went wrong in the host.");
      else res.end();
    });
  });

  try {
    await new Promise<void>((done, fail) => {
      server.once("error", fail);
      server.listen(port, hostname, () => {
        server.off("error", fail);
        const addr = server.address();
        if (typeof addr === "object" && addr) port = addr.port;
        done();
      });
    });
  } catch (err) {
    // Port taken (another Taskbook?): release the database before failing.
    unsubscribe();
    hub.close();
    store.close();
    throw err;
  }

  if (options.snapshots !== false) {
    try {
      snapshots.take();
    } catch (err) {
      log(`snapshot failed: ${(err as Error).message}`);
    }
  }
  const daily =
    options.snapshots !== false
      ? setInterval(
          () => {
            try {
              snapshots.take();
            } catch (err) {
              log(`snapshot failed: ${(err as Error).message}`);
            }
          },
          60 * 60 * 1000,
        )
      : null;
  daily?.unref?.();
  if (options.tickMs !== false) scheduler.start(options.tickMs ?? TICK_MS);

  return {
    port,
    url: `http://127.0.0.1:${port}`,
    version,
    store,
    scheduler,
    snapshots,
    openTask,
    mcpToken: () => token.get(),
    close: () =>
      new Promise<void>((done) => {
        scheduler.stop();
        if (daily) clearInterval(daily);
        unsubscribe();
        hub.close();
        server.closeAllConnections();
        server.close(() => {
          store.close();
          done();
        });
      }),
  };
}
