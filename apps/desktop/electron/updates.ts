/**
 * Update check, the pure half (adapted from Planner's releases.ts).
 *
 * Taskbook is released as GitHub releases tagged `v<semver>` on the
 * repository named in the root package.json's `repository` field. The Mac app
 * asks GitHub for the latest release now and then; when it is newer than the
 * running version the menus offer to install it. Installing downloads the
 * release's Mac .zip, checks it (size, GitHub's sha256 digest, version,
 * signature), quits, swaps the new bundle in for the running one and opens it
 * (SWAP_SCRIPT). Electron's own autoUpdater needs a Developer ID signature,
 * which the ad-hoc signed builds do not have. When the app cannot replace
 * itself (run from the disk image, translocated, or a folder it cannot write)
 * the download opens in the default browser instead.
 *
 * Everything here is free of Electron and does no I/O except through the
 * `fetch` it is handed, so it can be tested. main.ts carries it out.
 */

/* -------------------------------- versions -------------------------------- */

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  /** Dot-separated prerelease identifiers; empty for a normal release. */
  pre: string[];
}

const VERSION_RE =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(input: string): ParsedVersion | null {
  const m = VERSION_RE.exec(input.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split(".") : [],
  };
}

/** Semver precedence: negative if `a < b`, positive if `a > b`, 0 if equal. */
export function compareVersions(a: ParsedVersion, b: ParsedVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  // A release outranks any of its own prereleases.
  if (a.pre.length === 0 || b.pre.length === 0) {
    return b.pre.length - a.pre.length;
  }
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      if (Number(x) !== Number(y)) return Number(x) - Number(y);
    } else if (xn !== yn) {
      return xn ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/**
 * True only when both parse and `candidate` is strictly newer. A tag that
 * does not parse is never "newer": the check must not nag about a release it
 * cannot reason about.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const c = parseVersion(candidate);
  const k = parseVersion(current);
  if (!c || !k) return false;
  return compareVersions(c, k) > 0;
}

/* ------------------------------- repository ------------------------------- */

/**
 * `owner/repo` from whatever a package.json `repository` field holds:
 * "github:owner/repo", "owner/repo", or a github.com URL (https, git+https,
 * ssh), with or without `.git`. Null for anything else (no update checks).
 */
export function githubRepoSlug(repository: unknown): string | null {
  const raw =
    typeof repository === "string"
      ? repository
      : typeof repository === "object" && repository !== null
        ? (repository as { url?: unknown }).url
        : undefined;
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const patterns = [
    /^github:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/,
    /^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/,
    /^(?:git\+)?https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/,
    /^(?:git\+)?ssh:\/\/git@github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?$/,
    /^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/,
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m) return `${m[1]}/${m[2]}`;
  }
  return null;
}

/**
 * Where releases are read from: GitHub's API and github.com. Tests point it at
 * a local fake with TASKBOOK_UPDATE_FEED (see updateFeed).
 */
export interface UpdateFeed {
  api: string;
  web: string;
}

export const GITHUB_FEED: UpdateFeed = {
  api: "https://api.github.com",
  web: "https://github.com",
};

/**
 * TASKBOOK_UPDATE_FEED=http://127.0.0.1:<port> serves both the API and the
 * downloads from one local server, to try the update flow without a real
 * release. Only loopback is accepted, so the override can never send the app
 * to another host for its code.
 */
export function updateFeed(override: string | undefined): UpdateFeed {
  if (!override) return GITHUB_FEED;
  try {
    const url = new URL(override);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (!loopback || (url.protocol !== "http:" && url.protocol !== "https:"))
      return GITHUB_FEED;
    return { api: url.origin, web: url.origin };
  } catch {
    return GITHUB_FEED;
  }
}

/** The one API call the check makes. Fixed host, fixed shape. */
export function latestReleaseApiUrl(
  repoSlug: string,
  feed: UpdateFeed = GITHUB_FEED,
): string {
  return `${feed.api}/repos/${repoSlug}/releases/latest`;
}

export function releasesPageUrl(
  repoSlug: string,
  feed: UpdateFeed = GITHUB_FEED,
): string {
  return `${feed.web}/${repoSlug}/releases`;
}

/* -------------------------------- releases -------------------------------- */

