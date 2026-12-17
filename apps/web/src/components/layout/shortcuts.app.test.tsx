import { act, screen, waitFor, within } from "@testing-library/react";
import { LEAVE_MS } from "../../lib/lingering";
import { dispatchLiveEvent } from "../../lib/live";
import { renderApp } from "../../test/render";
import { detail, task, TODAY } from "../../test/fixtures";

const OLD = task({
  id: "t-old",
  title: "Vendor env setup",
  projectId: "alpha",
  dueDate: "2026-12-11",
});
const NOW = task({
  id: "t-now",
  title: "Meet art team",
  projectId: "alpha",
  dueDate: TODAY,
});
const NEXT = task({
  id: "t-next",
  title: "Weekly sync prep",
  dueDate: "2026-12-16",
});

function setup(path = "/") {
  return renderApp(path, {
    "GET /api/agenda": () => ({
      today: TODAY,
      overdue: [OLD],
      dueToday: [NOW],
      upcoming: [{ date: "2026-12-16", tasks: [NEXT] }],
      waiting: [],
      days: 7,
    }),
    "POST /api/tasks/:id/postpone": () => NOW,
    "POST /api/tasks/:id/complete": () => ({ ...NOW, status: "done" }),
  });
}

const row = (name: string) => screen.getByRole("listitem", { name });

async function ready() {
  await screen.findByRole("listitem", { name: "Weekly sync prep" });
}

describe("keyboard: moving between rows", () => {
  it("moves with J and K across every group on the page", async () => {
    const { user } = setup();
    await ready();
    await user.keyboard("j");
    expect(row("Vendor env setup")).toHaveFocus();
    await user.keyboard("j");
    expect(row("Meet art team")).toHaveFocus();
    await user.keyboard("j");
    expect(row("Weekly sync prep")).toHaveFocus();
    // The last row stays put.
    await user.keyboard("j");
    expect(row("Weekly sync prep")).toHaveFocus();
    await user.keyboard("k");
    expect(row("Meet art team")).toHaveFocus();
  });

  it("moves with the arrow keys from a row", async () => {
    const { user } = setup();
    await ready();
    act(() => row("Meet art team").focus());
    await user.keyboard("{ArrowDown}");
    expect(row("Weekly sync prep")).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(row("Vendor env setup")).toHaveFocus();
  });

  it("starts from the last row with K", async () => {
    const { user } = setup();
    await ready();
    await user.keyboard("k");
    expect(row("Weekly sync prep")).toHaveFocus();
  });

  it("leaves the arrow keys to other controls", async () => {
    const { user } = setup();
    await ready();
    const check = within(row("Meet art team")).getByRole("checkbox");
    act(() => check.focus());
    await user.keyboard("{ArrowDown}");
    expect(check).toHaveFocus();
  });

  it("keeps one Tab stop: the row that last had focus", async () => {
    const { user } = setup();
    await ready();
    // Before any row has focus, every row is a Tab stop.
    expect(row("Vendor env setup")).toHaveAttribute("tabindex", "0");
    expect(row("Meet art team")).toHaveAttribute("tabindex", "0");
    await user.keyboard("jj");
    expect(row("Meet art team")).toHaveAttribute("tabindex", "0");
    expect(row("Vendor env setup")).toHaveAttribute("tabindex", "-1");
    expect(row("Weekly sync prep")).toHaveAttribute("tabindex", "-1");
  });

  it("goes back to the row it left", async () => {
    const { user } = setup();
    await ready();
    await user.keyboard("jj");
    (document.activeElement as HTMLElement).blur();
    await user.keyboard("j");
    expect(row("Meet art team")).toHaveFocus();
  });
});

