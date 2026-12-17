import { screen, waitFor, within } from "@testing-library/react";
import type { TrashItem, TrashList } from "@taskbook/contracts";
import { renderApp } from "../test/render";
import { ALPHA, task } from "../test/fixtures";

const DECK = task({ id: "t-deck", title: "Deck review", projectId: ALPHA.id });
const SURVEY = task({ id: "t-survey", title: "Send the survey" });

function item(t: TrashItem["task"], over: Partial<TrashItem> = {}): TrashItem {
  return {
    task: t,
    deletedAt: "2026-12-14T08:00:00.000Z",
    daysLeft: 30,
    subtaskCount: 0,
    parentTitle: null,
    ...over,
  };
}

function trashPage(items: TrashItem[]) {
  let list: TrashList = { items, retentionDays: 30 };
  const drop = (id: string) => {
    list = { ...list, items: list.items.filter((i) => i.task.id !== id) };
  };
  return renderApp("/trash", {
    "GET /api/trash": () => list,
    "POST /api/trash/:id/restore": (_req, { id }) => {
      drop(id!);
      return items.find((i) => i.task.id === id)!.task;
    },
    "DELETE /api/trash/:id": (_req, { id }) => {
      drop(id!);
      return { deleted: 1 };
    },
    "DELETE /api/trash": () => {
      const deleted = list.items.length;
      list = { ...list, items: [] };
      return { deleted };
    },
  });
}

describe("Trash view", () => {
  it("is in the sidebar and lists deleted tasks with their project", async () => {
    trashPage([
      item(DECK, { subtaskCount: 2, daysLeft: 29 }),
      item(SURVEY, { daysLeft: 1 }),
    ]);
    const sidebar = await screen.findByRole("complementary", {
      name: "Sidebar",
    });
    expect(
      within(sidebar).getByRole("link", { name: "Trash" }),
    ).toHaveAttribute("aria-current", "page");
    const table = await screen.findByRole("table", { name: "Trash" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Deck review"),
      expect.stringContaining("Send the survey"),
    ]);
    expect(rows[0]).toHaveTextContent("With 2 subtasks");
    expect(rows[0]).toHaveTextContent("Alpha Launch");
    expect(rows[0]).toHaveTextContent("in 29 days");
    expect(rows[1]).toHaveTextContent("in 1 day");
  });

  it("restores a task", async () => {
    const { user, server } = trashPage([item(DECK), item(SURVEY)]);
    await user.click(
      await screen.findByRole("button", { name: 'Restore "Deck review"' }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/trash/t-deck/restore")).toHaveLength(1),
    );
    expect(
      await screen.findByText('Restored "Deck review"'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("Deck review")).not.toBeInTheDocument(),
    );
  });

  it("deletes one forever only after confirming", async () => {
    const { user, server } = trashPage([item(DECK), item(SURVEY)]);
    await user.click(
      await screen.findByRole("button", {
        name: 'Delete forever: "Deck review"',
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Delete forever?",
    });
    expect(dialog).toHaveTextContent("cannot be undone");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(server.called("DELETE /api/trash/t-deck")).toHaveLength(0);

    await user.click(
      screen.getByRole("button", { name: 'Delete forever: "Deck review"' }),
    );
    await user.click(
      within(
        await screen.findByRole("dialog", { name: "Delete forever?" }),
      ).getByRole("button", { name: "Delete forever" }),
    );
    await waitFor(() =>
      expect(server.called("DELETE /api/trash/t-deck")).toHaveLength(1),
    );
  });

  it("empties the trash after confirming", async () => {
    const { user, server } = trashPage([item(DECK), item(SURVEY)]);
    await user.click(
      await screen.findByRole("button", { name: "Empty trash" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Empty the trash?",
    });
    expect(dialog).toHaveTextContent("2 tasks will be deleted for good");
    await user.click(
      within(dialog).getByRole("button", { name: "Empty trash" }),
    );
    await waitFor(() =>
      expect(server.called("DELETE /api/trash")).toHaveLength(1),
    );
    expect(await screen.findByText("The trash is empty")).toBeInTheDocument();
  });
});

describe("deleting a task", () => {
  it("moves it to the trash from the row menu, and Undo restores it", async () => {
    const { user, server } = renderApp("/tasks", {
      "GET /api/tasks": () => [SURVEY],
      "DELETE /api/tasks/:id": () => ({ status: 204 }),
      "POST /api/undo": () => ({ status: 204 }),
    });
    await user.click(
      await screen.findByRole("button", {
        name: 'More actions for "Send the survey"',
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await waitFor(() =>
      expect(server.called("DELETE /api/tasks/t-survey")).toHaveLength(1),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      await screen.findByText("Moved to trash: Send the survey"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(server.called("POST /api/undo")[0]?.body).toEqual({
        tokens: ["undo-1"],
      }),
    );
    expect(
      await screen.findByText("Restored: Send the survey"),
    ).toBeInTheDocument();
  });

  it("finds the Trash in the command palette", async () => {
    const { user } = renderApp("/");
    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(
      await screen.findByRole("combobox", { name: /search/i }),
      "trash",
    );
    expect(
      await screen.findByRole("option", { name: /Trash/ }),
    ).toBeInTheDocument();
  });
});
