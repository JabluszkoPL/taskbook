/**
 * Bundle the Electron main and preload scripts (adapted from Planner).
 *
 * A bundler rather than plain `tsc`: the workspace packages are published as
 * TypeScript source with extensionless imports, and the main process imports
 * @taskbook/host (and through it node:sqlite) directly. Electron and Node
 * built-ins stay external so the runtime provides them. The version comes from
 * the workspace root package.json, the same one the host reports; so does the
 * `repository` the update check asks for releases (electron/updates.ts).
 */
import { build } from "esbuild";
import { readFileSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });

const rootPackage = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

const common = {
  bundle: true,
  platform: "node",
  // Electron 38 ships Node 22.
  target: "node22",
  format: "cjs",
  sourcemap: true,
  external: ["electron"],
  logLevel: "info",
  define: {
    __TASKBOOK_VERSION__: JSON.stringify(rootPackage.version ?? "0.0.0"),
    __TASKBOOK_REPOSITORY__: JSON.stringify(rootPackage.repository ?? null),
  },
};

await build({
  ...common,
  entryPoints: ["electron/main.ts"],
  outfile: "dist/main.cjs",
});

// Sandboxed preload: may only require("electron"); everything else is inlined.
await build({
  ...common,
  entryPoints: ["electron/preload.ts"],
  outfile: "dist/preload.cjs",
});
