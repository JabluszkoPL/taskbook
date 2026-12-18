import { act, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@taskbook/core";
import { LEAVE_MS } from "../lib/lingering";
import { renderApp } from "../test/render";
import { bootstrap, task, TODAY } from "../test/fixtures";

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

function setup() {
  return renderApp("/", {
    "GET /api/agenda": () => ({
      today: TODAY,
      overdue: [OLD],
      dueToday: [NOW],
      upcoming: [
        {
          date: "2026-12-16",
          tasks: [
            task({
              id: "t-next",
              title: "Weekly sync prep",
              dueDate: "2026-12-16",
            }),
          ],
        },
      ],
      waiting: [],
      days: 7,
    }),
    "POST /api/tasks/:id/complete": () => ({ ...OLD, status: "done" }),
    "PATCH /api/tasks/:id": () => ({ ...OLD, status: "cancelled" }),
    "POST /api/tasks/:id/postpone": () => OLD,
  });
}

describe("Today", () => {
  it("lists overdue first, as status unknown, then today and the next days", async () => {
    setup();
    const overdue = await screen.findByRole("region", {
      name: "Overdue - status unknown",
    });
    expect(within(overdue).getByText("Vendor env setup")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Today" })).getByText(
        "Meet art team",
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Next 7 days" })).getByText(
        "Weekly sync prep",
      ),
    ).toBeInTheDocument();
  });

  it("toggles the focused task done with X", async () => {
    const { user, server } = setup();
    const row = await screen.findByRole("listitem", { name: "Meet art team" });
    act(() => row.focus());
    await user.keyboard("x");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/complete")).toHaveLength(1),
    );
  });
});

describe("repeating tasks on Today", () => {
  const WIKI = task({
    id: "t-wiki",
    title: "Update the wiki page",
    dueDate: TODAY,
    recurrence: { kind: "weekly", weekdays: [1] },
    previous: {
      id: "t-wiki-0",
      dueDate: "2026-12-07",
      completedAt: "2026-12-07T10:00:00.000Z",
    },
  });

  it("marks them, says when the last one was done and when the next is due", async () => {
    const { user } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: [WIKI],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "POST /api/tasks/:id/complete": () => ({ ...WIKI, status: "done" }),
    });
    const row = (await screen.findByText("Update the wiki page")).closest(
      "li",
    )!;
    expect(row).toHaveClass("repeating");
    expect(within(row).getByText(/Weekly on Mon/)).toBeInTheDocument();
    expect(within(row).getByText("· done 7 Dec")).toBeInTheDocument();

    await user.click(
      within(row).getByRole("checkbox", {
        name: 'Mark "Update the wiki page" done (repeats)',
      }),
    );
    expect(
      await screen.findByText("Done: Update the wiki page. Next one 21 Dec"),
    ).toBeInTheDocument();
  });

  it("words the richer rules, and dates an after-done one from today", async () => {
    // Overdue since 1 Dec, done today (14 Dec): next in 2 weeks from today.
    const HAIR = task({
      id: "t-hair",
      title: "Haircut",
      dueDate: "2026-12-01",
      recurrence: { kind: "after_done", n: 2, unit: "week" },
    });
    const PAY = task({
      id: "t-pay",
      title: "Payroll",
      dueDate: TODAY,
      recurrence: { kind: "monthly_weekday", weekday: 5, nth: -1 },
    });
    const { user } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [HAIR],
        dueToday: [PAY],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "POST /api/tasks/:id/complete": () => ({ ...HAIR, status: "done" }),
    });
    const hair = (await screen.findByText("Haircut")).closest("li")!;
    expect(
      within(hair).getByText(/Every 2 weeks after done/),
    ).toBeInTheDocument();
    const pay = screen.getByText("Payroll").closest("li")!;
    expect(within(pay).getByText(/Every last Fri/)).toBeInTheDocument();
    await user.click(
      within(hair).getByRole("checkbox", {
        name: 'Mark "Haircut" done (repeats)',
      }),
    );
    expect(
      await screen.findByText("Done: Haircut. Next one 28 Dec"),
    ).toBeInTheDocument();
  });
});

describe("completing on Today", () => {
  it("celebrates and keeps the done row in place though the agenda drops it", async () => {
    let done = false;
    const { user } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: done ? [] : [OLD],
        dueToday: [NOW],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "POST /api/tasks/:id/complete": () => {
        done = true;
        return { ...OLD, status: "done" };
      },
    });
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Vendor env setup" done',
      }),
    );
    const check = await screen.findByRole("checkbox", {
      name: 'Reopen "Vendor env setup"',
    });
    expect(check).toHaveClass("just-done");
    expect(check.querySelectorAll(".task-sparkle")).toHaveLength(8);
    const overdue = screen.getByRole("region", {
      name: "Overdue - status unknown",
    });
    const row = within(overdue).getByRole("listitem", {
      name: "Vendor env setup",
    });
    expect(row).toHaveClass("lingering", "closed");
    expect(row).not.toHaveClass("leaving");
  });
});