describe("keyboard: when the focused row leaves", () => {
  beforeEach(() => {
    // Timers fake too (setup.ts fakes only Date), still moving on their own
    // so user-event works.
    vi.useRealTimers();
    vi.useFakeTimers({
      now: new Date("2026-12-14T10:00:00Z"),
      shouldAdvanceTime: true,
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
      ],
    });
  });

  it("moves focus to the row now in its place after X and the countdown", async () => {
    let done = false;
    const { user } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: done ? [NOW] : [OLD, NOW],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "POST /api/tasks/:id/complete": () => {
        done = true;
        return { ...OLD, status: "done" };
      },
    });
    const first = await screen.findByRole("listitem", {
      name: "Vendor env setup",
    });
    act(() => first.focus());
    await user.keyboard("x");
    await screen.findByRole("checkbox", { name: 'Reopen "Vendor env setup"' });
    act(() => vi.advanceTimersByTime(5000 + LEAVE_MS));
    await waitFor(() =>
      expect(
        screen.queryByRole("listitem", { name: "Vendor env setup" }),
      ).toBeNull(),
    );
    expect(row("Meet art team")).toHaveFocus();
  });

  it("does not take focus back after the user moved on", async () => {
    let moved = false;
    const LATER = { ...NOW, dueDate: "2026-12-15" };
    const { user } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: moved ? [] : [NOW],
        upcoming: moved ? [{ date: "2026-12-15", tasks: [LATER] }] : [],
        waiting: [],
        days: 7,
      }),
    });
    const before = await screen.findByRole("listitem", {
      name: "Meet art team",
    });
    act(() => before.focus());
    act(() => before.blur());
    expect(document.activeElement).toBe(document.body);
    // An AI assistant moves it; the live change redraws it in another group.
    moved = true;
    act(() =>
      dispatchLiveEvent({
        type: "change",
        actor: "mcp",
        entities: ["tasks"],
        taskIds: ["t-now"],
        projectIds: [],
        at: "",
      }),
    );
    const next7 = await screen.findByRole("region", { name: "Next 7 days" });
    await within(next7).findByRole("listitem", { name: "Meet art team" });
    expect(document.activeElement).toBe(document.body);
    // J still starts from it.
    await user.keyboard("j");
    expect(row("Meet art team")).toHaveFocus();
  });
});

describe("keyboard: acting on the focused row", () => {
  it("sets the due date to today with T", async () => {
    const { user, server } = setup();
    await ready();
    act(() => row("Weekly sync prep").focus());
    await user.keyboard("t");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-next/postpone")[0]?.body).toEqual(
        { to: TODAY },
      ),
    );
  });

  it("snoozes a day with S (the host keeps it off weekends)", async () => {
    const { user, server } = setup();
    await ready();
    act(() => row("Meet art team").focus());
    await user.keyboard("s");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/postpone")[0]?.body).toEqual({
        days: 1,
      }),
    );
    // Postponing is undoable: the toast says where it went and offers Undo.
    const toast = (
      await screen.findByText(/^Postponed to .*: Meet art team$/)
    ).closest(".toast") as HTMLElement;
    expect(
      within(toast).getByRole("button", { name: "Undo" }),
    ).toBeInTheDocument();
  });

  it("opens the row's postpone menu with Shift+S", async () => {
    const { user, server } = setup();
    await ready();
    act(() => row("Meet art team").focus());
    await user.keyboard("{Shift>}S{/Shift}");
    const menu = await screen.findByRole("menu", {
      name: 'Postpone "Meet art team"',
    });
    for (const name of ["+1 day", "+1 week", "Next Monday", "Pick date…"])
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    // Plain S does nothing while the menu is open.
    await user.keyboard("s");
    expect(server.called("POST /api/tasks/:id/postpone")).toHaveLength(0);
    // The menu takes focus: arrows to Next Monday, Enter picks it.
    expect(menu).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/postpone")[0]?.body).toEqual({
        nextMonday: true,
      }),
    );
  });

  it("keeps focus on a task that S moves to another group", async () => {
    let moved = false;
    const LATER = { ...NOW, dueDate: "2026-12-15" };
    const { user } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: moved ? [] : [NOW],
        upcoming: moved ? [{ date: "2026-12-15", tasks: [LATER] }] : [],
        waiting: [],
        days: 7,
      }),
      "POST /api/tasks/:id/postpone": () => {
        moved = true;
        return LATER;
      },
    });
    const before = await screen.findByRole("listitem", {
      name: "Meet art team",
    });
    act(() => before.focus());
    await user.keyboard("s");
    const next7 = await screen.findByRole("region", { name: "Next 7 days" });
    await waitFor(() =>
      expect(
        within(next7).getByRole("listitem", { name: "Meet art team" }),
      ).toHaveFocus(),
    );
  });

  it("leaves a closed task's due date alone", async () => {
    const { user, server } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: [{ ...NOW, status: "done" }],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
    });
    const done = await screen.findByRole("listitem", { name: "Meet art team" });
    act(() => done.focus());
    await user.keyboard("ts{Shift>}S{/Shift}");
    expect(server.called("POST /api/tasks/:id/postpone")).toHaveLength(0);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("acts on the task open in the panel when no row has focus", async () => {
    const { user, server } = renderApp("/?task=t-now", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: [NOW],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "GET /api/tasks/:id": () => detail(NOW),
      "POST /api/tasks/:id/postpone": () => NOW,
    });
    await screen.findByRole("dialog", { name: "Task details" });
    act(() => (document.querySelector(".task-panel") as HTMLElement).focus());
    await user.keyboard("s");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/postpone")[0]?.body).toEqual({
        days: 1,
      }),
    );
  });

  it("does nothing with a modifier held", async () => {
    const { user, server } = setup();
    await ready();
    act(() => row("Meet art team").focus());
    await user.keyboard("{Alt>}s{/Alt}{Control>}t{/Control}");
    await user.keyboard("{Shift>}T{/Shift}");
    expect(server.called("POST /api/tasks/:id/postpone")).toHaveLength(0);
  });

  it("does nothing while typing", async () => {
    const { user, server } = setup();
    await ready();
    act(() => row("Meet art team").focus());
    await user.keyboard("{F2}");
    const input = screen.getByRole("textbox", { name: "Task title" });
    await user.keyboard("stxjg");
    expect(input).toHaveValue("Meet art teamstxjg");
    expect(server.called("POST /api/tasks/:id/postpone")).toHaveLength(0);
    expect(server.called("POST /api/tasks/:id/complete")).toHaveLength(0);
  });
});