export interface LatestRelease {
  /** Version without the leading `v`, e.g. "0.2.0". */
  version: string;
  tag: string;
  /** The release's page on github.com (notes, every asset). */
  pageUrl: string;
  /**
   * What "Download" opens: the .dmg for this Mac's chip, else the Mac .zip,
   * else the release page when the release has no Mac build attached.
   */
  downloadUrl: string;
  /** Name of the file `downloadUrl` fetches; null when it is the page. */
  downloadName: string | null;
  /** The Mac .zip an in-place install unpacks; null when there is none. */
  install: ReleaseArchive | null;
}

export interface ReleaseArchive {
  name: string;
  url: string;
  /** Bytes, as GitHub reports them; null when unknown. */
  size: number | null;
  /** Lower-case hex sha256 from GitHub's asset digest; null when absent. */
  sha256: string | null;
}

/** The chips a release builds for, as `process.arch` names them. */
export type MacArch = "arm64" | "x64";

/**
 * The chip whose build this Mac should install. An Intel build running under
 * Rosetta on Apple Silicon moves to the arm64 build; an unknown chip gets
 * universal files only.
 */
export function macArch(
  processArch: string,
  translated: boolean,
): MacArch | undefined {
  if (translated || processArch === "arm64") return "arm64";
  if (processArch === "x64") return "x64";
  return undefined;
}

/** Files built for one chip end in `-arm64.<ext>` or `-x64.<ext>`. */
const CHIP_FILE = /-(arm64|x64)\.(dmg|zip)$/i;

/**
 * Read GitHub's `releases/latest` response. That endpoint never returns
 * drafts or prereleases; they are rejected here too in case a caller passes
 * an entry from the full list.
 *
 * Releases from v0.1.20 have one build per chip (`Taskbook-<v>-arm64.zip`,
 * `-x64.zip`, and a .dmg of each); older ones one universal build
 * (`-universal-mac.zip`, `-universal.dmg`). This takes the files for `arch`,
 * else the universal ones, and never another chip's. With no `arch` only
 * universal files count.
 *
 * Links are only accepted when they point into this repository's own pages
 * and release downloads, so a response that named another host is never
 * handed to the browser.
 */
export function parseLatestRelease(
  body: unknown,
  repoSlug: string,
  feed: UpdateFeed = GITHUB_FEED,
  arch?: MacArch,
): LatestRelease | null {
  if (typeof body !== "object" || body === null) return null;
  const r = body as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  const tag = typeof r.tag_name === "string" ? r.tag_name.trim() : "";
  if (!parseVersion(tag)) return null;
  const version = tag.replace(/^v/, "");

  const repoPrefix = `${feed.web}/${repoSlug}/`;
  const downloadPrefix = `${repoPrefix}releases/download/`;
  const assets: ReleaseArchive[] = [];
  if (Array.isArray(r.assets)) {
    for (const a of r.assets) {
      if (typeof a !== "object" || a === null) continue;
      const v = a as Record<string, unknown>;
      const name = typeof v.name === "string" ? v.name : "";
      const url =
        typeof v.browser_download_url === "string"
          ? v.browser_download_url
          : "";
      if (!name || !url.startsWith(downloadPrefix)) continue;
      const size =
        typeof v.size === "number" && Number.isSafeInteger(v.size) && v.size > 0
          ? v.size
          : null;
      const digest =
        typeof v.digest === "string"
          ? /^sha256:([0-9a-f]{64})$/i.exec(v.digest.trim())
          : null;
      assets.push({
        name,
        url,
        size,
        sha256: digest ? digest[1]!.toLowerCase() : null,
      });
    }
  }

  const htmlUrl = typeof r.html_url === "string" ? r.html_url : "";
  const pageUrl = htmlUrl.startsWith(repoPrefix)
    ? htmlUrl
    : releasesPageUrl(repoSlug, feed);
  const chip = (ext: "dmg" | "zip") =>
    arch
      ? assets.find((a) => a.name.toLowerCase().endsWith(`-${arch}.${ext}`))
      : undefined;
  const zip =
    chip("zip") ?? assets.find((a) => /-mac\.zip$/i.test(a.name)) ?? null;
  const build =
    chip("dmg") ??
    assets.find((a) => /\.dmg$/i.test(a.name) && !CHIP_FILE.test(a.name)) ??
    zip;
  return {
    version,
    tag,
    pageUrl,
    downloadUrl: build?.url ?? pageUrl,
    downloadName: build?.name ?? null,
    install: zip,
  };
}

