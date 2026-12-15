import { screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../test/render";
import { task, TODAY } from "../test/fixtures";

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
    row.focus();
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
      await screen.findByText("Done. Next one 21 Dec"),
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