describe("keyboard: going places", () => {
  it("goes to Upcoming, All tasks, Projects, History and Today with G", async () => {
    const { user } = setup();
    await ready();
    await user.keyboard("gu");
    expect(
      await screen.findByRole("heading", { name: "Upcoming", level: 1 }),
    ).toBeInTheDocument();
    await user.keyboard("ga");
    expect(
      await screen.findByRole("heading", { name: "All tasks", level: 1 }),
    ).toBeInTheDocument();
    await user.keyboard("gp");
    expect(
      await screen.findByRole("heading", { name: "Projects", level: 1 }),
    ).toBeInTheDocument();
    await user.keyboard("gh");
    expect(
      await screen.findByRole("heading", { name: "History", level: 1 }),
    ).toBeInTheDocument();
    await user.keyboard("gt");
    expect(
      await screen.findByRole("heading", { name: "Today", level: 1 }),
    ).toBeInTheDocument();
  });

  it("forgets a G after a pause", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
    try {
      const { user } = setup();
      await ready();
      await user.keyboard("g");
      vi.setSystemTime(Date.now() + 2000);
      await user.keyboard("u");
      expect(
        screen.getByRole("heading", { name: "Today", level: 1 }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("keyboard: the cheat sheet", () => {
  it("opens with ? and lists every group", async () => {
    const { user } = setup();
    await ready();
    await user.keyboard("?");
    const sheet = await screen.findByRole("dialog", {
      name: "Keyboard shortcuts",
    });
    for (const name of ["General", "Task lists", "Go to"])
      expect(within(sheet).getByRole("heading", { name })).toBeInTheDocument();
    expect(
      within(sheet).getByText("Snooze a day (skips weekends)"),
    ).toBeInTheDocument();
    expect(within(sheet).getByText("Undo the last change")).toBeInTheDocument();
    expect(
      within(sheet).getByText("Star or unstar (selected rows too)"),
    ).toBeInTheDocument();
    // Shortcuts stand aside while it is open.
    await user.keyboard("gu");
    expect(
      screen.getByRole("heading", { name: "Today", level: 1 }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Keyboard shortcuts" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("opens from the command palette", async () => {
    const { user } = setup();
    await ready();
    await user.keyboard("{Meta>}k{/Meta}");
    await user.click(
      await screen.findByRole("option", { name: /Keyboard shortcuts/ }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Keyboard shortcuts" }),
    ).toBeInTheDocument();
  });
});
