/**
 * The host: one Node HTTP server on loopback with
 *
 *  - the REST API under `/api` and live events at `/api/events` (SSE),
 *  - the MCP endpoint at `/mcp` (Bearer token, writes toggle),
 *  - the built web app from `staticDir`, when there is one,
 *  - the notification scheduler (notifier injected) and daily snapshots,
 *  - the trash purge (at start and daily, from the scheduler),
 *  - a timer for the focus session's end, so it ends on the second,
 *  - the Jira status refresh, when Settings > Jira is set up (./jira.ts).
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
  PROMPT_DEFINITIONS,
  RPC_ERRORS,
  SERVER_INSTRUCTIONS,
  availableTools,
  callTool,
  completePromptArgument,
  getPrompt,
  handleMcpMessage,
  toolAccess,
} from "@taskbook/mcp";
import { Store } from "@taskbook/store";
import { openNodeDatabase } from "@taskbook/store/node";
import { buildApi } from "./api";
import { checkAppRequest, checkMcpRequest } from "./guard";
import { JiraSync, JiraTokenFile, type FetchLike } from "./jira";
import { McpTokenFile } from "./mcpToken";
import { consoleNotifier, type Notifier } from "./notifier";
import { readBody, sendError, sendJson } from "./router";
import { NotificationScheduler, TICK_MS } from "./scheduler";
import { Snapshots } from "./snapshots";
import { SseHub } from "./sse";
import { createStaticHandler, hasWebBuild } from "./staticFiles";

export const DB_FILE = "taskbook.sqlite";
/** One JSON-RPC message; an import's Markdown fits easily. */
export const MCP_MAX_BODY_BYTES = 8 * 1024 * 1024;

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
  /**
   * Called when a view of the web app should be shown (`/someday`: the
   * monthly Someday review was clicked).
   */
  onOpenView?: (path: string) => void;
  /** Scheduler interval in ms, or false not to start it (tests tick by hand). Default 30 s. */
  tickMs?: number | false;
  /** Take a snapshot on start and once a day. Default true. */
  snapshots?: boolean;
  /** Clock override (tests). */
  now?: () => Date;
  /** How the Jira refresh reaches Jira (tests pass a fake). Default: fetch. */
  jiraFetch?: FetchLike;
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
  jira: JiraSync;
  /** Ask the window to show a task (calls onOpenTask and broadcasts `open_task`). */
  openTask(taskId: string): void;
  /** Ask the window to show a view (calls onOpenView and broadcasts `open_view`). */
  openView(path: string): void;
  mcpToken(): string;
  close(): Promise<void>;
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
  const jira = new JiraSync({
    store,
    token: new JiraTokenFile(dataDir),
    fetch: options.jiraFetch,
    now: options.now,
    log,
    // A refresh that changed no link commits nothing, so no change event
    // would reach the page and Settings would show "Refreshing..." forever.
    onSettled: () =>
      hub.broadcast({
        type: "change",
        actor: "system",
        entities: ["settings"],
        taskIds: [],
        projectIds: [],
        at: (options.now?.() ?? new Date()).toISOString(),
      }),
  });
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

  const openView = (path: string) => {
    try {
      options.onOpenView?.(path);
    } catch (err) {
      log(`onOpenView failed: ${(err as Error).message}`);
    }
    hub.broadcast({ type: "open_view", path });
  };

  const scheduler = new NotificationScheduler({
    store,
    notifier,
    openTask,
    openView,
    log,
    onFired: (notification) =>
      hub.broadcast({ type: "notification", notification }),
  });
  const tickMs = options.tickMs === false ? null : (options.tickMs ?? TICK_MS);
  const ticking = tickMs !== null;

  // Every committed change goes to every open page.
  const unsubscribe = store.onChange((event) => {
    hub.broadcast(event);
    if (event.entities.includes("settings"))
      hub.broadcast({ type: "settings", settings: store.settings() });
    // A Jira refresh or an MCP write may have stored a "Jira done"
    // notification: deliver it now rather than at the next tick. Queued, so
    // the tick's own changes are not emitted inside this one's; the
    // scheduler's writes are the user's, so this never loops.
    if (
      ticking &&
      event.entities.includes("notifications") &&
      event.actor !== "user"
    )
      queueMicrotask(() => scheduler.requestTick());
  });

  const api = buildApi({
    store,
    version,
    hub,
    token,
    mcpUrl: () => `http://127.0.0.1:${port}${MCP_PATH}`,
    snapshots,
    openTask,
    jira,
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
    let raw: string;
    try {
      raw = await readBody(req, MCP_MAX_BODY_BYTES);
    } catch {
      rpcError(413, RPC_ERRORS.invalidRequest, "Too large.", {
        connection: "close",
      });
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
      // A write tool while writes are off still gets its explanation.
      isKnownTool: (name) => toolAccess(name) !== null,
      callTool: async (name, args) => {
        log(`mcp tool ${name}`);
        return callTool(name, args, { store }, { allowWrites });
      },
      listPrompts: () => PROMPT_DEFINITIONS,
      getPrompt: (name, args) => {
        log(`mcp prompt ${name}`);
        return getPrompt(name, args, { store }, { allowWrites });
      },
      completePromptArgument: (prompt, argument, value) =>
        completePromptArgument(prompt, argument, value, { store }),
    });
    if (reply === null) sendJson(res, 202, undefined);
    else sendJson(res, 200, reply);
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === MCP_PATH) return handleMcp(req, res);

      const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");
      const verdict = checkAppRequest(req, { port, api: isApi });
      if (!verdict.ok) {
        sendError(res, verdict.status, "forbidden", verdict.message);
        return;
      }
      if (isApi) {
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
  // What has been in the trash for 30 days goes for good, after the
  // snapshot so that still holds it (the scheduler does it again each day).
  try {
    const purged = store.purgeTrash();
    if (purged) log(`deleted ${purged} task(s) from the trash for good`);
  } catch (err) {
    log(`trash purge failed: ${(err as Error).message}`);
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
  // The running focus session ends on the second, not at the next tick.
  let focusTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleFocusEnd = () => {
    if (focusTimer) clearTimeout(focusTimer);
    focusTimer = null;
    const endsAt = store.focusState().active?.endsAt;
    if (!endsAt) return;
    const wait = Math.max(0, Date.parse(endsAt) - store.now().getTime());
    focusTimer = setTimeout(() => {
      focusTimer = null;
      void scheduler.tickNow();
    }, wait + 50);
    focusTimer.unref?.();
  };
  const unsubscribeFocus = ticking
    ? store.onChange((event) => {
        if (event.entities.includes("focus")) scheduleFocusEnd();
      })
    : () => {};
  if (tickMs !== null) {
    scheduler.start(tickMs);
    jira.start();
    scheduleFocusEnd();
  }

  return {
    port,
    url: `http://127.0.0.1:${port}`,
    version,
    store,
    scheduler,
    snapshots,
    jira,
    openTask,
    openView,
    mcpToken: () => token.get(),
    close: () =>
      new Promise<void>((done) => {
        scheduler.stop();
        jira.stop();
        unsubscribeFocus();
        if (focusTimer) clearTimeout(focusTimer);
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
