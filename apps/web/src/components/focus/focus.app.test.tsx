import { act, screen, waitFor, within } from "@testing-library/react";
import type {
  ActiveFocus,
  FinishedFocus,
  FocusState,
} from "@taskbook/contracts";
import { vi } from "vitest";
import { playCelebrationSound } from "../../lib/celebrationSound";
import { dispatchLiveEvent } from "../../lib/live";
import { renderApp } from "../../test/render";
import { bootstrap, detail, task, TODAY } from "../../test/fixtures";
import { resetFocusSounds } from "./FocusFinish";

vi.mock("../../lib/celebrationSound", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/celebrationSound")>()),
  playCelebrationSound: vi.fn(),
}));

// The tests' clock: 2026-12-14T10:00:00Z (test/setup.ts).
const NOW = "2026-12-14T10:00:00.000Z";
const T = task({
  id: "t1",
  title: "Write the spec",
  projectId: "alpha",
  dueDate: TODAY,
});

const running: ActiveFocus = {
  id: "f1",
  taskId: "t1",
  title: "Write the spec",
  projectId: "alpha",
  startedAt: "2026-12-14T09:53:42.000Z",
  plannedMinutes: 25,
  running: true,
  focusedSeconds: 378,
  remainingSeconds: 1122,
  endsAt: "2026-12-14T10:18:42.000Z",
};
const finished: FinishedFocus = {
  id: "f0",
  taskId: "t1",
  title: "Write the spec",
  seconds: 1500,
  endedAt: "2026-12-14T09:59:50.000Z",
  taskOpen: true,
};
const state = (over: Partial<FocusState> = {}): FocusState => ({
  active: null,
  finished: null,
  at: NOW,
  ...over,
});

/** The app at `path` with a focus host: every write answers `next`. */
function setup(path: string, first: FocusState, routes = {}) {
  let current = first;
  const answer = (next: Partial<FocusState>) => () => {
    current = state(next);
    return current;
  };
  return renderApp(path, {
    "GET /api/focus": () => current,
    "GET /api/tasks/:id": () => detail(T, { focusedSeconds: 3900 }),
    "GET /api/tasks": () => [T],
    "POST /api/focus": answer({ active: running }),
    "POST /api/focus/pause": answer({
      active: { ...running, running: false, endsAt: null },
    }),
    "POST /api/focus/resume": answer({ active: running }),
    "POST /api/focus/stop": answer({}),
    "POST /api/focus/extend": answer({ active: running }),
    "POST /api/focus/dismiss": answer({}),
    "POST /api/tasks/:id/complete": () => ({ ...T, status: "done" }),
    ...routes,
  });
}

beforeEach(() => {
  resetFocusSounds();
  vi.mocked(playCelebrationSound).mockClear();
});