/* ---------------------------------- state --------------------------------- */

export type UpdateStatus =
  /** Not checked yet. */
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  /** Fetching `latest.install`; `progress` says how far. */
  | "downloading"
  /** Downloaded, unpacked and checked; waiting for the user to restart. */
  | "ready"
  /** Restarting: quitting so the new bundle can replace this one. */
  | "installing"
  /** The download or its checks failed; `message` says why, `latest` stays. */
  | "failed"
  /** The check itself failed. */
  | "error";

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  /** The newer release, when `status` is "available". */
  latest: LatestRelease | null;
  /** What went wrong ("error"), or a note such as "no releases yet". */
  message: string | null;
  /** ISO time of the last finished check. */
  checkedAt: string | null;
  /** 0..1 while "downloading" with a known size, else null. */
  progress: number | null;
}

export function initialUpdateState(currentVersion: string): UpdateState {
  return {
    status: "idle",
    currentVersion,
    latest: null,
    message: null,
    checkedAt: null,
    progress: null,
  };
}

/** First automatic check after launch, then every six hours. */
export const FIRST_CHECK_DELAY_MS = 30_000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;

export type UpdateSkip = {
  kind: "skip";
  reason: "no-repo" | "not-packaged" | "disabled";
};

/**
 * Whether the app checks by itself. Only a packaged app does (a development
 * build's version says nothing about what is installed), and only with a
 * repository to ask; TASKBOOK_UPDATES=off turns it off. A check from the
 * menu only needs the repository.
 */
export function automaticChecks(input: {
  repo: string | null;
  packaged: boolean;
  disabled?: boolean;
}): { kind: "schedule" } | UpdateSkip {
  if (!input.repo) return { kind: "skip", reason: "no-repo" };
  if (input.disabled) return { kind: "skip", reason: "disabled" };
  if (!input.packaged) return { kind: "skip", reason: "not-packaged" };
  return { kind: "schedule" };
}

type Fetch = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Ask GitHub once and say where that leaves this version. Never throws: a
 * failure is an "error" state with a message for the user.
 */
