# Releasing

A release is a version bump. The root `package.json` `version` is the only
number: the Mac app reads it at build time and electron-builder names the files
from it.

```bash
# edit "version" in package.json, e.g. 0.1.0 -> 0.2.0
git commit -am "Release v0.2.0"
git push
```

That push changes `package.json` on `main`, which runs
[`.github/workflows/release.yml`](../.github/workflows/release.yml):

1. **version** (Mikrus): reads the version and stops if tag `v<version>`
   already exists, so other edits to `package.json` release nothing.
2. **check** (Mikrus): typecheck, lint, format check, tests, web build.
3. **mac** (GitHub's macOS runner): `pnpm build:mac` and
   `gh release create v<version>` with the universal `.dmg`, the `-mac.zip`
   and `FOR-TESTERS.md`. The release creates the tag.

A failed run can be re-run from the Actions tab, or started by hand with
**Run workflow** (`workflow_dispatch`); it releases whatever version `main`
has, if that tag does not exist yet. Edit the generated notes on GitHub
afterwards if you want.

Nothing is built on a developer's Mac. Packaging needs macOS (`hdiutil` for the
disk image, `lipo` for the universal binary, `codesign` for the ad-hoc
signature), so that one job runs on GitHub's hosted macOS runner, as Planner's
does.

## How the Mac app updates itself

`apps/desktop/electron/updates.ts` asks
`https://api.github.com/repos/<repo>/releases/latest`, where `<repo>` comes
from the root `package.json` `repository` field (`JabluszkoPL/taskbook`). A
fork that changes the field updates from its own releases.

The app checks on its own (30 s after launch, then every six hours);
Settings > About's **Check for updates** and the menus' **Check for
Updates…** ask right away. A click on the sidebar's update button (or the
update line in the menus, or **Update now** in Settings > About) downloads the release's `Taskbook-<v>-universal-mac.zip` (so every release
needs it, with that name), checks its size and GitHub's sha256 digest, unpacks
it with `ditto` and checks the bundle's version and ad-hoc signature. The
button then shows a restart icon and asks to restart; on yes the app quits and
a detached `sh` script (`SWAP_SCRIPT`) waits for the old process to end, swaps
the bundle in place and opens it (in the background when no window was open).

To try the flow without a release, run a local server that answers
`/repos/<repo>/releases/latest` and serves the zip, and start the app with
`TASKBOOK_UPDATE_FEED=http://127.0.0.1:<port>` (loopback only), plus
`TASKBOOK_DATA_DIR` and `TASKBOOK_PORT` so real data is never touched; a
relaunch keeps those `TASKBOOK_*` variables. Electron's
`autoUpdater` is not used: it needs a Developer ID signature. A copy run from
the disk image, a translocated copy or one in a folder the user cannot write
opens the `.dmg` in the browser instead.

## CI on Mikrus

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs the same checks
on every push to `main` on the `mikrus-ted144-taskbook` runner (labels:
`self-hosted, Linux, X64, taskbook`), on the Mikrus server that runs
Planner's CI. Pull requests run on GitHub-hosted Ubuntu, so code from forks
never reaches the server. If Mikrus is unavailable, main CI and releases queue
until it returns.

The runner runs as the unprivileged `taskbook-ci` account (no sudo, no Docker
group), next to Planner's `planner-ci`. Its files and working copies live in
`/home/taskbook-ci/actions-runner`. As root, from that directory:
`./svc.sh status`, `./svc.sh stop`, `./svc.sh start`.

To install or replace it, as root on the server:
`bash scripts/mikrus-runner.sh <registration-token>` (the script says where
the one-hour token comes from).
