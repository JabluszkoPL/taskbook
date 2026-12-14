/**
 * Standalone entry: `pnpm dev:host` (or `pnpm start:host`).
 *
 * Data goes to `<repo>/.dev-data` unless TASKBOOK_DATA_DIR says otherwise;
 * the built web app is served from `<repo>/apps/web/dist` when it exists
 * (TASKBOOK_WEB_DIR overrides). Port 5291 (TASKBOOK_PORT). Notifications go
 * to the console and, through SSE, to an open page.
 */
import { resolve } from "node:path";
import { DEFAULT_HOST_PORT } from "@taskbook/contracts";
import { startHost } from "./host";

/** Injected by build.mjs. */
declare const __TASKBOOK_VERSION__: string | undefined;
const VERSION =
  typeof __TASKBOOK_VERSION__ === "string" ? __TASKBOOK_VERSION__ : "0.0.0-dev";

// The bundle lives in packages/host/dist; the repo root is three levels up.
const repoRoot = resolve(__dirname, "../../..");

async function main(): Promise<void> {
  const dataDir =
    process.env.TASKBOOK_DATA_DIR ?? resolve(repoRoot, ".dev-data");
  const staticDir =
    process.env.TASKBOOK_WEB_DIR ?? resolve(repoRoot, "apps/web/dist");
  const port = process.env.TASKBOOK_PORT
    ? Number(process.env.TASKBOOK_PORT)
    : DEFAULT_HOST_PORT;
  const host = await startHost({ dataDir, staticDir, port, version: VERSION });
  console.log(`[host] Taskbook host ${VERSION}`);
  console.log(`[host]   data      ${dataDir}`);
  console.log(`[host]   api       ${host.url}/api/health`);
  console.log(`[host]   events    ${host.url}/api/events`);
  console.log(
    `[host]   mcp       ${host.url}/mcp (token in ${dataDir}/mcp-token)`,
  );
  console.log(`[host]   app       ${host.url}/`);

  const shutdown = async () => {
    console.log("\n[host] shutting down");
    await host.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error(
    "[host] failed to start:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
