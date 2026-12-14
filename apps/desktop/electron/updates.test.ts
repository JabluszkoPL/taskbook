import {
  automaticChecks,
  checkForUpdate,
  githubRepoSlug,
  initialUpdateState,
  isNewerVersion,
  parseLatestRelease,
  shouldNotify,
  updateDialog,
  updateMenuItem,
  type UpdateState,
} from "./updates";

const REPO = "example/taskbook";
const DL = `https://github.com/${REPO}/releases/download/v0.2.0`;

function release(overrides: Record<string, unknown> = {}) {
  return {
    tag_name: "v0.2.0",
    html_url: `https://github.com/${REPO}/releases/tag/v0.2.0`,
    draft: false,
    prerelease: false,
    assets: [
      {
        name: "Taskbook-0.2.0-universal-mac.zip",
        browser_download_url: `${DL}/Taskbook-0.2.0-universal-mac.zip`,
      },
      {
        name: "Taskbook-0.2.0-universal.dmg",
        browser_download_url: `${DL}/Taskbook-0.2.0-universal.dmg`,
      },
    ],
    ...overrides,
  };
}

describe("versions", () => {
  it("compares semver, a release above its prereleases", () => {
    expect(isNewerVersion("v0.2.0", "0.1.0")).toBe(true);
    expect(isNewerVersion("0.10.0", "0.9.9")).toBe(true);
    expect(isNewerVersion("1.0.0", "1.0.0-beta.2")).toBe(true);
    expect(isNewerVersion("1.0.0-beta.10", "1.0.0-beta.2")).toBe(true);
    expect(isNewerVersion("0.1.0", "0.1.0")).toBe(false);
    expect(isNewerVersion("0.0.9", "0.1.0")).toBe(false);
  });

  it("never calls an unreadable tag newer", () => {
    expect(isNewerVersion("latest", "0.1.0")).toBe(false);
    expect(isNewerVersion("v2", "0.1.0")).toBe(false);
  });
});

describe("repository slug", () => {
  it.each([
    ["github:example/taskbook", REPO],
    ["example/taskbook", REPO],
    ["https://github.com/example/taskbook.git", REPO],
    ["git+https://github.com/example/taskbook", REPO],
    ["git@github.com:example/taskbook.git", REPO],
    [{ type: "git", url: "https://github.com/example/taskbook" }, REPO],
  ])("reads %j", (input, slug) => {
    expect(githubRepoSlug(input)).toBe(slug);
  });

  it("is null without a GitHub repository", () => {
    expect(githubRepoSlug(undefined)).toBeNull();
    expect(githubRepoSlug("")).toBeNull();
    expect(githubRepoSlug("https://gitlab.com/example/taskbook")).toBeNull();
  });
});

describe("latest release", () => {
  it("prefers the .dmg for the download", () => {
    expect(parseLatestRelease(release(), REPO)).toEqual({
      version: "0.2.0",
      tag: "v0.2.0",
      pageUrl: `https://github.com/${REPO}/releases/tag/v0.2.0`,
      downloadUrl: `${DL}/Taskbook-0.2.0-universal.dmg`,
      downloadName: "Taskbook-0.2.0-universal.dmg",
    });
  });

  it("falls back to the Mac zip, then to the release page", () => {
    const zipOnly = release({
      assets: [release().assets[0]],
    });
    expect(parseLatestRelease(zipOnly, REPO)?.downloadName).toBe(
      "Taskbook-0.2.0-universal-mac.zip",
    );
    const none = parseLatestRelease(release({ assets: [] }), REPO);
    expect(none?.downloadUrl).toBe(none?.pageUrl);
    expect(none?.downloadName).toBeNull();
  });

  it("ignores links outside this repository", () => {
    const parsed = parseLatestRelease(
      release({
        html_url: "https://evil.example/release",
        assets: [
          {
            name: "Taskbook.dmg",
            browser_download_url: "https://evil.example/Taskbook.dmg",
          },
          {
            name: "Other.dmg",
            browser_download_url:
              "https://github.com/someone-else/taskbook/releases/download/v1/Other.dmg",
          },
        ],
      }),
      REPO,
    );
    expect(parsed?.pageUrl).toBe(`https://github.com/${REPO}/releases`);
    expect(parsed?.downloadUrl).toBe(`https://github.com/${REPO}/releases`);
  });

  it("rejects drafts, prereleases and unreadable tags", () => {
    expect(parseLatestRelease(release({ draft: true }), REPO)).toBeNull();
    expect(parseLatestRelease(release({ prerelease: true }), REPO)).toBeNull();
    expect(
      parseLatestRelease(release({ tag_name: "nightly" }), REPO),
    ).toBeNull();
    expect(parseLatestRelease(null, REPO)).toBeNull();
  });
});

