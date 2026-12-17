import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { TaskView } from "@taskbook/contracts";
import { vi } from "vitest";
import { renderApp } from "../test/render";
import { detail, task, TODAY } from "../test/fixtures";
import type { Handler } from "../test/server";
import { UNDO_LIMIT, undoStack } from "./undo";

describe("the undo stack", () => {
  it("keeps the newest changes, takes the newest first or one by id", () => {
    for (let i = 1; i <= UNDO_LIMIT + 5; i++)
      undoStack.push({ label: `c${i}`, tokens: [`t${i}`] });
    expect(undoStack.list()).toHaveLength(UNDO_LIMIT);
    expect(undoStack.list()[0]!.label).toBe("c6");
    expect(undoStack.take()!.label).toBe("c25");
    const c10 = undoStack.list().find((e) => e.label === "c10")!;
    expect(undoStack.take(c10.id)).toBe(c10);
    expect(undoStack.take(c10.id)).toBeUndefined();
    expect(undoStack.list()).toHaveLength(UNDO_LIMIT - 2);
  });
});

const WRITE = task({ id: "t1", title: "Write the brief", dueDate: TODAY });
const READ = task({ id: "t2", title: "Read the notes", dueDate: TODAY });
const SHIPPED = task({
  id: "t3",
  title: "Ship the build",
  dueDate: TODAY,
  status: "done",
});

/** Today with three tasks; a PATCH or move changes the task it names. */
function setup(routes: Record<string, Handler> = {}) {
  const tasks = [WRITE, READ, SHIPPED].map((t) => ({ ...t }));
  const byId = (id: string) => tasks.find((t) => t.id === id)!;
  return renderApp("/", {
    "GET /api/agenda": () => ({
      today: TODAY,
      overdue: [],
      dueToday: tasks,
      upcoming: [],
      waiting: [],
      days: 7,
    }),
    "GET /api/tasks/:id": (_req, { id }) => detail(byId(id)),
    "POST /api/tasks/:id/complete": (_req, { id }) => ({
      ...byId(id),
      status: "done",
    }),
    "POST /api/tasks/:id/reopen": (_req, { id }) => ({
      ...byId(id),
      status: "todo",
    }),
    "POST /api/tasks/:id/postpone": (_req, { id }) => ({
      ...byId(id),
      dueDate: "2026-12-15",
    }),
    "PATCH /api/tasks/:id": (req, { id }) =>
      Object.assign(byId(id), req.body as Partial<TaskView>),
    "POST /api/tasks/:id/move": (req, { id }) =>
      Object.assign(byId(id), req.body as Partial<TaskView>),
    "POST /api/tasks/bulk": (req) => ({
      ids: (req.body as { ids: string[] }).ids,
    }),
    "POST /api/undo": () => ({ status: 204 }),
    ...routes,
  });
}

const check = (title: string) =>
  screen.findByRole("checkbox", { name: new RegExp(`"${title}"`) });
const undoCalls = (server: ReturnType<typeof setup>["server"]) =>
  server.called("POST /api/undo").map((c) => c.body);
/** Ctrl+Z: jsdom is not a Mac (see the Mac test below). */
const cmdZ = () =>
  fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });

describe("undo toasts", () => {
  it("says what was done, and Undo takes it back", async () => {
    const { user, server } = setup();
    await user.click(await check("Write the brief"));
    const toast = (await screen.findByText("Done: Write the brief")).closest(
      ".toast",
    ) as HTMLElement;
    expect(toast.closest("[role='status']")).not.toBeNull();
    await user.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(undoCalls(server)).toEqual([{ tokens: ["undo-1"] }]),
    );
    expect(
      await screen.findByText("Undone: Done: Write the brief"),
    ).toBeInTheDocument();
    // Taken off the stack: Cmd+Z has nothing left.
    cmdZ();
    expect(await screen.findByText("Nothing to undo")).toBeInTheDocument();
    expect(undoCalls(server)).toHaveLength(1);
  });

  it("reopens a done task, and undoes that", async () => {
    const { user, server } = setup();
    await user.click(await check("Ship the build"));
    expect(
      await screen.findByText("Reopened: Ship the build"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(undoCalls(server)).toHaveLength(1));
  });

  it("shows one Undo at a time: the newest change's", async () => {
    const { user } = setup();
    await user.click(await check("Write the brief"));
    await screen.findByText("Done: Write the brief");
    await user.click(await check("Read the notes"));
    await screen.findByText("Done: Read the notes");
    expect(screen.queryByText("Done: Write the brief")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
  });

  it("just says it when the host had nothing to undo", async () => {
    const { user } = setup({
      "POST /api/tasks/:id/postpone": () => ({
        status: 200,
        body: { ...WRITE, dueDate: TODAY },
        headers: { "taskbook-undo": "" },
      }),
    });
    await user.click(
      await screen.findByRole("button", { name: 'Postpone "Write the brief"' }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Today" }));
    expect(
      await screen.findByText("Postponed to 14 Dec: Write the brief"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says why when the undo is refused", async () => {
    const { user } = setup({
      "POST /api/undo": () => ({
        status: 409,
        body: {
          error: {
            code: "conflict",
            message: "It has changed since; undo the newer change first.",
          },
        },
      }),
    });
    await user.click(await check("Write the brief"));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(
      await screen.findByText(
        "It has changed since; undo the newer change first.",
      ),
    ).toBeInTheDocument();
  });
});

describe("Cmd+Z", () => {
  it("takes back the newest change first, even after its toast is gone", async () => {
    const { user, server } = setup();
    await user.click(await check("Write the brief"));
    await screen.findByText("Done: Write the brief");
    await user.click(
      await screen.findByRole("button", { name: 'Postpone "Read the notes"' }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "+1 day" }));
    await screen.findByText("Postponed to 15 Dec: Read the notes");

    cmdZ();
    await waitFor(() =>
      expect(undoCalls(server)).toEqual([{ tokens: ["undo-2"] }]),
    );
    expect(
      await screen.findByText("Undone: Postponed to 15 Dec: Read the notes"),
    ).toBeInTheDocument();
    cmdZ();
    await waitFor(() => expect(undoCalls(server)).toHaveLength(2));
    expect(undoCalls(server)[1]).toEqual({ tokens: ["undo-1"] });
  });

  it("is Cmd+Z on a Mac (Ctrl+Z does nothing there), and says so", async () => {
    const platform = vi
      .spyOn(navigator, "platform", "get")
      .mockReturnValue("MacIntel");
    try {
      const { user, server } = setup();
      await user.click(await check("Write the brief"));
      expect(
        await screen.findByRole("button", { name: "Undo" }),
      ).toHaveAttribute("title", "Undo (⌘Z)");
      cmdZ();
      await new Promise((r) => setTimeout(r, 50));
      expect(undoCalls(server)).toEqual([]);
      fireEvent.keyDown(document.body, { key: "z", metaKey: true });
      await waitFor(() => expect(undoCalls(server)).toHaveLength(1));
    } finally {
      platform.mockRestore();
    }
  });

  it("says Ctrl+Z off a Mac", async () => {
    const { user } = setup();
    await user.click(await check("Write the brief"));
    expect(await screen.findByRole("button", { name: "Undo" })).toHaveAttribute(
      "title",
      "Undo (Ctrl+Z)",
    );
  });

  it("leaves Ctrl+Z in a text field (and Ctrl+Shift+Z) alone", async () => {
    const { user, server } = setup();
    await user.click(await check("Write the brief"));
    await screen.findByText("Done: Write the brief");
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    fireEvent.keyDown(document.body, {
      key: "z",
      ctrlKey: true,
      shiftKey: true,
    });
    field.remove();
    await new Promise((r) => setTimeout(r, 50));
    expect(undoCalls(server)).toEqual([]);
    expect(undoStack.list()).toHaveLength(1);
  });
});

describe("what can be undone", () => {
  it("a status change from the row menu", async () => {
    const { user, server } = setup();
    await user.click(
      await screen.findByRole("button", {
        name: 'More actions for "Write the brief"',
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Set doing" }));
    expect(
      await screen.findByText("Doing: Write the brief"),
    ).toBeInTheDocument();
    expect(server.called("PATCH /api/tasks/t1")[0]!.body).toEqual({
      status: "doing",
    });
    cmdZ();
    await waitFor(() => expect(undoCalls(server)).toHaveLength(1));
  });

  it("a due date change and a move from the task panel", async () => {
    const { user, server } = setup();
    await user.click(await screen.findByText("Write the brief"));
    const due = await screen.findByLabelText("Due date");
    due.focus();
    fireEvent.change(due, { target: { value: "2026-12-20" } });
    fireEvent.blur(due);
    expect(
      await screen.findByText("Due 20 Dec: Write the brief"),
    ).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Project"), "alpha");
    expect(
      await screen.findByText("Moved to Alpha Launch: Write the brief"),
    ).toBeInTheDocument();
    expect(server.called("POST /api/tasks/t1/move")[0]!.body).toEqual({
      projectId: "alpha",
      stageId: null,
    });
    // Focus is on the select: Cmd+Z still undoes (a select has no undo).
    fireEvent.keyDown(screen.getByLabelText("Project"), {
      key: "z",
      ctrlKey: true,
    });
    await waitFor(() =>
      expect(undoCalls(server)).toEqual([{ tokens: ["undo-2"] }]),
    );
  });

  it("every bulk action, the whole selection at once", async () => {
    const { user, server } = setup();
    const select = async () => {
      await user.keyboard("{Meta>}");
      await user.click(await screen.findByText("Write the brief"));
      await user.click(screen.getByText("Read the notes"));
      await user.keyboard("{/Meta}");
      return screen.findByRole("region", { name: "Bulk actions" });
    };
    let bar = await select();
    await user.click(
      within(bar).getByRole("button", { name: "Set status of selected" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Done" }));
    expect(await screen.findByText("Done: 2 tasks")).toBeInTheDocument();

    bar = await select();
    await user.click(
      within(bar).getByRole("button", { name: "Move selected" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Alpha Launch / Beta" }),
    );
    expect(
      await screen.findByText("Moved 2 tasks to Alpha Launch / Beta"),
    ).toBeInTheDocument();

    bar = await select();
    await user.click(
      within(bar).getByRole("button", { name: "Postpone selected" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "+1 day" }));
    expect(await screen.findByText("Postponed 2 tasks")).toBeInTheDocument();

    cmdZ();
    cmdZ();
    cmdZ();
    await waitFor(() => expect(undoCalls(server)).toHaveLength(3));
    expect(undoCalls(server)).toEqual([
      { tokens: ["undo-3"] },
      { tokens: ["undo-2"] },
      { tokens: ["undo-1"] },
    ]);
  });
});
