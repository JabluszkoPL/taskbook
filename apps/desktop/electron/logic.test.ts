import {
  DEFAULT_WINDOW,
  dockIconVisible,
  HIDDEN_ARG,
  isAppUrl,
  isExternalWebUrl,
  slackAppUrl,
  loginItemOnBoot,
  loginItemOnChange,
  notificationClick,
  permissionAllowed,
  planOpenTask,
  planOpenView,
  portHolderFromHealth,
  quickAddUrl,
  relaunchOpenArgs,
  restoreWindow,
  START_RETRY,
  startFailure,
  startHidden,
  startRetryDelay,
  taskUrl,
  trayLabel,
  focusSecondsLeft,
  focusTrayLabel,
} from "./logic";

describe("login item at start", () => {
  const ctx = { packaged: true };

  it("copies macOS's answer into the setting when the user removed the item", () => {
    expect(
      loginItemOnBoot({ ...ctx, setting: true, current: () => false }),
    ).toEqual({ kind: "sync-setting", openAtLogin: false });
  });

  it("copies it when the item was added outside Taskbook", () => {
    expect(
      loginItemOnBoot({ ...ctx, setting: false, current: () => true }),
    ).toEqual({ kind: "sync-setting", openAtLogin: true });
  });

  it("does nothing when they agree (first run included)", () => {
    expect(
      loginItemOnBoot({ ...ctx, setting: false, current: () => false }),
    ).toEqual({ kind: "skip", reason: "unchanged" });
  });

  it("never asks macOS in development or with the override", () => {
    const current = vi.fn(() => true);
    expect(
      loginItemOnBoot({ setting: false, current, packaged: false }),
    ).toEqual({ kind: "skip", reason: "not-packaged" });
    expect(
      loginItemOnBoot({
        setting: false,
        current,
        packaged: true,
        disabled: true,
      }),
    ).toEqual({ kind: "skip", reason: "disabled" });
    expect(current).not.toHaveBeenCalled();
  });
});

describe("login item after a settings change", () => {
  const ctx = { packaged: true };

  it("registers when the setting turns on", () => {
    expect(
      loginItemOnChange({
        ...ctx,
        previous: false,
        setting: true,
        current: () => false,
      }),
    ).toEqual({ kind: "set", openAtLogin: true });
  });

  it("unregisters when it turns off", () => {
    expect(
      loginItemOnChange({
        ...ctx,
        previous: true,
        setting: false,
        current: () => true,
      }),
    ).toEqual({ kind: "set", openAtLogin: false });
  });

  it("leaves macOS alone when another setting changed", () => {
    // The user removed the item in System Settings, then changed the theme.
    const current = vi.fn(() => false);
    expect(
      loginItemOnChange({ ...ctx, previous: true, setting: true, current }),
    ).toEqual({ kind: "skip", reason: "unchanged" });
    expect(current).not.toHaveBeenCalled();
  });

  it("skips when macOS already agrees", () => {
    expect(
      loginItemOnChange({
        ...ctx,
        previous: false,
        setting: true,
        current: () => true,
      }),
    ).toEqual({ kind: "skip", reason: "unchanged" });
  });

  it("never registers a development build or with the override", () => {
    const base = { previous: false, setting: true, current: () => false };
    expect(loginItemOnChange({ ...base, packaged: false })).toEqual({
      kind: "skip",
      reason: "not-packaged",
    });
    expect(
      loginItemOnChange({ ...base, packaged: true, disabled: true }),
    ).toEqual({ kind: "skip", reason: "disabled" });
  });
});

describe("notification clicks", () => {
  it("marks it read and opens the task of a task notification", () => {
    expect(notificationClick({ id: "n1", taskId: "t1", kind: "due" })).toEqual({
      kind: "task",
      taskId: "t1",
      markRead: "n1",
    });
  });

  it("marks a digest read and only shows the window", () => {
    expect(
      notificationClick({ id: "n2", taskId: null, kind: "daily_digest" }),
    ).toEqual({
      kind: "window",
      markRead: "n2",
    });
  });

  it("opens Someday for the monthly Someday review", () => {
    expect(
      notificationClick({ id: "n3", taskId: null, kind: "someday_review" }),
    ).toEqual({ kind: "view", path: "/someday", markRead: "n3" });
  });
});

