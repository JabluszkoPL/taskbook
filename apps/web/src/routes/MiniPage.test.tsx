import { act, screen, waitFor, within } from "@testing-library/react";
import type { AgendaView, ChangeEvent } from "@taskbook/contracts";
import { dispatchLiveEvent } from "../lib/live";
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
  const setAgenda = (next: Partial<AgendaView>) => {
    current = { ...current, ...next };
  };
  return { ...utils, setAgenda };
}

function change(over: Partial<ChangeEvent> = {}): ChangeEvent {
  return {
    type: "change",
    actor: "user",
    entities: ["tasks"],
    taskIds: [],
    projectIds: [],
    at: "2026-12-14T10:00:00.000Z",
    ...over,
  };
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

  it("follows the host's live changes", async () => {
    const { setAgenda } = setup();
    await screen.findByText("Meet art team");
    setAgenda({
      dueToday: [
        NOW,
        task({ id: "t-mcp", title: "Added elsewhere", dueDate: TODAY }),
      ],
    });
    act(() => dispatchLiveEvent(change({ actor: "mcp", taskIds: ["t-mcp"] })));
    expect(await screen.findByText("Added elsewhere")).toBeInTheDocument();
    expect(await screen.findByText(/2 tasks today/)).toBeInTheDocument();
  });

  it("refetches and puts the caret in quick add each time it shows", async () => {
    const { server, setAgenda } = setup();
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await screen.findByText("Meet art team");
    const before = server.called("GET /api/agenda").length;
    input.blur();
    expect(input).not.toHaveFocus();
    setAgenda({ overdue: [] });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() =>
      expect(server.called("GET /api/agenda").length).toBeGreaterThan(before),
    );
    expect(input).toHaveFocus();
    await waitFor(() =>
      expect(screen.queryByText("Vendor env setup")).not.toBeInTheDocument(),
    );
  });

  it("moves from quick add to the first task with Down", async () => {
    const { user } = setup();
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await screen.findByText("Vendor env setup");
    input.focus();
    await user.keyboard("{ArrowDown}");
    expect(
      screen.getByRole("listitem", { name: "Vendor env setup" }),
    ).toHaveFocus();
  });

  it("toasts a badge its own completion unlocked, and only that", async () => {
    const { user, server } = setup();
    act(() =>
      dispatchLiveEvent(
        change({
          achievements: [
            {
              id: "night-owl",
              unlockedAt: "2026-12-14T10:00:00.000Z",
              taskId: "t-old",
            },
          ],
        }),
      ),
    );
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Meet art team" done',
      }),
    );
    expect(screen.queryByText(/Badge unlocked/)).toBeNull();
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/complete")).toHaveLength(1),
    );
    act(() =>
      dispatchLiveEvent(
        change({
          achievements: [
            {
              id: "night-owl",
              unlockedAt: "2026-12-14T10:00:00.000Z",
              taskId: "t-now",
            },
          ],
        }),
      ),
    );
    expect(
      await screen.findByText(/Badge unlocked: .*Night Owl/),
    ).toBeInTheDocument();
  });

  it("reopens a quick uncheck only after the completion has landed", async () => {
    const { user, server } = setup();
    let land: () => void = () => {};
    server.on(
      "POST /api/tasks/:id/complete",
      () =>
        new Promise((resolve) => {
          land = () => resolve({ ...NOW, status: "done" });
        }),
    );
    server.on("POST /api/tasks/:id/reopen", () => NOW);
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Meet art team" done',
      }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: 'Reopen "Meet art team"' }),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(server.called("POST /api/tasks/t-now/reopen")).toHaveLength(0);
    land();
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-now/reopen")).toHaveLength(1),
    );
    const complete = server.calls.findIndex((c) =>
      c.path.endsWith("/complete"),
    );
    const reopen = server.calls.findIndex((c) => c.path.endsWith("/reopen"));
    expect(complete).toBeLessThan(reopen);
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

describe("Mini Today rows: star and Jira done", () => {
  it("marks starred rows and rows whose Jira is all done", async () => {
    setup({
      overdue: [],
      dueToday: [
        { ...NOW, starred: true },
        { ...NEXT, id: "t-jira", title: "Ship ABC-1", jiraDoneSuggested: true },
      ],
      upcoming: [],
    });
    const star = (await screen.findByText("Meet art team")).closest("li")!;
    expect(star).toHaveClass("starred");
    expect(star).toHaveAccessibleName("Starred: Meet art team");
    const jira = screen.getByText("Ship ABC-1").closest("li")!;
    expect(within(jira).getByText("Jira done")).toBeInTheDocument();
    expect(within(star).queryByText("Jira done")).not.toBeInTheDocument();
  });
});