describe("a done row on Today", () => {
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

  /** Today with OLD overdue; completing drops it from the agenda. */
  function completing(settings = DEFAULT_SETTINGS) {
    let status: "todo" | "done" = "todo";
    const out = renderApp(
      "/",
      {
        "GET /api/agenda": () => ({
          today: TODAY,
          overdue: status === "done" ? [] : [OLD],
          dueToday: [NOW],
          upcoming: [],
          waiting: [],
          days: 7,
        }),
        "POST /api/tasks/:id/complete": () => {
          status = "done";
          return { ...OLD, status };
        },
        "POST /api/tasks/:id/reopen": () => {
          status = "todo";
          return OLD;
        },
      },
      bootstrap({ settings }),
    );
    return out;
  }

  const overdueRow = () =>
    within(
      screen.getByRole("region", { name: "Overdue - status unknown" }),
    ).queryByRole("listitem", { name: "Vendor env setup" });

  it("counts down 5 s under a subtle shrinking highlight, then collapses", async () => {
    const { user } = completing();
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Vendor env setup" done',
      }),
    );
    await screen.findByRole("checkbox", { name: 'Reopen "Vendor env setup"' });
    const row = overdueRow()!;
    expect(row).toHaveClass("lingering", "counting");
    expect(row.querySelector(".task-linger-bar")).toHaveStyle({
      animationDuration: "5000ms",
    });
    expect(row.querySelector(".task-linger-bar")).toHaveClass("subtle");
    expect(within(row).getByRole("timer")).toHaveTextContent("5s");

    act(() => vi.advanceTimersByTime(2000));
    expect(within(row).getByRole("timer")).toHaveTextContent("3s");

    act(() => vi.advanceTimersByTime(3000));
    expect(row).toHaveClass("leaving");
    expect(row).not.toHaveClass("counting");
    expect(within(row).queryByRole("timer")).toBeNull();

    act(() => vi.advanceTimersByTime(LEAVE_MS));
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Overdue - status unknown" }),
      ).toBeNull(),
    );
  });

  it("reopening stops the countdown and keeps the row as an open task", async () => {
    const { user } = completing();
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Vendor env setup" done',
      }),
    );
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Reopen "Vendor env setup"',
      }),
    );
    await screen.findByRole("checkbox", {
      name: 'Mark "Vendor env setup" done',
    });
    const row = overdueRow()!;
    expect(row).not.toHaveClass("lingering");
    expect(within(row).queryByRole("timer")).toBeNull();

    act(() => vi.advanceTimersByTime(5000 + LEAVE_MS));
    expect(overdueRow()).not.toBeNull();
    expect(overdueRow()).not.toHaveClass("leaving");
  });

  it("uses the countdown and highlight set in Settings", async () => {
    const { user } = completing({
      ...DEFAULT_SETTINGS,
      doneTasks: {
        mode: "countdown",
        seconds: 20,
        hideSeconds: 1,
        highlight: "strong",
        sound: true,
      },
    });
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Vendor env setup" done',
      }),
    );
    await screen.findByRole("checkbox", { name: 'Reopen "Vendor env setup"' });
    const row = overdueRow()!;
    expect(within(row).getByRole("timer")).toHaveTextContent("20s");
    const bar = row.querySelector(".task-linger-bar");
    expect(bar).toHaveClass("strong");
    expect(bar).toHaveStyle({ animationDuration: "20000ms" });

    act(() => vi.advanceTimersByTime(19_000));
    expect(within(row).getByRole("timer")).toHaveTextContent("1s");
    act(() => vi.advanceTimersByTime(1000));
    expect(row).toHaveClass("leaving");
    expect(row.style.getPropertyValue("--leave-ms")).toBe("1000ms");
    act(() => vi.advanceTimersByTime(1000));
    expect(
      screen.queryByRole("listitem", { name: "Vendor env setup" }),
    ).toBeNull();
  });

  it("keeps the done row until tomorrow when the setting says so", async () => {
    const { user } = completing({
      ...DEFAULT_SETTINGS,
      doneTasks: { ...DEFAULT_SETTINGS.doneTasks, mode: "untilTomorrow" },
    });
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Vendor env setup" done',
      }),
    );
    await screen.findByRole("checkbox", { name: 'Reopen "Vendor env setup"' });
    const row = overdueRow()!;
    expect(row).toHaveClass("lingering", "closed");
    expect(row).not.toHaveClass("counting");
    expect(within(row).queryByRole("timer")).toBeNull();

    act(() => vi.advanceTimersByTime(60 * 60_000));
    expect(overdueRow()).toBe(row);
    expect(row).not.toHaveClass("leaving");
  });
});
