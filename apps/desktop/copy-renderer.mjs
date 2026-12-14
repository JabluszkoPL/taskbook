/**
 * Copy the web app's production build (apps/web/dist) in as renderer/, which
 * the host inside the app serves at http://127.0.0.1:5291/.
 *
 * Without a web build the app still packages: renderer/ is left empty and the
 * host answers `/` with a short "web app is not built" page.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const source = resolve("../web/dist");
const target = resolve("renderer");

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

if (existsSync(join(source, "index.html"))) {
  cpSync(source, target, { recursive: true });
  console.log(`[taskbook] renderer <- ${source}`);
} else {
  console.warn(
    `[taskbook] ${source} has no index.html: packaging without the web app.\n` +
      `           Build it first with \`pnpm build:web\` (pnpm build:mac does).`,
  );
}
