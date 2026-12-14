/**
 * Ad-hoc sign the packaged app (copied from Planner).
 *
 * electron-builder's `identity` only takes the name of a real certificate.
 * Without any signature an Apple Silicon Mac reports the app as "damaged and
 * can't be opened"; an ad-hoc signature makes the bundle internally consistent
 * (it is still not trusted: the user clears Gatekeeper once, see
 * FOR-TESTERS.md). Runs before the .dmg and .zip are assembled.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export default async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;

  // A universal build packs x64 and arm64 into "-temp" directories and lipos
  // them together afterwards; only the merged bundle is signed.
  if (context.appOutDir.endsWith("-temp")) return;

  const appPath = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  );

  console.log(`[taskbook] ad-hoc signing ${appPath}`);
  execFileSync(
    "codesign",
    ["--force", "--deep", "--sign", "-", "--timestamp=none", appPath],
    { stdio: "inherit" },
  );
  execFileSync("codesign", ["--verify", "--deep", "--strict", appPath], {
    stdio: "inherit",
  });
}
