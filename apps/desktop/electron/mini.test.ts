import {
  MINI_GAP,
  MINI_MARGIN,
  MINI_REOPEN_MS,
  MINI_SIZE,
  miniUrl,
  popoverBounds,
  POPOVER_WORKSPACES,
  trayClickAction,
} from "./logic";

/** A 1440x900 Mac display: the menu bar is the top 25 px, outside the work area. */
const WORK = { x: 0, y: 25, width: 1440, height: 875 };
const icon = (x: number) => ({ x, y: 0, width: 24, height: 24 });

describe("popover position", () => {
  it("opens centred under the menu-bar icon", () => {
    const b = popoverBounds({ tray: icon(1000), workArea: WORK });
    expect(b).toEqual({
      x: 1012 - MINI_SIZE.width / 2,
      y: 25 + MINI_GAP,
      width: MINI_SIZE.width,
      height: MINI_SIZE.height,
    });
  });

  it("stays on screen for an icon near the right edge", () => {
    const b = popoverBounds({ tray: icon(1410), workArea: WORK });
    expect(b.x + b.width).toBe(1440 - MINI_MARGIN);
    expect(b.y).toBe(25 + MINI_GAP);
  });

  it("stays on screen for an icon near the left edge", () => {
    expect(popoverBounds({ tray: icon(2), workArea: WORK }).x).toBe(
      MINI_MARGIN,
    );
  });

  it("follows a second display's coordinates", () => {
    const right = { x: 1440, y: 25, width: 1920, height: 1055 };
    const b = popoverBounds({
      tray: { x: 2400, y: 0, width: 22, height: 24 },
      workArea: right,
    });
    expect(b.x).toBe(2411 - MINI_SIZE.width / 2);
    expect(b.x + b.width).toBeLessThanOrEqual(1440 + 1920 - MINI_MARGIN);
    const left = popoverBounds({
      tray: { x: -200, y: -1080, width: 22, height: 24 },
      workArea: { x: -1920, y: -1055, width: 1920, height: 1055 },
    });
    expect(left.y).toBe(-1055 + MINI_GAP);
    expect(left.x).toBe(-189 - MINI_SIZE.width / 2);
  });

  it("opens above an icon in a taskbar at the bottom", () => {
    const b = popoverBounds({
      tray: { x: 1200, y: 860, width: 24, height: 40 },
      workArea: { x: 0, y: 0, width: 1440, height: 860 },
    });
    expect(b.y + b.height).toBe(860 - MINI_GAP);
  });

  it("shrinks to fit a short work area", () => {
    const b = popoverBounds({
      tray: icon(700),
      workArea: { x: 0, y: 25, width: 1024, height: 400 },
    });
    expect(b.height).toBe(400 - 2 * MINI_MARGIN);
    expect(b.y + b.height).toBeLessThanOrEqual(25 + 400);
  });

  it("opens at the pointer when the icon's bounds are unknown", () => {
    const b = popoverBounds({
      tray: { x: 0, y: 0, width: 0, height: 0 },
      workArea: WORK,
      cursor: { x: 800, y: 10 },
    });
    expect(b.x).toBe(800 - MINI_SIZE.width / 2);
    expect(b.y).toBe(25 + MINI_GAP);
  });

  it("gives whole pixels", () => {
    const b = popoverBounds({
      tray: { x: 1000.5, y: 0, width: 23, height: 24 },
      workArea: WORK,
    });
    expect(Number.isInteger(b.x)).toBe(true);
    expect(Number.isInteger(b.y)).toBe(true);
  });
});

describe("menu-bar icon click", () => {
  it("shows a hidden popover", () => {
    expect(trayClickAction({ visible: false, hiddenAt: null, now: 1000 })).toBe(
      "show",
    );
  });

  it("hides an open one", () => {
    expect(trayClickAction({ visible: true, hiddenAt: null, now: 1000 })).toBe(
      "hide",
    );
  });

  it("does not reopen one this very click just hid (its blur came first)", () => {
    expect(trayClickAction({ visible: false, hiddenAt: 1000, now: 1100 })).toBe(
      "none",
    );
    expect(
      trayClickAction({
        visible: false,
        hiddenAt: 1000,
        now: 1000 + MINI_REOPEN_MS,
      }),
    ).toBe("show");
  });
});

it("joins every Space without making the app a Dock app", () => {
  // Without skipTransformProcessType Electron turns the process into a
  // foreground app: the Dock icon would come up with the popover and stay.
  expect(POPOVER_WORKSPACES).toEqual({
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
});

it("loads the web app's /mini", () => {
  expect(miniUrl("http://127.0.0.1:5291")).toBe("http://127.0.0.1:5291/mini");
  expect(miniUrl("http://127.0.0.1:5290/")).toBe("http://127.0.0.1:5290/mini");
});
