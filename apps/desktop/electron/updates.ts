/**
 * Update check, the pure half (adapted from Planner's releases.ts).
 *
 * Taskbook is released as GitHub releases tagged `v<semver>` on the
 * repository named in the root package.json's `repository` field. The Mac app
 * asks GitHub for the latest release now and then; when it is newer than the
 * running version the menus offer to download it, and the download opens in
 * the default browser. Nothing is installed in place: the builds are ad-hoc
 * signed, so the user drags the new app into Applications as the first time.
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

/** The one API call the check makes. Fixed host, fixed shape. */
export function latestReleaseApiUrl(repoSlug: string): string {
  return `https://api.github.com/repos/${repoSlug}/releases/latest`;
}

export function releasesPageUrl(repoSlug: string): string {
  return `https://github.com/${repoSlug}/releases`;
}

/* -------------------------------- releases -------------------------------- */

export interface LatestRelease {
  /** Version without the leading `v`, e.g. "0.2.0". */
  version: string;
  tag: string;
  /** The release's page on github.com (notes, every asset). */
  pageUrl: string;
  /**
   * What "Download" opens: the .dmg, else the Mac .zip, else the release
   * page when the release has no Mac build attached.
   */
  downloadUrl: string;
  /** Name of the file `downloadUrl` fetches; null when it is the page. */
  downloadName: string | null;
}

/**
 * Read GitHub's `releases/latest` response. That endpoint never returns
 * drafts or prereleases; they are rejected here too in case a caller passes
 * an entry from the full list.
 *
 * Links are only accepted when they point into this repository's own pages
 * and release downloads, so a response that named another host is never
 * handed to the browser.
 */
export function parseLatestRelease(
  body: unknown,
  repoSlug: string,
): LatestRelease | null {
  if (typeof body !== "object" || body === null) return null;
  const r = body as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  const tag = typeof r.tag_name === "string" ? r.tag_name.trim() : "";
  if (!parseVersion(tag)) return null;
  const version = tag.replace(/^v/, "");

  const repoPrefix = `https://github.com/${repoSlug}/`;
  const downloadPrefix = `${repoPrefix}releases/download/`;
  const assets: { name: string; url: string }[] = [];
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
      assets.push({ name, url });
    }
  }

  const htmlUrl = typeof r.html_url === "string" ? r.html_url : "";
  const pageUrl = htmlUrl.startsWith(repoPrefix)
    ? htmlUrl
    : releasesPageUrl(repoSlug);
  const build =
    assets.find((a) => /\.dmg$/i.test(a.name)) ??
    assets.find((a) => /-mac\.zip$/i.test(a.name)) ??
    null;
  return {
    version,
    tag,
    pageUrl,
    downloadUrl: build?.url ?? pageUrl,
    downloadName: build?.name ?? null,
  };
}

/* ---------------------------------- state --------------------------------- */

export type UpdateStatus =
  /** Not checked yet. */
  "idle" | "checking" | "up-to-date" | "available" | "error";

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  /** The newer release, when `status` is "available". */
  latest: LatestRelease | null;
  /** What went wrong ("error"), or a note such as "no releases yet". */
  message: string | null;
  /** ISO time of the last finished check. */
  checkedAt: string | null;
}

export function initialUpdateState(currentVersion: string): UpdateState {
  return {
    status: "idle",
    currentVersion,
    latest: null,
    message: null,
    checkedAt: null,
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
  fetch: Fetch;
  now?: () => Date;
}): Promise<UpdateState> {
  const now = input.now ?? (() => new Date());
  const base = initialUpdateState(input.currentVersion);
  const done = (patch: Partial<UpdateState>): UpdateState => ({
    ...base,
    ...patch,
    checkedAt: now().toISOString(),
  });
  let res: Awaited<ReturnType<Fetch>>;
  try {
    res = await input.fetch(latestReleaseApiUrl(input.repo), {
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
  const latest = parseLatestRelease(body, input.repo);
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

/* ----------------------------------- UI ----------------------------------- */

/** The update line in the app menu and the menu-bar menu. */
export function updateMenuItem(state: UpdateState): {
  label: string;
  action: "check" | "download" | "none";
} {
  switch (state.status) {
    case "checking":
      return { label: "Checking for Updates…", action: "none" };
    case "available":
      return state.latest
        ? {
            label: `Download Taskbook ${state.latest.version}…`,
            action: "download",
          }
        : { label: "Check for Updates…", action: "check" };
    default:
      return { label: "Check for Updates…", action: "check" };
  }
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
  actions: ("download" | "notes" | "releases" | "close")[];
}

/** What a check from the menu shows when it finishes. */
export function updateDialog(state: UpdateState): UpdateDialog {
  if (state.status === "available" && state.latest) {
    const file = state.latest.downloadName;
    return {
      type: "info",
      message: `Taskbook ${state.latest.version} is available`,
      detail:
        `You have ${state.currentVersion}. ` +
        (file
          ? `Download opens ${file} in your browser; drag Taskbook from it into Applications to replace this version. Your data stays where it is.`
          : "Download opens the release page; this release has no Mac build attached yet."),
      buttons: ["Download", "Release Notes", "Later"],
      actions: ["download", "notes", "close"],
    };
  }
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