export async function checkForUpdate(input: {
  repo: string;
  currentVersion: string;
  /** This Mac's chip: picks the release's files built for it. */
  arch?: MacArch;
  fetch: Fetch;
  feed?: UpdateFeed;
  now?: () => Date;
}): Promise<UpdateState> {
  const feed = input.feed ?? GITHUB_FEED;
  const now = input.now ?? (() => new Date());
  const base = initialUpdateState(input.currentVersion);
  const done = (patch: Partial<UpdateState>): UpdateState => ({
    ...base,
    ...patch,
    checkedAt: now().toISOString(),
  });
  let res: Awaited<ReturnType<Fetch>>;
  try {
    res = await input.fetch(latestReleaseApiUrl(input.repo, feed), {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `Taskbook/${input.currentVersion}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return done({
      status: "error",
      message: "Could not reach GitHub. Check the connection and try again.",
    });
  }
  // No release published yet (or the repository is private / renamed).
  if (res.status === 404) {
    return done({
      status: "up-to-date",
      message: "No releases published yet.",
    });
  }
  if (res.status === 403 || res.status === 429) {
    return done({
      status: "error",
      message: "GitHub is limiting requests right now. Try again later.",
    });
  }
  if (!res.ok) {
    return done({
      status: "error",
      message: `GitHub answered ${res.status}. Try again later.`,
    });
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const latest = parseLatestRelease(body, input.repo, feed, input.arch);
  if (!latest) {
    return done({
      status: "error",
      message: "The latest release on GitHub could not be read.",
    });
  }
  return isNewerVersion(latest.version, input.currentVersion)
    ? done({ status: "available", latest })
    : done({ status: "up-to-date" });
}

/* --------------------------------- install -------------------------------- */

/** `/Applications/Taskbook.app` from its executable's path; null outside one. */
export function appBundleFromExecPath(execPath: string): string | null {
  const m = /^(\/.+?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath);
  return m ? m[1]! : null;
}

export type InstallPlan =
  | { kind: "install"; bundlePath: string }
  | {
      kind: "browser";
      reason:
        | "not-mac"
        | "not-packaged"
        | "no-archive"
        | "no-bundle"
        | "disk-image"
        | "translocated"
        | "not-writable";
    };

/**
 * Whether "Install" can replace the running app, or has to hand the download
 * to the browser. `writable` is asked only for a bundle that passed the rest:
 * it says whether the bundle and the folder holding it can be changed.
 */
export function installPlan(input: {
  platform: string;
  packaged: boolean;
  execPath: string;
  latest: LatestRelease | null;
  writable: (bundlePath: string) => boolean;
}): InstallPlan {
  const browser = (
    reason: Extract<InstallPlan, { kind: "browser" }>["reason"],
  ) => ({ kind: "browser", reason }) as const;
  if (input.platform !== "darwin") return browser("not-mac");
  if (!input.packaged) return browser("not-packaged");
  if (!input.latest?.install) return browser("no-archive");
  const bundlePath = appBundleFromExecPath(input.execPath);
  if (!bundlePath) return browser("no-bundle");
  // Started straight from the .dmg, or from Downloads under Gatekeeper's
  // App Translocation (a random read-only copy): nothing there to replace.
  if (bundlePath.startsWith("/Volumes/")) return browser("disk-image");
  if (bundlePath.includes("/AppTranslocation/")) return browser("translocated");
  if (!input.writable(bundlePath)) return browser("not-writable");
  return { kind: "install", bundlePath };
}

/**
 * The reason a download failed, for the update button's tooltip: Chromium's
 * network codes (net::ERR_...) become a plain sentence with the code kept.
 */
export function downloadFailureMessage(raw: string): string {
  const text = raw.trim();
  const net = /^net::(ERR_[A-Z_]+)/.exec(text);
  if (net)
    return `The download was interrupted (${net[1]}). Check the connection and try again.`;
  if (!text) return "The update could not be downloaded.";
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Download progress as a whole percentage, or null when the size is unknown. */
export function downloadProgress(
  received: number,
  total: number | null,
): number | null {
  if (!total || total <= 0) return null;
  return Math.min(1, Math.max(0, received / total));
}

/**
 * Swaps the new bundle in once the running app has exited. Run detached as
 * `sh -c SWAP_SCRIPT sh <pid> <target> <staged> <workDir> <relaunch> [open args...]`:
 *
 * - waits (up to a minute) for `<pid>` to end, so nothing has the old bundle
 *   open and the port and data are free;
 * - moves the old bundle aside, moves `<staged>` to `<target>`, and only then
 *   deletes the old one; if the move fails the old bundle goes back;
 * - deletes `<workDir>` (the download) and, when `<relaunch>` is 1, opens
 *   `<target>`, whichever version ended up there: `open <open args...>` when
 *   any are given (logic.ts relaunchOpenArgs: `-g <target> --args --hidden`
 *   to come back in the background), else `open <target>`.
 *
 * Arguments are positional, never spliced into the script, so paths with
 * spaces or quotes are safe.
 */
export const SWAP_SCRIPT = `
pid="$1"; target="$2"; staged="$3"; work="$4"; relaunch="$5"
shift 5
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 600 ]; then rm -rf "$work"; exit 1; fi
  sleep 0.1
done
backup="$target.old-$$"
if mv "$target" "$backup"; then
  if mv "$staged" "$target"; then
    rm -rf "$backup"
  else
    mv "$backup" "$target"
  fi
fi
rm -rf "$work"
if [ "$relaunch" = "1" ]; then
  if [ "$#" -gt 0 ]; then open "$@"; else open "$target"; fi
fi
`;

/* ----------------------------------- UI ----------------------------------- */

/**
 * The update line in the app menu and the menu-bar menu. `canInstall` says
 * whether the app can replace itself (installPlan). Each line does what it
 * says, without a dialog in between: "download" fetches the update (or opens
 * it in the browser when the app cannot replace itself), "restart" installs
 * the downloaded one and relaunches.
 */
export function updateMenuItem(
  state: UpdateState,
  canInstall = false,
): {
  label: string;
  action: "check" | "download" | "restart" | "none";
} {
  const version = state.latest?.version ?? "";
  switch (state.status) {
    case "checking":
      return { label: "Checking for Updates…", action: "none" };
    case "downloading":
      return {
        label:
          `Downloading Taskbook ${version}…` +
          (state.progress === null
            ? ""
            : ` ${Math.floor(state.progress * 100)}%`),
        action: "none",
      };
    case "ready":
      return { label: `Restart to Update to ${version}`, action: "restart" };
    case "installing":
      return { label: `Installing Taskbook ${version}…`, action: "none" };
    case "failed":
      return state.latest
        ? { label: `Update Failed - Try Again`, action: "download" }
        : { label: "Check for Updates…", action: "check" };
    case "available":
      return state.latest
        ? {
            label: `${canInstall ? "Update to" : "Download"} Taskbook ${version}`,
            action: "download",
          }
        : { label: "Check for Updates…", action: "check" };
    default:
      return { label: "Check for Updates…", action: "check" };
  }
}

/**
 * What the sidebar's update button shows, sent to the page as is. Nothing
 * while there is no newer release; then an arrow ("available", a click
 * downloads, or opens the browser when `install` is false), progress
 * ("downloading"), a restart icon ("ready", a click asks to restart),
 * "installing" while quitting, and "failed" with the reason and a retry.
 */
export type UpdateView =
  | { kind: "none" }
  | { kind: "available"; version: string; install: boolean }
  | { kind: "downloading"; version: string; progress: number | null }
  | { kind: "ready"; version: string }
  | { kind: "installing"; version: string }
  | { kind: "failed"; version: string; message: string };

export function updateView(state: UpdateState, canInstall = false): UpdateView {
  const latest = state.latest;
  if (!latest) return { kind: "none" };
  const version = latest.version;
  switch (state.status) {
    // A later check, even a failed one, keeps offering what an earlier one found.
    case "available":
    case "checking":
    case "error":
      return { kind: "available", version, install: canInstall };
    case "downloading":
      return { kind: "downloading", version, progress: state.progress };
    case "ready":
      return { kind: "ready", version };
    case "installing":
      return { kind: "installing", version };
    case "failed":
      return {
        kind: "failed",
        version,
        message: state.message ?? "The update could not be downloaded.",
      };
    default:
      return { kind: "none" };
  }
}

/**
 * What Settings > About's "Check for updates" says after a check: up to date
 * (with a note such as "no releases yet"), a newer version (the update
 * button and About then offer it through UpdateView), the check failed, or
 * this build has no update checks (no repository).
 */
export type UpdateCheckResult =
  | { kind: "current"; version: string; note: string | null }
  | { kind: "newer"; version: string }
  | { kind: "error"; message: string }
  | { kind: "off" };

export function updateCheckResult(
  state: UpdateState,
  enabled = true,
): UpdateCheckResult {
  if (!enabled) return { kind: "off" };
  // A failed check still offers what an earlier one found (updateView).
  if (state.latest && updateView(state).kind !== "none")
    return { kind: "newer", version: state.latest.version };
  if (state.status === "error")
    return { kind: "error", message: state.message ?? "Something went wrong." };
  return {
    kind: "current",
    version: state.currentVersion,
    note: state.message,
  };
}

/**
 * A notification for an automatic check's news, once per version: a later
 * check (or the next launch) finding the same release stays quiet; the menus
 * still offer it.
 */
export function shouldNotify(
  state: UpdateState,
  lastNotifiedVersion: string | null,
): boolean {
  return (
    state.status === "available" &&
    !!state.latest &&
    state.latest.version !== lastNotifiedVersion
  );
}

export interface UpdateDialog {
  type: "info" | "warning";
  message: string;
  detail: string;
  /** Button labels, first is the default; `actions` matches them by index. */
  buttons: string[];
  actions: ("releases" | "close")[];
}

/**
 * What "Check for Updates…" shows when there is nothing to update to. A
 * found update shows no dialog: the sidebar's update button offers it.
 */
export function updateDialog(state: UpdateState): UpdateDialog {
  if (state.status === "error") {
    return {
      type: "warning",
      message: "Could not check for updates",
      detail: state.message ?? "Something went wrong.",
      buttons: ["OK", "Open Releases Page"],
      actions: ["close", "releases"],
    };
  }
  return {
    type: "info",
    message: "Taskbook is up to date",
    detail:
      `You have ${state.currentVersion}, the latest version.` +
      (state.message ? ` ${state.message}` : ""),
    buttons: ["OK", "Open Releases Page"],
    actions: ["close", "releases"],
  };
}
