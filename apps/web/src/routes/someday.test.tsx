import { act, screen, waitFor, within } from "@testing-library/react";
import type { TaskView } from "@taskbook/contracts";
import { dispatchLiveEvent } from "../lib/live";
import { renderApp } from "../test/render";
import {
  ALPHA,
  bootstrap,
  detail,
  INBOX,
  project,
  task,
  TODAY,
} from "../test/fixtures";
import { isAppPath } from "../components/layout/AppShell";
import {
  scheduleChoices,
  scheduleLabel,
} from "../components/tasks/PostponeMenu";
import { somedayGroups } from "./SomedayPage";

const PIANO = task({
  id: "t-piano",
  title: "Learn the piano",
  someday: true,
  dueDate: "2026-11-30",
});
const LISBON = task({
  id: "t-lisbon",
  title: "Visit Lisbon",
  projectId: ALPHA.id,
  stageId: "s-beta",
  someday: true,
});
const LISBON_SUB = task({
  id: "t-lisbon-sub",
  title: "Book flights",
  projectId: ALPHA.id,
  stageId: "s-beta",
  parentId: LISBON.id,
  someday: true,
});
const DECK = task({
  id: "t-deck",
  title: "Send the deck",
  projectId: ALPHA.id,
  stageId: "s-pre",
  dueDate: TODAY,
});

const echo =
  (base: TaskView) =>
  (req: { body: unknown }): TaskView => ({
    ...base,
    ...(req.body as object),
  });