describe("focus: sidebar pill", () => {
  it("shows the task and the time left, and pauses and stops", async () => {
    const { user, server } = setup("/", state({ active: running }));
    const pill = await screen.findByRole("group", { name: "Focus session" });
    expect(pill).toHaveTextContent("Write the spec");
    expect(within(pill).getByRole("timer")).toHaveTextContent("18:42");

    await user.click(within(pill).getByRole("button", { name: "Pause focus" }));
    await waitFor(() =>
      expect(server.called("POST /api/focus/pause")).toHaveLength(1),
    );
    const paused = await screen.findByRole("button", { name: "Resume focus" });
    expect(
      within(screen.getByRole("group", { name: "Focus session" })).getByRole(
        "timer",
      ),
    ).toHaveAccessibleName("18:42 left (paused)");

    await user.click(paused);
    await user.click(await screen.findByRole("button", { name: "Stop focus" }));
    await waitFor(() =>
      expect(server.called("POST /api/focus/stop")).toHaveLength(1),
    );
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Focus session" })).toBeNull(),
    );
    expect(await screen.findByText("Focus stopped")).toBeInTheDocument();
  });

  it("clicking the title opens the task", async () => {
    const { user } = setup("/", state({ active: running }));
    const pill = await screen.findByRole("group", { name: "Focus session" });
    await user.click(
      within(pill).getByRole("button", { name: "Write the spec" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Task details" }),
    ).toBeInTheDocument();
  });

  it("follows a session started elsewhere (a live change)", async () => {
    let current = state();
    renderApp("/", { "GET /api/focus": () => current });
    await screen.findByRole("heading", { name: "Today", level: 1 });
    expect(screen.queryByRole("group", { name: "Focus session" })).toBeNull();
    current = state({ active: running });
    act(() =>
      dispatchLiveEvent({
        type: "change",
        actor: "mcp",
        entities: ["focus"],
        taskIds: ["t1"],
        projectIds: [],
        at: NOW,
      }),
    );
    expect(
      await screen.findByRole("group", { name: "Focus session" }),
    ).toBeInTheDocument();
  });
});

describe("focus: task panel", () => {
  it("starts 25 or 50 minutes or a custom length, and shows the total", async () => {
    const { user, server } = setup("/?task=t1", state());
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    expect(
      await within(panel).findByText("Focused 1 h 5 min in all"),
    ).toBeInTheDocument();
    const start = within(panel).getByRole("group", { name: "Start focus" });
    await user.click(within(start).getByRole("button", { name: "50 min" }));
    await waitFor(() =>
      expect(server.called("POST /api/focus")).toHaveLength(1),
    );
    expect(server.called("POST /api/focus")[0]!.body).toEqual({
      taskId: "t1",
      minutes: 50,
    });
    // Now in focus: the row shows the time left and its controls.
    const session = await within(panel).findByRole("group", {
      name: "Focus session",
    });
    expect(within(session).getByRole("timer")).toHaveTextContent("18:42 left");
    await user.click(within(session).getByRole("button", { name: "+5 min" }));
    await waitFor(() =>
      expect(server.called("POST /api/focus/extend")).toHaveLength(1),
    );
    await user.click(within(session).getByRole("button", { name: "Stop" }));
    await waitFor(() =>
      expect(server.called("POST /api/focus/stop")).toHaveLength(1),
    );

    const again = await within(panel).findByRole("group", {
      name: "Start focus",
    });
    await user.click(within(again).getByRole("button", { name: "Custom…" }));
    const minutes = within(panel).getByRole("spinbutton", {
      name: "Focus minutes",
    });
    await user.type(minutes, "300{Enter}");
    expect(
      await screen.findByText("Pick 1 to 240 whole minutes."),
    ).toBeInTheDocument();
    await user.clear(minutes);
    await user.type(minutes, "7{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/focus")).toHaveLength(2),
    );
    expect(server.called("POST /api/focus")[1]!.body).toEqual({
      taskId: "t1",
      minutes: 7,
    });
  });

  it("a closed task only shows its total", async () => {
    setup("/?task=t1", state(), {
      "GET /api/tasks/:id": () =>
        detail({ ...T, status: "done" }, { focusedSeconds: 1500 }),
    });
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    expect(
      await within(panel).findByText("Focused 25 min in all"),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole("group", { name: "Start focus" })).toBe(
      null,
    );
  });
});

describe("focus: row menu, palette and settings", () => {
  it("starts from a row's menu with the default length", async () => {
    const { user, server } = setup("/tasks", state(), {
      "GET /api/bootstrap": () => {
        const b = bootstrap();
        b.settings.focus.defaultMinutes = 50;
        return b;
      },
    });
    await user.click(
      await screen.findByRole("button", {
        name: 'More actions for "Write the spec"',
      }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: "Start focus (50 min)" }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/focus")[0]?.body).toEqual({
        taskId: "t1",
      }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: 'More actions for "Write the spec"',
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Stop focus" }));
    await waitFor(() =>
      expect(server.called("POST /api/focus/stop")).toHaveLength(1),
    );
  });

  it("the palette starts focus on the task in the panel", async () => {
    const { user, server } = setup("/?task=t1", state());
    await screen.findByRole("dialog", { name: "Task details" });
    await user.keyboard("{Meta>}k{/Meta}");
    await user.keyboard("focus");
    await user.click(
      await screen.findByRole("option", {
        name: /Start focus on current task/,
      }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/focus")[0]?.body).toEqual({
        taskId: "t1",
      }),
    );
  });

  it("settings pick the default length", async () => {
    const { user, server } = setup("/settings", state(), {
      "PATCH /api/settings": () => bootstrap().settings,
    });
    const group = await screen.findByRole("radiogroup", {
      name: "Focus length",
    });
    await user.click(within(group).getByRole("radio", { name: "50 min" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")[0]?.body).toEqual({
        focus: { defaultMinutes: 50 },
      }),
    );
  });
});

