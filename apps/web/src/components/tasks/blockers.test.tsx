import { act, screen, waitFor, within } from "@testing-library/react";
import type { ChangeEvent } from "@taskbook/contracts";
import { dispatchLiveEvent } from "../../lib/live";
import { resetClosedHere, unblockedMessages } from "../../lib/unblocked";
import { detail, task, TODAY } from "../../test/fixtures";
import { renderApp } from "../../test/render";

const T = task({ id: "t1", title: "Ship the build", projectId: "alpha" });
const CRASH = task({ id: "t2", title: "Fix the crash", status: "doing" });
const LOGS = task({ id: "t3", title: "Get the logs", status: "done" });
const PLAYTEST = task({ id: "t4", title: "Run the playtest" });
const OTHER = task({ id: "3f9c2a71-0000", title: "Fix the crash report" });

const ref = (t: typeof T) => ({ id: t.id, title: t.title, status: t.status });

function panel() {
  return renderApp("/?task=t1", {
    "GET /api/tasks/:id": (_req, p) =>
      p.id === "t1"
        ? detail(
            { ...T, openBlockers: [ref(CRASH)] },
            { blockedBy: [ref(CRASH), ref(LOGS)], blocking: [ref(PLAYTEST)] },
          )
        : detail(task({ id: p.id, title: `Task ${p.id}` })),
    "GET /api/search": () => ({
      tasks: [T, CRASH, OTHER],
      projects: [],
      people: [],
    }),
    "POST /api/tasks/:id/blockers": () => T,
    "DELETE /api/tasks/:id/blockers/:blockerId": () => T,
  });
}

beforeEach(() => resetClosedHere());

describe("blocked by, in the task panel", () => {
  it("lists blockers with their status and the tasks it blocks", async () => {
    panel();
    const list = await screen.findByRole("list", { name: "Blocked by" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("Doing:")).toBeInTheDocument();
    expect(items[1]).toHaveClass("closed");
    expect(screen.getByText("1 open")).toBeInTheDocument();
    const blocking = screen.getByRole("list", { name: "Blocking" });
    expect(
      within(blocking).getByRole("button", { name: "Run the playtest" }),
    ).toBeInTheDocument();
    // Read-only: nothing to remove there.
    expect(within(blocking).queryByRole("button", { name: /Remove/ })).toBe(
      null,
    );
  });

  it("opens a blocker and removes one", async () => {
    const { user, server } = panel();
    await user.click(
      await screen.findByRole("button", {
        name: 'Remove blocker "Get the logs"',
      }),
    );
    await waitFor(() =>
      expect(server.called("DELETE /api/tasks/t1/blockers/t3")).toHaveLength(1),
    );
    expect(
      await screen.findByText('No longer blocked by "Get the logs"'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Fix the crash" }));
    await waitFor(() =>
      expect(server.called("GET /api/tasks/t2").length).toBeGreaterThan(0),
    );
  });

  it("adds a blocker from a search, by keyboard, leaving out itself and linked ones", async () => {
    const { user, server } = panel();
    const input = await screen.findByRole("combobox", {
      name: 'Add a task "Ship the build" is blocked by',
    });
    await user.type(input, "crash");
    const listbox = await screen.findByRole("listbox", { name: "Tasks" });
    const options = within(listbox).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Fix the crash report#3f9c2a71",
    ]);
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/blockers")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/t1/blockers")[0]!.body).toEqual({
      blockedById: "3f9c2a71-0000",
    });
    expect(input).toHaveValue("");
  });

  it("shows the host's refusal of a loop", async () => {
    const { user, server } = panel();
    server.on("POST /api/tasks/:id/blockers", () => ({
      status: 400,
      body: {
        error: {
          code: "bad_request",
          message: 'That would make a loop: "A" waits for "B" waits for "A".',
        },
      },
    }));
    await user.type(
      await screen.findByRole("combobox", { name: /is blocked by/ }),
      "report",
    );
    await user.click(
      within(await screen.findByRole("listbox", { name: "Tasks" })).getByRole(
        "option",
      ),
    );
    expect(
      await screen.findByText(
        'That would make a loop: "A" waits for "B" waits for "A".',
      ),
    ).toBeInTheDocument();
  });
});

