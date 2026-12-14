/**
 * Bundle the standalone host (adapted from Planner's apps/server/build.mjs).
 *
 * The workspace packages are published as TypeScript source and use
 * extensionless imports, which plain Node can't run; bundling sidesteps that
 * and leaves one file, dist/host.cjs. `--watch` rebuilds and restarts on
 * change; that is what `pnpm dev:host` uses.
 */
import { build, context } from "esbuild";
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
const outfile = "dist/host.cjs";

rmSync("dist", { recursive: true, force: true });

// The workspace root package.json holds the one version.
const rootPackage = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

const options = {
  entryPoints: ["src/main.ts"],
  outfile,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  logLevel: "info",
  define: {
    __TASKBOOK_VERSION__: JSON.stringify(rootPackage.version ?? "0.0.0"),
  },
};

if (!watch) {
  await build(options);
  process.exit(0);
}

let child = null;
const restart = () => {
  child?.kill();
  child = spawn(process.execPath, ["--enable-source-maps", outfile], {
    stdio: "inherit",
  });
};

const ctx = await context({
  ...options,
  plugins: [
    {
      name: "restart",
      setup(b) {
        b.onEnd((result) => {
          if (result.errors.length === 0) restart();
        });
      },
    },
  ],
});
await ctx.watch();

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child?.kill();
    void ctx.dispose().then(() => process.exit(0));
  });
}