describe("automatic checks", () => {
  it("run only in a packaged app with a repository", () => {
    expect(automaticChecks({ repo: REPO, packaged: true })).toEqual({
      kind: "schedule",
    });
    expect(automaticChecks({ repo: null, packaged: true })).toEqual({
      kind: "skip",
      reason: "no-repo",
    });
    expect(automaticChecks({ repo: REPO, packaged: false })).toEqual({
      kind: "skip",
      reason: "not-packaged",
    });
    expect(
      automaticChecks({ repo: REPO, packaged: true, disabled: true }),
    ).toEqual({ kind: "skip", reason: "disabled" });
  });
});

describe("checkForUpdate", () => {
  const now = () => new Date("2026-12-14T10:00:00Z");
  const answer = (status: number, body: unknown = null) =>
    vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }));

  it("asks the repository's latest release", async () => {
    const fetch = answer(200, release());
    const state = await checkForUpdate({
      repo: REPO,
      currentVersion: "0.1.0",
      fetch,
      now,
    });
    expect(fetch).toHaveBeenCalledWith(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: "application/vnd.github+json",
        }),
      }),
    );
    expect(state.status).toBe("available");
    expect(state.latest?.version).toBe("0.2.0");
    expect(state.checkedAt).toBe("2026-12-14T10:00:00.000Z");
  });

  it("is up to date on the same or an older release", async () => {
    for (const current of ["0.2.0", "0.3.0"]) {
      const state = await checkForUpdate({
        repo: REPO,
        currentVersion: current,
        fetch: answer(200, release()),
        now,
      });
      expect(state.status).toBe("up-to-date");
      expect(state.latest).toBeNull();
    }
  });

  it("treats no release yet as up to date", async () => {
    const state = await checkForUpdate({
      repo: REPO,
      currentVersion: "0.1.0",
      fetch: answer(404),
      now,
    });
    expect(state).toMatchObject({
      status: "up-to-date",
      message: "No releases published yet.",
    });
  });

  it("reports network failures, rate limits and bad bodies", async () => {
    const offline = await checkForUpdate({
      repo: REPO,
      currentVersion: "0.1.0",
      fetch: vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
      now,
    });
    expect(offline.status).toBe("error");
    expect(offline.message).toMatch(/reach GitHub/);

    const limited = await checkForUpdate({
      repo: REPO,
      currentVersion: "0.1.0",
      fetch: answer(403),
      now,
    });
    expect(limited.message).toMatch(/limiting/);

    const garbled = await checkForUpdate({
      repo: REPO,
      currentVersion: "0.1.0",
      fetch: answer(200, { tag_name: 7 }),
      now,
    });
    expect(garbled.status).toBe("error");
  });
});

describe("menus, notifications and dialogs", () => {
  const latest = parseLatestRelease(release(), REPO)!;
  const available: UpdateState = {
    ...initialUpdateState("0.1.0"),
    status: "available",
    latest,
  };

  it("labels the menu line by state", () => {
    expect(updateMenuItem(initialUpdateState("0.1.0"))).toEqual({
      label: "Check for Updates…",
      action: "check",
    });
    expect(
      updateMenuItem({ ...initialUpdateState("0.1.0"), status: "checking" }),
    ).toEqual({ label: "Checking for Updates…", action: "none" });
    expect(updateMenuItem(available)).toEqual({
      label: "Download Taskbook 0.2.0…",
      action: "download",
    });
  });

  it("notifies once per version", () => {
    expect(shouldNotify(available, null)).toBe(true);
    expect(shouldNotify(available, "0.1.5")).toBe(true);
    expect(shouldNotify(available, "0.2.0")).toBe(false);
    expect(shouldNotify(initialUpdateState("0.1.0"), null)).toBe(false);
  });

  it("offers the download, the notes or nothing", () => {
    const d = updateDialog(available);
    expect(d.message).toBe("Taskbook 0.2.0 is available");
    expect(d.detail).toContain("Taskbook-0.2.0-universal.dmg");
    expect(d.actions).toEqual(["download", "notes", "close"]);

    const upToDate = updateDialog({
      ...initialUpdateState("0.2.0"),
      status: "up-to-date",
    });
    expect(upToDate.message).toBe("Taskbook is up to date");

    const failed = updateDialog({
      ...initialUpdateState("0.1.0"),
      status: "error",
      message: "offline",
    });
    expect(failed).toMatchObject({ type: "warning", detail: "offline" });
  });
});
