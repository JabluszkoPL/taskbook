import { screen, waitFor, within } from "@testing-library/react";
import type { AgendaView } from "@taskbook/contracts";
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
  dueTime: "15:00",
});
const NEXT = task({
  id: "t-next",
  title: "Weekly sync prep",
  dueDate: "2026-12-15",
});
const LATER = task({
  id: "t-later",
  title: "Quarterly review",
  dueDate: "2026-12-16",
});

function agenda(over: Partial<AgendaView> = {}): AgendaView {
  return {
    today: TODAY,
    overdue: [OLD],
    dueToday: [NOW],
    upcoming: [{ date: "2026-12-15", tasks: [NEXT] }],
    waiting: [],
    days: 1,
    ...over,
  };
}

function setup(over: Partial<AgendaView> = {}) {
  let current = agenda(over);
  const utils = renderApp("/mini", {
    "GET /api/agenda": () => current,
    "POST /api/tasks/:id/complete": (_req, p) => {
      const done = { ...NOW, id: p.id!, status: "done" as const };
      current = {
        ...current,
        dueToday: current.dueToday.filter((t) => t.id !== p.id),
      };
      return done;
    },
    "POST /api/tasks/:id/open": () => undefined,
    "GET /api/tasks/:id": () => ({ status: 404, body: { error: {} } }),
  });
  return utils;
}

/** A fake Mac app bridge with the popover's calls. */
function fakeDesktop() {
  const calls = { hide: 0, showMenu: 0, openApp: 0 };
  window.taskbook = {
    isDesktop: true,
    mini: {
      hide: () => {
        calls.hide++;
      },
      showMenu: () => {
        calls.showMenu++;
      },
      openApp: () => {
        calls.openApp++;
      },
    },
  };
  return calls;
}

afterEach(() => {
  delete window.taskbook;
});

describe("Mini Today", () => {
  it("shows the date, the count, and overdue, today and tomorrow in order", async () => {
    setup();
    expect(
      await screen.findByRole("heading", { name: "Today", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText("Monday, 14 December 2026")).toBeInTheDocument();
    expect(await screen.findByText(/1 task today/)).toHaveTextContent(
      "1 task today · 1 overdue",
    );
    const overdue = await screen.findByRole("region", { name: "Overdue" });
    expect(within(overdue).getByText("Vendor env setup")).toBeInTheDocument();
    expect(within(overdue).getByText("3 days ago")).toBeInTheDocument();
    const today = screen.getByRole("region", { name: "Today" });
    expect(within(today).getByText("Meet art team")).toBeInTheDocument();
    expect(within(today).getByText("15:00")).toBeInTheDocument();
    expect(within(today).getByText("Alpha Launch")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Tomorrow" })).getByText(
        "Weekly sync prep",
      ),
    ).toBeInTheDocument();
    const rows = screen.getAllByRole("listitem").map((r) => r.textContent);
    expect(rows[0]).toContain("Vendor env setup");
    expect(rows[1]).toContain("Meet art team");
    expect(rows[2]).toContain("Weekly sync prep");
    // No sidebar: the popover is the list alone.
    expect(
      screen.queryByRole("complementary", { name: "Sidebar" }),
    ).not.toBeInTheDocument();
  });

  it("leaves tomorrow out once there are 5 or more", async () => {
    const five = Array.from({ length: 5 }, (_, i) =>
      task({ id: `t${i}`, title: `Today ${i}`, dueDate: TODAY }),
    );
    setup({
      overdue: [],
      dueToday: five,
      upcoming: [{ date: "2026-12-15", tasks: [NEXT, LATER] }],
    });
    expect(await screen.findByText("Today 4")).toBeInTheDocument();
    expect(screen.queryByText("Weekly sync prep")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Tomorrow" })).toBeNull();
  });

  it("says when nothing is due", async () => {
    setup({ overdue: [], dueToday: [], upcoming: [] });
    expect(await screen.findByText("Nothing due today.")).toBeInTheDocument();
  });

  it("completes a task with the checkbox, keeping the row checked for a moment", async () => {
    const { user, server } = setup();
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Meet art team" done',
      }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/complete")).toHaveLength(1),
    );
    const check = screen.getByRole("checkbox", {
      name: 'Reopen "Meet art team"',
    });
    expect(check).toBeChecked();
    expect(check).toHaveClass("just-done");
    // The row goes once its moment is over, and opening was not triggered.
    await waitFor(
      () => expect(screen.queryByText("Meet art team")).not.toBeInTheDocument(),
      { timeout: 3000 },
    );
    expect(server.called("POST /api/tasks/:id/open")).toHaveLength(0);
    expect(document.querySelector(".celebration")).toBeNull();
  });

  it("completes the focused row with X", async () => {
    const { user, server } = setup();
    const row = await screen.findByRole("listitem", { name: "Meet art team" });
    row.focus();
    await user.keyboard("x");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/complete")).toHaveLength(1),
    );
  });

  it("adds with the full quick-add parser and its preview", async () => {
    const { user, server } = setup();
    server.on("POST /api/tasks/quick-add", () => ({
      status: 201,
      body: {
        parsed: {},
        task: task({ id: "t-new", title: "Send deck", dueDate: "2026-12-15" }),
      },
    }));
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    expect(input).toHaveFocus();
    await user.type(input, "Send deck #alpha tomorrow 15:00");
    const preview = document.querySelector(".quick-preview")!;
    expect(preview).toHaveTextContent("Alpha Launch");
    expect(preview).toHaveTextContent("Tomorrow (2026-12-15)");
    expect(preview).toHaveTextContent("15:00");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add")[0]?.body).toMatchObject(
        { line: "Send deck #alpha tomorrow 15:00" },
      ),
    );
  });

  it("in a browser, a row opens the task in the full app", async () => {
    const { user } = setup();
    await user.click(await screen.findByText("Meet art team"));
    // The app's shell (sidebar) with the task panel asked for.
    expect(
      await screen.findByRole("complementary", { name: "Sidebar" }),
    ).toBeInTheDocument();
  });
});

describe("Mini Today in the Mac app", () => {
  it("opens a row's task in the main window through the host", async () => {
    fakeDesktop();
    const { user, server } = setup();
    await user.click(await screen.findByText("Meet art team"));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/open")).toHaveLength(1),
    );
    expect(
      screen.queryByRole("complementary", { name: "Sidebar" }),
    ).not.toBeInTheDocument();
  });

  it("opens with Enter on a focused row", async () => {
    fakeDesktop();
    const { user, server } = setup();
    const row = await screen.findByRole("listitem", {
      name: "Vendor env setup",
    });
    row.focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-old/open")).toHaveLength(1),
    );
  });

  it("closes on Esc, after quick add's own Esc has cleared the line", async () => {
    const calls = fakeDesktop();
    const { user } = setup();
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Half a thought");
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("");
    expect(calls.hide).toBe(0);
    await user.keyboard("{Escape}");
    expect(calls.hide).toBe(1);
  });

  it("has the menu-bar menu behind ... and a way to the full app", async () => {
    const calls = fakeDesktop();
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Menu" }));
    expect(calls.showMenu).toBe(1);
    await user.click(screen.getByRole("button", { name: "Open Taskbook" }));
    expect(calls.openApp).toBe(1);
  });

  it("has no menu button in a browser", async () => {
    setup();
    await screen.findByText("Meet art team");
    expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
  });
});