describe("the Someday view", () => {
  it("lists parked tasks by project in sidebar order, subtasks under their parent", async () => {
    const { server } = renderApp("/someday", {
      "GET /api/tasks": () => [LISBON, LISBON_SUB, PIANO],
    });
    const inbox = await screen.findByRole("list", { name: "Someday in Inbox" });
    const alpha = screen.getByRole("list", {
      name: "Someday in Alpha Launch",
    });
    expect(
      within(inbox)
        .getAllByRole("listitem")
        .map((li) => li.getAttribute("aria-label")),
    ).toEqual(["Learn the piano"]);
    expect(
      within(alpha)
        .getAllByRole("listitem")
        .map((li) => li.getAttribute("aria-label")),
    ).toEqual(["Visit Lisbon"]);
    // Rows say Someday, not their old (overdue) date.
    const row = within(inbox).getByRole("listitem", {
      name: "Learn the piano",
    });
    expect(within(row).getByText("Someday")).toBeInTheDocument();
    expect(within(row).queryByText(/30 Nov/)).toBeNull();
    expect(screen.getByText(/2 tasks parked/)).toBeInTheDocument();
    expect(server.called("GET /api/tasks")[0]!.query.get("someday")).toBe(
      "true",
    );
  });

  it("says how to park a task when it is empty", async () => {
    renderApp("/someday");
    expect(await screen.findByText("Nothing in Someday")).toBeInTheDocument();
  });

  it("is in the sidebar", async () => {
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Someday" })).toHaveAttribute(
      "href",
      "/someday",
    );
  });

  it("schedules a row for today from its Schedule menu", async () => {
    const { user, server } = renderApp("/someday", {
      "GET /api/tasks": () => [PIANO],
      "PATCH /api/tasks/:id": echo(PIANO),
    });
    await user.click(
      await screen.findByRole("button", { name: 'Schedule "Learn the piano"' }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Today" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t-piano")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t-piano")[0]!.body).toEqual({
      dueDate: TODAY,
      someday: false,
    });
    expect(await screen.findByText("Scheduled for today")).toBeInTheDocument();
  });

  it("schedules on a picked date from the row menu", async () => {
    const { user, server } = renderApp("/someday", {
      "GET /api/tasks": () => [PIANO],
      "PATCH /api/tasks/:id": echo(PIANO),
    });
    await user.click(
      await screen.findByRole("button", {
        name: 'More actions for "Learn the piano"',
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Schedule…" }));
    const dialog = await screen.findByRole("dialog", { name: "Schedule for" });
    await user.click(
      within(dialog).getByRole("button", { name: "Next Monday" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t-piano")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t-piano")[0]!.body).toEqual({
      dueDate: "2026-12-21",
      someday: false,
    });
  });

  it("parks what its quick add adds", async () => {
    const { user, server } = renderApp("/someday", {
      "POST /api/tasks/quick-add": (req) => ({
        parsed: {},
        task: task({
          id: "t-new",
          title: "Read more",
          someday: true,
          ...(req.body as object),
        }),
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Add a task to Someday",
    });
    await user.type(input, "Read more");
    // The preview says Someday instead of a date.
    // (The field is a textarea now: its text matches too.)
    const preview = document.querySelector(".quick-preview") as HTMLElement;
    expect(preview).toHaveTextContent("Read more");
    expect(within(preview).getByText("Someday")).toBeInTheDocument();
    expect(within(preview).queryByText(/Today/)).toBeNull();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/quick-add")[0]!.body).toMatchObject({
      line: "Read more someday",
    });
  });

  it("opens when the host asks (the monthly review was clicked)", async () => {
    renderApp("/");
    await screen.findByRole("navigation", { name: "Main" });
    act(() => dispatchLiveEvent({ type: "open_view", path: "/someday" }));
    expect(
      await screen.findByRole("heading", { name: "Someday", level: 1 }),
    ).toBeInTheDocument();
  });

  it("groups by project order, unknown projects last", () => {
    const other = task({
      id: "x",
      title: "X",
      projectId: "gone",
      someday: true,
    });
    expect(
      somedayGroups([other, LISBON, PIANO], [INBOX.id, ALPHA.id]).map(
        (g) => g.projectId,
      ),
    ).toEqual([INBOX.id, ALPHA.id, "gone"]);
  });
});

describe("parking a task", () => {
  it("moves a row to Someday from its menu", async () => {
    const { user, server } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: [DECK],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "PATCH /api/tasks/:id": echo(DECK),
      "POST /api/undo": () => ({ status: 204 }),
    });
    await user.click(
      await screen.findByRole("button", {
        name: 'More actions for "Send the deck"',
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Move to Someday" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t-deck")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t-deck")[0]!.body).toEqual({
      someday: true,
    });
    // Undoable like other task changes: Undo in the toast takes it back.
    const toast = (await screen.findByText("Moved to Someday")).closest(
      ".toast",
    ) as HTMLElement;
    await user.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(server.called("POST /api/undo")).toHaveLength(1),
    );
  });

  it("parks and schedules selected rows together", async () => {
    const tasks = ["One", "Two"].map((title, i) =>
      task({ id: `t${i}`, title, dueDate: TODAY, sortOrder: i }),
    );
    const { user, server } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: tasks,
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "POST /api/tasks/bulk": (req) => ({
        ids: (req.body as { ids: string[] }).ids,
      }),
    });
    await screen.findByText("One");
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("One"));
    await user.click(screen.getByText("Two"));
    await user.keyboard("{/Meta}");
    const bar = await screen.findByRole("region", { name: "Bulk actions" });
    await user.click(
      within(bar).getByRole("button", { name: "Someday for selected" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Move to Someday" }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/tasks/bulk")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/bulk")[0]!.body).toEqual({
      ids: ["t0", "t1"],
      action: "someday",
    });
    expect(await screen.findByText("Moved 2 to Someday")).toBeInTheDocument();
  });

  it("parks and schedules from the task panel", async () => {
    const { user, server } = renderApp("/?task=t-deck", {
      "GET /api/tasks/:id": () => detail(DECK),
      "PATCH /api/tasks/:id": echo(DECK),
    });
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    await user.click(
      await within(panel).findByRole("button", { name: "Someday" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t-deck")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t-deck")[0]!.body).toEqual({
      someday: true,
    });
  });

  it("shows a parked task's panel with Schedule instead of Postpone", async () => {
    const { user, server } = renderApp("/?task=t-piano", {
      "GET /api/tasks/:id": () => detail(PIANO),
      "PATCH /api/tasks/:id": echo(PIANO),
    });
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    expect(
      await within(panel).findByText("In Someday: not due until scheduled."),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole("group", { name: "Postpone" })).toBeNull();
    const group = within(panel).getByRole("group", { name: "Schedule" });
    await user.click(
      within(group).getByRole("button", { name: "Schedule tomorrow" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t-piano")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t-piano")[0]!.body).toEqual({
      dueDate: "2026-12-15",
      someday: false,
    });
  });
});