describe("focus: when the time is up", () => {
  it("asks what next: mark done, +5 min or dismiss", async () => {
    const { user, server } = setup("/", state({ finished }));
    const card = await screen.findByRole("region", { name: "Focus done" });
    expect(card).toHaveTextContent("Write the spec");
    // Announced through a live region that was there before it appeared.
    expect(
      screen
        .getAllByRole("status")
        .some((el) => el.textContent === "Focus done: Write the spec"),
    ).toBe(true);
    expect(card).toHaveTextContent("25 min focused");
    await user.click(within(card).getByRole("button", { name: "Mark done" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/complete")).toHaveLength(1),
    );
    await waitFor(() =>
      expect(server.called("POST /api/focus/dismiss")).toHaveLength(1),
    );
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Focus done" })).toBeNull(),
    );
  });

  it("+5 min starts a short session", async () => {
    const { user, server } = setup("/", state({ finished }));
    const card = await screen.findByRole("region", { name: "Focus done" });
    await user.click(within(card).getByRole("button", { name: "+5 min" }));
    await waitFor(() =>
      expect(server.called("POST /api/focus/extend")).toHaveLength(1),
    );
    expect(
      await screen.findByRole("group", { name: "Focus session" }),
    ).toBeInTheDocument();
  });

  it("chimes once with celebration sound on, not when it is off", async () => {
    const withSound = () => {
      const b = bootstrap();
      b.settings.celebrations.sound = true;
      return b;
    };
    const { unmount } = setup("/", state({ finished }), {
      "GET /api/bootstrap": withSound,
    });
    await screen.findByRole("region", { name: "Focus done" });
    expect(playCelebrationSound).toHaveBeenCalledTimes(1);
    expect(playCelebrationSound).toHaveBeenCalledWith("cannons", "medium");
    unmount();

    resetFocusSounds();
    vi.mocked(playCelebrationSound).mockClear();
    setup("/", state({ finished }));
    await screen.findByRole("region", { name: "Focus done" });
    expect(playCelebrationSound).not.toHaveBeenCalled();
  });

  it("an old one shows without a sound", async () => {
    setup(
      "/",
      state({ finished: { ...finished, endedAt: "2026-12-14T08:00:00.000Z" } }),
      {
        "GET /api/bootstrap": () => {
          const b = bootstrap();
          b.settings.celebrations.sound = true;
          return b;
        },
      },
    );
    await screen.findByRole("region", { name: "Focus done" });
    expect(playCelebrationSound).not.toHaveBeenCalled();
  });

  it("a closed task gets no Mark done", async () => {
    setup("/", state({ finished: { ...finished, taskOpen: false } }));
    const card = await screen.findByRole("region", { name: "Focus done" });
    expect(within(card).queryByRole("button", { name: "Mark done" })).toBe(
      null,
    );
    expect(within(card).queryByRole("button", { name: "+5 min" })).toBe(null);
    expect(within(card).getByRole("button", { name: "Dismiss" })).toBeTruthy();
  });
});

describe("focus: Mini Today", () => {
  it("shows the running session on top, with stop", async () => {
    const { user, server } = setup("/mini", state({ active: running }));
    const line = await screen.findByRole("group", { name: "Focus session" });
    expect(within(line).getByRole("timer")).toHaveTextContent("18:42");
    expect(line).toHaveTextContent("Write the spec");
    await user.click(within(line).getByRole("button", { name: "Stop focus" }));
    await waitFor(() =>
      expect(server.called("POST /api/focus/stop")).toHaveLength(1),
    );
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Focus session" })).toBeNull(),
    );
  });

  it("offers mark done, +5 min and dismiss when it finished", async () => {
    const { user, server } = setup("/mini", state({ finished }));
    const line = await screen.findByRole("group", { name: "Focus done" });
    await user.click(within(line).getByRole("button", { name: "Mark done" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/complete")).toHaveLength(1),
    );
    await waitFor(() =>
      expect(server.called("POST /api/focus/dismiss")).toHaveLength(1),
    );
  });
});