describe("blocked chip", () => {
  it("marks a blocked task's row and names its blockers", async () => {
    renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: [
          task({
            id: "t5",
            title: "Send the build",
            dueDate: TODAY,
            openBlockers: [ref(CRASH), ref(PLAYTEST)],
          }),
          task({ id: "t6", title: "Free task", dueDate: TODAY }),
        ],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
    });
    const row = await screen.findByRole("listitem", { name: "Send the build" });
    const chip = within(row).getByText("Blocked").parentElement!;
    expect(chip).toHaveAttribute(
      "title",
      'Blocked by "Fix the crash" and "Run the playtest"',
    );
    expect(
      within(row).getByText(
        'Blocked by "Fix the crash" and "Run the playtest"',
      ),
    ).toBeInTheDocument();
    const free = screen.getByRole("listitem", { name: "Free task" });
    expect(within(free).queryByText("Blocked")).toBeNull();
  });
});

describe("unblocked toast", () => {
  const change = (over: Partial<ChangeEvent>): ChangeEvent => ({
    type: "change",
    actor: "user",
    entities: ["tasks", "history"],
    taskIds: [],
    projectIds: [],
    at: "2026-12-14T09:00:00.000Z",
    ...over,
  });

  function today() {
    const BLOCKER = task({ id: "t7", title: "Fix the crash", dueDate: TODAY });
    return renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: [BLOCKER],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "POST /api/tasks/:id/complete": () => ({
        ...BLOCKER,
        status: "done",
      }),
      "GET /api/tasks/:id": (_req, p) =>
        detail(task({ id: p.id, title: "Run the playtest" })),
    });
  }

  it("says what completing a task here unblocked, with Open", async () => {
    const { user, server } = today();
    const row = await screen.findByRole("listitem", { name: "Fix the crash" });
    await user.click(
      within(row).getByRole("checkbox", { name: /Fix the crash/ }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t7/complete")).toHaveLength(1),
    );
    act(() =>
      dispatchLiveEvent(
        change({
          unblocked: [{ id: "t4", title: "Run the playtest", by: "t7" }],
        }),
      ),
    );
    const toast = (await screen.findByText("Unblocked: Run the playtest"))
      .parentElement!;
    await user.click(within(toast).getByRole("button", { name: "Open" }));
    await waitFor(() =>
      expect(server.called("GET /api/tasks/t4").length).toBeGreaterThan(0),
    );
  });

  it("stays quiet for another window's completion, not for an AI assistant's", async () => {
    today();
    await screen.findByRole("listitem", { name: "Fix the crash" });
    act(() =>
      dispatchLiveEvent(
        change({ unblocked: [{ id: "t4", title: "Elsewhere", by: "t9" }] }),
      ),
    );
    act(() =>
      dispatchLiveEvent(
        change({
          actor: "mcp",
          unblocked: [{ id: "t8", title: "By the assistant", by: "t9" }],
        }),
      ),
    );
    expect(
      await screen.findByText("Unblocked: By the assistant"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Unblocked: Elsewhere")).toBeNull();
  });
});

describe("unblockedMessages", () => {
  it("gives each of a few its own toast, then counts the rest", () => {
    const list = ["A", "B", "C", "D", "E"].map((title, i) => ({
      id: `u${i}`,
      title,
      by: "x",
    }));
    expect(unblockedMessages(list.slice(0, 1))).toEqual([
      { message: "Unblocked: A", taskId: "u0" },
    ]);
    expect(unblockedMessages(list).map((m) => m.message)).toEqual([
      "Unblocked: A",
      "Unblocked: B",
      "Unblocked: C",
      "2 more tasks unblocked",
    ]);
  });
});