describe("planOpenTask", () => {
  const base = "http://127.0.0.1:5291";

  it("lets the open_task event do it when the page is listening", () => {
    expect(planOpenTask("ready", base, "t1")).toEqual({ kind: "event" });
  });

  it("loads ?task= while the page is still loading", () => {
    expect(planOpenTask("loading", base, "t1")).toEqual({
      kind: "load",
      url: "http://127.0.0.1:5291/?task=t1",
      create: false,
    });
  });

  it("makes a window on ?task= on a cold start", () => {
    expect(planOpenTask("none", base, "t1")).toEqual({
      kind: "load",
      url: "http://127.0.0.1:5291/?task=t1",
      create: true,
    });
  });

  it("opens a view by its event, or loads its URL", () => {
    expect(planOpenView("ready", base, "/someday")).toEqual({ kind: "event" });
    expect(planOpenView("none", base, "/someday")).toEqual({
      kind: "load",
      url: "http://127.0.0.1:5291/someday",
      create: true,
    });
    expect(planOpenView("loading", base, "//evil.example/x")).toMatchObject({
      url: "http://127.0.0.1:5291/",
    });
  });

  it("encodes the id", () => {
    expect(taskUrl("http://127.0.0.1:5290/today", "a b&c")).toBe(
      "http://127.0.0.1:5290/?task=a+b%26c",
    );
  });
});

describe("permissionAllowed", () => {
  const origins = ["http://127.0.0.1:5291", "http://127.0.0.1:5290"];

  it("allows notifications and clipboard writes for the app", () => {
    expect(
      permissionAllowed("notifications", "http://127.0.0.1:5291/", origins),
    ).toBe(true);
    expect(
      permissionAllowed(
        "clipboard-sanitized-write",
        "http://127.0.0.1:5290",
        origins,
      ),
    ).toBe(true);
  });

  it("denies everything else", () => {
    for (const p of ["media", "geolocation", "clipboard-read", "midi"]) {
      expect(permissionAllowed(p, "http://127.0.0.1:5291/", origins)).toBe(
        false,
      );
    }
  });

  it("denies other origins", () => {
    expect(
      permissionAllowed("notifications", "https://example.com", origins),
    ).toBe(false);
    expect(permissionAllowed("notifications", "", origins)).toBe(false);
  });
});

describe("focusTrayLabel", () => {
  const now = Date.parse("2026-12-14T09:00:00.000Z");
  const running = {
    title: "Write the release notes for beta",
    running: true,
    remainingSeconds: 1500,
    endsAt: "2026-12-14T09:18:42.000Z",
  };

  it("shows the time left and a short title while running", () => {
    expect(focusTrayLabel(running, now)).toEqual({
      title: "18:42 · Write the release…",
      tooltip: "Taskbook - Focus: Write the release notes for beta · 18:42 left",
      summary: "Focus: Write the release notes for beta",
      running: true,
    });
    // It counts from endsAt, rounding up until the very end.
    expect(focusTrayLabel(running, now + 1_121_500).title).toBe(
      "0:01 · Write the release…",
    );
    expect(focusSecondsLeft(running, now + 2_000_000)).toBe(0);
  });

  it("says paused and keeps the time still", () => {
    const paused = { ...running, running: false, endsAt: null, remainingSeconds: 605 };
    expect(focusTrayLabel(paused, now + 99_000)).toEqual({
      title: "Paused 10:05 · Write the release…",
      tooltip:
        "Taskbook - Focus: Write the release notes for beta · 10:05 left (paused)",
      summary: "Focus (paused): Write the release notes for beta",
      running: false,
    });
  });

  it("keeps a short title whole, and names an untitled task", () => {
    expect(focusTrayLabel({ ...running, title: "Email Jess" }, now).title).toBe(
      "18:42 · Email Jess",
    );
    expect(focusTrayLabel({ ...running, title: " " }, now).title).toBe(
      "18:42 · Focus",
    );
  });
});