describe("Someday in a project", () => {
  const routes = {
    "GET /api/tasks": () => [DECK, LISBON],
  };

  it("keeps parked tasks in a collapsed group at the bottom of the list", async () => {
    const { user } = renderApp("/projects/alpha", routes);
    await screen.findByRole("list", { name: "Pre-production tasks" });
    expect(screen.queryByText("Visit Lisbon")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Someday" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText("1 in Someday")).toBeInTheDocument();
    await user.click(toggle);
    const list = screen.getByRole("list", { name: "Someday tasks" });
    expect(within(list).getByText("Visit Lisbon")).toBeInTheDocument();
    // Stage names show, since the group mixes stages.
    expect(within(list).getByText("Beta")).toBeInTheDocument();
  });

  it("leaves parked tasks off the calendar", async () => {
    renderApp("/projects/alpha/calendar", {
      "GET /api/tasks": () => [DECK, { ...LISBON, dueDate: TODAY }],
    });
    expect(await screen.findByText("Send the deck")).toBeInTheDocument();
    expect(screen.queryByText("Visit Lisbon")).toBeNull();
  });
});

describe("Someday in All tasks", () => {
  it("filters parked tasks in or out", async () => {
    const { user, server } = renderApp("/tasks", {
      "GET /api/tasks": () => [PIANO, DECK],
    });
    const row = await screen.findByRole("listitem", {
      name: "Learn the piano",
    });
    expect(within(row).getByText("Someday")).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Someday" }),
      "Without Someday",
    );
    await waitFor(() =>
      expect(server.called("GET /api/tasks").at(-1)!.query.get("someday")).toBe(
        "false",
      ),
    );
  });
});

describe("someday: review fixes", () => {
  it("offers no Nudge on a parked waiting task", async () => {
    renderApp("/someday", {
      "GET /api/tasks": () => [
        { ...PIANO, status: "waiting", dueDate: "2026-12-01" },
      ],
    });
    await screen.findByRole("listitem", { name: "Learn the piano" });
    expect(
      screen.queryByRole("button", { name: 'Nudge about "Learn the piano"' }),
    ).toBeNull();
  });

  it("labels schedule choices with the day they mean", () => {
    // Monday: all three.
    expect(scheduleChoices(TODAY).map((c) => [c.label, c.date])).toEqual([
      ["Today", TODAY],
      ["Tomorrow", "2026-12-15"],
      ["Next Monday", "2026-12-21"],
    ]);
    // Friday and Saturday: no "Tomorrow" that is really Monday.
    for (const day of ["2026-12-18", "2026-12-19"])
      expect(scheduleChoices(day).map((c) => c.label)).toEqual([
        "Today",
        "Next Monday",
      ]);
    // Sunday: tomorrow is Monday, said once.
    expect(scheduleChoices("2026-12-20").map((c) => c.label)).toEqual([
      "Today",
      "Tomorrow",
    ]);
    expect(scheduleLabel({ label: "Next Monday" })).toBe(
      "Schedule next Monday",
    );
  });

  it("opens only paths in the app", () => {
    expect(isAppPath("/someday")).toBe(true);
    expect(isAppPath("//evil.example")).toBe(false);
    expect(isAppPath("https://evil.example")).toBe(false);
    expect(isAppPath(undefined)).toBe(false);
  });
});

describe("the Someday review setting", () => {
  it("turns the monthly review off", async () => {
    const boot = bootstrap({
      projects: [INBOX, project({ id: "p", name: "P" })],
    });
    const { user, server } = renderApp(
      "/settings/notifications",
      {
        "PATCH /api/settings": (req) => ({
          ...boot.settings,
          ...(req.body as object),
        }),
      },
      boot,
    );
    const toggle = await screen.findByRole("checkbox", {
      name: "Someday review",
    });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/settings")[0]!.body).toEqual({
      notifications: { somedayReview: false },
    });
  });
  it("lists Jira done, Someday review and Focus done side by side", async () => {
    renderApp("/settings/notifications");
    for (const name of ["Jira done", "Someday review", "Focus done"])
      expect(await screen.findByRole("checkbox", { name })).toBeChecked();
  });
});
