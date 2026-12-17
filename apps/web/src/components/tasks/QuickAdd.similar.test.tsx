import { screen, waitFor, within } from "@testing-library/react";
import type { SimilarTask, SimilarTasksRequest } from "@taskbook/contracts";
import { renderApp } from "../../test/render";
import { detail, task } from "../../test/fixtures";

const OLD = task({
  id: "t-old",
  title: "Send the deck",
  projectId: "alpha",
  dueDate: "2026-12-15",
});

const match = (over: Partial<SimilarTask> = {}): SimilarTask => ({
  id: OLD.id,
  title: OLD.title,
  status: "todo",
  projectId: OLD.projectId,
  parentId: null,
  dueDate: OLD.dueDate,
  dueTime: null,
  reason: "title",
  ...over,
});

/** A host that finds OLD for any title with "deck" in it. */
const similarRoute = (req: { body: unknown }) => ({
  items: (req.body as SimilarTasksRequest).items.map((i) => ({
    similar: /deck/i.test(i.title) ? [match()] : [],
    sameAs: [],
  })),
});

describe("quick add duplicate warning", () => {
  it("names a similar open task once typing pauses, and Enter still adds", async () => {
    const { user, server } = renderApp("/", {
      "POST /api/tasks/similar": similarRoute,
      "POST /api/tasks/quick-add": () => ({
        status: 201,
        body: { parsed: {}, task: task({ id: "t-new", title: "Send deck" }) },
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Send deck #alpha https://docs.example/a");

    const warning = await screen.findByRole("list", {
      name: "Possible duplicates",
    });
    expect(warning).toHaveTextContent(
      "Similar open task: Send the deck - 🚀 Alpha Launch - Tomorrow",
    );
    // One request for the whole burst of typing, with the parsed title and link.
    expect(server.called("POST /api/tasks/similar")).toHaveLength(1);
    expect(server.called("POST /api/tasks/similar")[0]!.body).toEqual({
      items: [{ title: "Send deck", links: ["https://docs.example/a"] }],
    });

    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add")).toHaveLength(1),
    );
    expect(input).toHaveValue("");
    expect(
      screen.queryByRole("list", { name: "Possible duplicates" }),
    ).toBeNull();
  });

  it("opens a match in the panel and closes the quick-add dialog", async () => {
    const { user } = renderApp("/", {
      "POST /api/tasks/similar": similarRoute,
      "GET /api/tasks/:id": () => detail(OLD),
    });
    await screen.findByRole("heading", { name: "Today" });
    await user.keyboard("n");
    const dialog = await screen.findByRole("dialog", { name: "New task" });
    await user.type(
      within(dialog).getByRole("textbox", { name: "Quick add a task" }),
      "Deck review",
    );
    await user.click(
      await within(dialog).findByRole("button", {
        name: /Send the deck - .*Alpha Launch/,
      }),
    );
    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue(
      "Send the deck",
    );
    expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();
  });

  it("asks once for every batch row and flags rows that repeat", async () => {
    const { user, server } = renderApp("/", {
      "POST /api/tasks/similar": similarRoute,
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.click(input);
    await user.paste("- Buy milk\n- Send deck ABC-12\n- buy MILK!");

    const batch = document.querySelector(".quick-batch") as HTMLElement;
    await within(batch).findByText(/Similar open task/);
    const rows = batch.querySelectorAll(".quick-batch-row");
    expect(rows[0]).not.toHaveTextContent("Similar open task");
    expect(rows[1]).toHaveTextContent("Similar open task: Send the deck");
    expect(rows[2]).toHaveTextContent("Same as line 1");
    expect(server.called("POST /api/tasks/similar")).toHaveLength(1);
    expect(server.called("POST /api/tasks/similar")[0]!.body).toEqual({
      items: [
        { title: "Buy milk", links: [] },
        { title: "Send deck ABC-12", links: [] },
        { title: "buy MILK!", links: [] },
      ],
    });

    // Taking out the repeat clears its warning.
    await user.click(
      within(batch).getByRole("button", { name: /Remove line 3/ }),
    );
    expect(batch).not.toHaveTextContent("Same as line");
  });

  it("never blocks adding when the check fails", async () => {
    const { user, server } = renderApp("/", {
      "POST /api/tasks/similar": () => ({ status: 500, body: {} }),
      "POST /api/tasks/quick-add": () => ({
        status: 201,
        body: { parsed: {}, task: task({ id: "t2", title: "Deck" }) },
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Deck");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/similar")).toHaveLength(1),
    );
    expect(
      screen.queryByRole("list", { name: "Possible duplicates" }),
    ).toBeNull();
    await user.keyboard("{Enter}");
    expect(await screen.findByText('Added "Deck"')).toBeInTheDocument();
  });
});