describe("trayLabel", () => {
  it("says so when nothing is due", () => {
    expect(trayLabel({ overdue: 0, dueToday: 0 })).toEqual({
      title: "",
      tooltip: "Taskbook - nothing due today",
      summary: "Today: nothing due today",
    });
  });

  it("counts today and overdue", () => {
    expect(trayLabel({ overdue: 2, dueToday: 3 })).toEqual({
      title: "5",
      tooltip: "Taskbook - 3 due today, 2 overdue",
      summary: "Today: 3 due today, 2 overdue",
    });
  });

  it("leaves out an empty part", () => {
    expect(trayLabel({ overdue: 1, dueToday: 0 }).tooltip).toBe(
      "Taskbook - 1 overdue",
    );
    expect(trayLabel({ overdue: 0, dueToday: 4 }).summary).toBe(
      "Today: 4 due today",
    );
  });
});

describe("URLs", () => {
  it("builds the quick add URL from any page of the app", () => {
    expect(quickAddUrl("http://127.0.0.1:5291")).toBe(
      "http://127.0.0.1:5291/?quickadd=1",
    );
    expect(quickAddUrl("http://127.0.0.1:5290/project/abc?x=1#y")).toBe(
      "http://127.0.0.1:5290/?quickadd=1",
    );
  });

  it("recognises the app's own origins", () => {
    const allowed = ["http://127.0.0.1:5291", "http://127.0.0.1:5290"];
    expect(isAppUrl("http://127.0.0.1:5291/today", allowed)).toBe(true);
    expect(isAppUrl("http://127.0.0.1:5290/", allowed)).toBe(true);
    expect(isAppUrl("http://localhost:5291/", allowed)).toBe(false);
    expect(isAppUrl("https://example.com/", allowed)).toBe(false);
    expect(isAppUrl("not a url", allowed)).toBe(false);
  });

  it("only hands web and mail links to the browser", () => {
    expect(isExternalWebUrl("https://acme.slack.com/archives/C1")).toBe(true);
    expect(isExternalWebUrl("mailto:a@example.com")).toBe(true);
    expect(isExternalWebUrl("file:///etc/passwd")).toBe(false);
    expect(isExternalWebUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("restoreWindow", () => {
  const screen = { x: 0, y: 25, width: 1512, height: 920 };

  it("uses the default size without a saved state", () => {
    expect(restoreWindow(undefined, [screen])).toEqual({
      bounds: DEFAULT_WINDOW,
      maximized: false,
    });
    expect(restoreWindow({ bounds: { x: 1 } }, [screen])).toEqual({
      bounds: DEFAULT_WINDOW,
      maximized: false,
    });
  });

  it("keeps saved bounds that fit", () => {
    const bounds = { x: 100, y: 80, width: 1000, height: 700 };
    expect(restoreWindow({ bounds, maximized: true }, [screen])).toEqual({
      bounds,
      maximized: true,
    });
  });

  it("drops bounds on a display that is gone", () => {
    const bounds = { x: 3000, y: 80, width: 1000, height: 700 };
    expect(
      restoreWindow({ bounds, maximized: false }, [screen]).bounds,
    ).toEqual(DEFAULT_WINDOW);
  });

  it("shrinks and pulls a window that hangs off the edge back on screen", () => {
    const bounds = { x: 1200, y: 0, width: 2000, height: 1200 };
    expect(
      restoreWindow({ bounds, maximized: false }, [screen]).bounds,
    ).toEqual({ x: 0, y: 25, width: 1512, height: 920 });
  });

  it("finds the second display", () => {
    const second = { x: 1512, y: 0, width: 1920, height: 1080 };
    const bounds = { x: 1600, y: 100, width: 900, height: 600 };
    expect(
      restoreWindow({ bounds, maximized: false }, [screen, second]).bounds,
    ).toEqual(bounds);
  });
});

describe("background start", () => {
  it("starts hidden at login or with --hidden, shown otherwise", () => {
    expect(startHidden({ argv: ["/A/Taskbook"], wasOpenedAtLogin: true })).toBe(true);
    expect(
      startHidden({ argv: ["/A/Taskbook", HIDDEN_ARG], wasOpenedAtLogin: false }),
    ).toBe(true);
    expect(startHidden({ argv: ["/A/Taskbook"], wasOpenedAtLogin: false })).toBe(false);
    expect(
      startHidden({ argv: ["/A/Taskbook", "--hiddenx"], wasOpenedAtLogin: false }),
    ).toBe(false);
  });

  it("relaunches an update hidden only when no window was open", () => {
    const app = "/Applications/My Taskbook.app";
    expect(relaunchOpenArgs(app, false)).toEqual([app]);
    expect(relaunchOpenArgs(app, true)).toEqual(["-g", app, "--args", HIDDEN_ARG]);
  });

  it("relaunches with the TASKBOOK_ overrides it was started with", () => {
    const app = "/tmp/Taskbook.app";
    expect(
      relaunchOpenArgs(app, false, {
        TASKBOOK_PORT: "5392",
        HOME: "/Users/x",
        TASKBOOK_DATA_DIR: "/tmp/data dir",
        TASKBOOK_UPDATES: undefined,
      }),
    ).toEqual([
      "--env",
      "TASKBOOK_DATA_DIR=/tmp/data dir",
      "--env",
      "TASKBOOK_PORT=5392",
      app,
    ]);
  });

  it("shows the Dock icon while the window is on screen or in the Dock", () => {
    expect(dockIconVisible(null)).toBe(false);
    expect(dockIconVisible({ visible: false, minimized: false })).toBe(false);
    expect(dockIconVisible({ visible: true, minimized: false })).toBe(true);
    expect(dockIconVisible({ visible: false, minimized: true })).toBe(true);
  });
});

describe("host start failure", () => {
  it("retries a taken port for a while, nothing else", () => {
    expect(startRetryDelay("EADDRINUSE", 0)).toBe(START_RETRY.delayMs);
    expect(startRetryDelay("EADDRINUSE", START_RETRY.attempts - 1)).toBe(
      START_RETRY.delayMs,
    );
    expect(startRetryDelay("EADDRINUSE", START_RETRY.attempts)).toBeNull();
    expect(startRetryDelay("EACCES", 0)).toBeNull();
    expect(startRetryDelay(undefined, 0)).toBeNull();
  });

  it("tells who holds the port from its health answer", () => {
    expect(portHolderFromHealth(null)).toBe("silent");
    expect(
      portHolderFromHealth({
        status: 200,
        body: { ok: true, version: "0.1.0", schemaVersion: 2 },
      }),
    ).toBe("taskbook");
    expect(portHolderFromHealth({ status: 200, body: { ok: true } })).toBe("other");
    expect(portHolderFromHealth({ status: 404, body: null })).toBe("other");
  });

  it("leaves quietly when another Taskbook serves the port", () => {
    expect(
      startFailure({ code: "EADDRINUSE", message: "", port: 5291, holder: "taskbook" }),
    ).toMatchObject({ exitCode: 0, notify: null });
  });

  it("notifies and exits with an error otherwise, never waiting on a dialog", () => {
    const silent = startFailure({
      code: "EADDRINUSE",
      message: "listen EADDRINUSE",
      port: 5291,
      holder: "silent",
    });
    expect(silent.exitCode).toBe(1);
    expect(silent.notify).toContain("does not answer");
    const other = startFailure({
      code: "EADDRINUSE",
      message: "listen EADDRINUSE",
      port: 5291,
      holder: "other",
    });
    expect(other.notify).toContain("another program");
    expect(
      startFailure({ code: "SQLITE_BUSY", message: "database is locked", port: 5291, holder: null }),
    ).toEqual({
      exitCode: 1,
      notify: "database is locked",
      log: "could not start the host: database is locked",
    });
  });
});

describe("slackAppUrl", () => {
  const teams = { acme: "T1" };
  it("turns a message permalink into a deep link", () => {
    expect(
      slackAppUrl("https://acme.slack.com/archives/C9/p1796813696961559", teams),
    ).toBe("slack://channel?team=T1&id=C9&message=1796813696.961559");
  });
  it("keeps the thread of a reply", () => {
    expect(
      slackAppUrl(
        "https://acme.slack.com/archives/C9/p1796813696961559?thread_ts=1796813000.000100&cid=C9",
        teams,
      ),
    ).toBe(
      "slack://channel?team=T1&id=C9&message=1796813696.961559&thread_ts=1796813000.000100",
    );
  });
  it("opens a channel link", () => {
    expect(slackAppUrl("https://acme.slack.com/archives/C9", teams)).toBe(
      "slack://channel?team=T1&id=C9",
    );
  });
  it("leaves unknown workspaces and other links alone", () => {
    expect(slackAppUrl("https://other.slack.com/archives/C9", teams)).toBeNull();
    expect(slackAppUrl("https://example.com/archives/C9", teams)).toBeNull();
  });
});
