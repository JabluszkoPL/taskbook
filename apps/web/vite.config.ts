import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** The one version lives in the workspace root's package.json. */
const rootPackage = JSON.parse(
  readFileSync(resolve(__dirname, "../../package.json"), "utf8"),
) as { version?: string };

/** The host (`pnpm dev:host`): REST, live events (SSE) and /mcp. */
const HOST = "http://127.0.0.1:5291";

export default defineConfig({
  plugins: [react()],
  define: {
    __TASKBOOK_VERSION__: JSON.stringify(rootPackage.version ?? "0.0.0"),
  },
  // Absolute asset URLs: the host serves index.html for client routes such as
  // /projects/abc/board, where relative ones would resolve under that path.
  base: "/",
  server: {
    // 127.0.0.1, not localhost: the desktop app's dev mode loads this exact
    // address.
    host: "127.0.0.1",
    port: 5290,
    strictPort: true,
    proxy: {
      "/api": { target: HOST },
      "/mcp": { target: HOST },
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    css: false,
    // Newer Node has its own global `localStorage`, which shadows jsdom's
    // and is undefined without `--localstorage-file`. Turn Node's off.
    poolOptions: {
      forks: {
        execArgv: process.allowedNodeEnvironmentFlags.has(
          "--experimental-webstorage",
        )
          ? ["--no-experimental-webstorage"]
          : [],
      },
    },
  },
});
