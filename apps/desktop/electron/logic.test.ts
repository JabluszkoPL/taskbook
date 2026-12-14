import {
  DEFAULT_WINDOW,
  isAppUrl,
  isExternalWebUrl,
  loginItemAction,
  notificationClick,
  planOpenTask,
  quickAddUrl,
  restoreWindow,
  trayLabel,
} from "./logic";

describe("loginItemAction", () => {
  const on = { openAtLogin: true };
  const off = { openAtLogin: false };

  it("registers the packaged app when the setting turns on", () => {
    expect(
      loginItemAction({ settings: on, current: () => false, packaged: true }),
    ).toEqual({ kind: "set", openAtLogin: true });
  });

  it("removes it when the setting turns off", () => {
    expect(
      loginItemAction({ settings: off, current: () => true, packaged: true }),
    ).toEqual({ kind: "set", openAtLogin: false });
  });

  it("does nothing when macOS already agrees", () => {
    expect(
      loginItemAction({ settings: on, current: () => true, packaged: true }),
    ).toEqual({ kind: "skip", reason: "unchanged" });
    expect(
      loginItemAction({ settings: off, current: () => false, packaged: true }),
    ).toEqual({ kind: "skip", reason: "unchanged" });
  });

  it("does not ask macOS when it would skip anyway", () => {
    const current = vi.fn(() => false);
    loginItemAction({ settings: on, current, packaged: false });
    loginItemAction({ settings: on, current, packaged: true, disabled: true });
    expect(current).not.toHaveBeenCalled();
  });

  it("never registers a development build", () => {
    expect(
      loginItemAction({ settings: on, current: () => false, packaged: false }),
    ).toEqual({ kind: "skip", reason: "not-packaged" });
  });

  it("honours the environment override", () => {
    expect(
      loginItemAction({
        settings: on,
        current: () => false,
        packaged: true,
        disabled: true,
      }),
    ).toEqual({ kind: "skip", reason: "disabled" });
  });
});

describe("notification clicks", () => {
  it("opens the task of a task notification", () => {
    expect(notificationClick({ taskId: "t1" })).toEqual({
      kind: "task",
      taskId: "t1",
    });
  });

  it("only shows the window for a digest", () => {
    expect(notificationClick({ taskId: null })).toEqual({ kind: "window" });
  });

  it("replays open_task when the page is not listening yet", () => {
    expect(planOpenTask("ready")).toEqual({
      create: false,
      replayWhenLoaded: false,
    });
    expect(planOpenTask("loading")).toEqual({
      create: false,
      replayWhenLoaded: true,
    });
    expect(planOpenTask("none")).toEqual({
      create: true,
      replayWhenLoaded: true,
    });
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
