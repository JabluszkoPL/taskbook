/**
 * Make sure the Electron binary is unpacked in node_modules (macOS).
 *
 * Electron's own postinstall downloads a zip into ~/Library/Caches/electron
 * and unpacks it with extract-zip. Under Node 26 that unpack never settles,
 * Node exits 0 with nothing written, and `electron .` later fails with
 * "Electron failed to install correctly". This script notices the empty
 * dist/, runs Electron's installer once more to get the zip into the cache if
 * it is not there, and unpacks it with `ditto` (which keeps the framework
 * symlinks). A no-op when Electron is already installed or off macOS.
 *
 * Runs as apps/desktop's postinstall and before `pnpm dev`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

if (process.platform !== "darwin") process.exit(0);

const require = createRequire(import.meta.url);
let pkgDir;
try {
  pkgDir = dirname(require.resolve("electron/package.json"));
} catch {
  process.exit(0); // Not installed (yet): nothing to fix.
}

const { version } = JSON.parse(
  readFileSync(join(pkgDir, "package.json"), "utf8"),
);
const platformPath = "Electron.app/Contents/MacOS/Electron";
const dist = join(pkgDir, "dist");

function installed() {
  try {
    return (
      readFileSync(join(dist, "version"), "utf8").replace(/^v/, "").trim() ===
        version &&
      readFileSync(join(pkgDir, "path.txt"), "utf8") === platformPath &&
      existsSync(join(dist, platformPath))
    );
  } catch {
    return false;
  }
}

if (installed()) process.exit(0);

const arch = process.env.npm_config_arch || process.arch;
const zipName = `electron-v${version}-darwin-${arch}.zip`;
const cacheRoot =
  process.env.electron_config_cache ||
  join(homedir(), "Library/Caches/electron");

/** @electron/get keeps each zip in a hashed folder under the cache root. */
function cachedZip() {
  if (!existsSync(cacheRoot)) return null;
  for (const entry of readdirSync(cacheRoot)) {
    const candidate = join(cacheRoot, entry, zipName);
    if (existsSync(candidate)) return candidate;
  }
  const flat = join(cacheRoot, zipName);
  return existsSync(flat) ? flat : null;
}

let zip = cachedZip();
if (!zip) {
  console.log(
    `[ensure-electron] ${zipName} not cached; running Electron's installer`,
  );
  spawnSync(process.execPath, [join(pkgDir, "install.js")], {
    cwd: pkgDir,
    stdio: "inherit",
  });
  if (installed()) process.exit(0);
  zip = cachedZip();
}
if (!zip) {
  console.error(
    `[ensure-electron] could not find ${zipName} in ${cacheRoot}. ` +
      "Reinstall with a Node 22 LTS, or download it there by hand.",
  );
  process.exit(1);
}

execFileSync("ditto", ["-x", "-k", zip, dist]);
writeFileSync(join(pkgDir, "path.txt"), platformPath);
if (!installed()) {
  console.error(
    `[ensure-electron] unpacked ${zip} but ${dist} is still incomplete`,
  );
  process.exit(1);
}
console.log(`[ensure-electron] unpacked Electron ${version} from ${zip}`);
