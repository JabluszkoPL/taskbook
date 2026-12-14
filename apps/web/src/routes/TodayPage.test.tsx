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

  it("confirms an overdue task done", async () => {
    const { user, server } = setup();
    await user.click(
      await screen.findByRole("button", { name: "Confirm done" }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-old/complete")).toHaveLength(1),
    );
  });

  it("closes an overdue task as cancelled", async () => {
    const { user, server } = setup();
    const triage = await screen.findByRole("group", {
      name: 'Triage "Vendor env setup"',
    });
    await user.click(within(triage).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t-old")[0]?.body).toEqual({
        status: "cancelled",
      }),
    );
  });

  it("reschedules an overdue task to a picked day", async () => {
    const { user, server } = setup();
    await user.click(await screen.findByRole("button", { name: "Reschedule" }));
    const dialog = await screen.findByRole("dialog", {
      name: 'Reschedule "Vendor env setup"',
    });
    await user.click(within(dialog).getByRole("button", { name: "Tomorrow" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-old/postpone")[0]?.body).toEqual({
        to: "2026-12-15",
      }),
    );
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
