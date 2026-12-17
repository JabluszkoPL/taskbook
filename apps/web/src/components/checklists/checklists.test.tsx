import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Checklist } from "@taskbook/core";
import { detail, task } from "../../test/fixtures";
import { requestApplyChecklist } from "../../lib/checklists";
import { renderApp } from "../../test/render";
import { appliedMessage, checklistMatches } from "./ChecklistModals";

const RELEASE: Checklist = {
  id: "c1",
  name: "Release checklist",
  items: [
    { title: "Smoke test" },
    { title: "Update changelog" },
    { title: "Tag build" },
  ],
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};
const REVIEW: Checklist = {
  ...RELEASE,
  id: "c2",
  name: "Code review",
  items: [{ title: "Read the diff", notes: "All files" }],
};

const T = task({ id: "t1", title: "Ship 1.2" });
const SUB = task({ id: "s1", title: "Smoke test", parentId: "t1" });

function panel(subtasks = [SUB]) {
  return renderApp("/?task=t1", {
    "GET /api/tasks/:id": () => detail(T, { subtasks }),
    "GET /api/checklists": () => [REVIEW, RELEASE],
    "POST /api/checklists/:id/apply": () => ({
      status: 201,
      body: { taskId: "t1", taskIds: ["n1", "n2"], skipped: ["Smoke test"] },
    }),
    "POST /api/tasks/:id/save-as-checklist": (req) => ({
      status: 201,
      body: { ...RELEASE, id: "c9", name: (req.body as { name: string }).name },
    }),
  });
}

describe("checklist helpers", () => {
  it("matches names fuzzily and item titles", () => {
    expect(checklistMatches(RELEASE, "")).toBe(true);
    expect(checklistMatches(RELEASE, "release")).toBe(true);
    expect(checklistMatches(RELEASE, "changelog")).toBe(true);
    expect(checklistMatches(RELEASE, "diff")).toBe(false);
  });

  it("says what was added", () => {
    expect(appliedMessage(2, 1)).toBe("Added 2 subtasks (1 already there)");
    expect(appliedMessage(1, 0)).toBe("Added 1 subtask");
    expect(appliedMessage(0, 3)).toBe(
      "No new subtasks added (3 already there)",
    );
  });
});

describe("checklists in the task panel", () => {
  it("adds a checklist from a searchable picker, by keyboard", async () => {
    const { user, server } = panel();
    await user.click(
      await screen.findByRole("button", { name: "Add checklist…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Add a checklist",
    });
    const input = within(dialog).getByRole("combobox", {
      name: "Search checklists",
    });
    expect(await within(dialog).findAllByRole("option")).toHaveLength(2);
    await user.type(input, "release");
    const options = within(dialog).getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Release checklist");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/checklists/c1/apply")).toHaveLength(1),
    );
    expect(server.called("POST /api/checklists/c1/apply")[0]!.body).toEqual({
      taskId: "t1",
    });
    expect(
      await screen.findByText("Added 2 subtasks (1 already there)"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Add a checklist" })).toBe(
      null,
    );
  });

  it("saves the subtasks as a checklist", async () => {
    const { user, server } = panel();
    await user.click(
      await screen.findByRole("button", { name: "Save subtasks as checklist" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Save subtasks as checklist",
    });
    const name = within(dialog).getByLabelText("Checklist name");
    expect(name).toHaveValue("Ship 1.2");
    await user.clear(name);
    await user.type(name, "Shipping");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        server.called("POST /api/tasks/t1/save-as-checklist")[0]?.body,
      ).toEqual({ name: "Shipping" }),
    );
    expect(
      await screen.findByText('Saved checklist "Shipping"'),
    ).toBeInTheDocument();
  });

  it("offers saving only when there are subtasks", async () => {
    panel([]);
    await screen.findByRole("button", { name: "Add checklist…" });
    expect(
      screen.queryByRole("button", { name: "Save subtasks as checklist" }),
    ).toBe(null);
  });

  it("does not offer saving when every subtask is cancelled", async () => {
    panel([{ ...SUB, status: "cancelled" }]);
    await screen.findByRole("button", { name: "Add checklist…" });
    expect(
      screen.queryByRole("button", { name: "Save subtasks as checklist" }),
    ).toBe(null);
  });

  it("opens the picker for a palette request made while the task loads", async () => {
    requestApplyChecklist("t1");
    panel();
    expect(
      await screen.findByRole("dialog", { name: "Add a checklist" }),
    ).toBeInTheDocument();
  });

  it("offers the palette action only while a task is open", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    await user.keyboard("{Meta>}k{/Meta}");
    const input = await screen.findByRole("combobox", { name: /Search tasks/ });
    await user.type(input, "checklist");
    expect(
      await screen.findByRole("option", { name: /^Checklists/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /Apply checklist to task/ }),
    ).toBe(null);
  });

  it("applies one from the command palette while a task is open", async () => {
    const { user } = panel();
    await screen.findByRole("button", { name: "Add checklist…" });
    await user.keyboard("{Meta>}k{/Meta}");
    const input = await screen.findByRole("combobox", { name: /Search tasks/ });
    await user.type(input, "apply checklist");
    await user.click(
      await screen.findByRole("option", { name: /Apply checklist to task/ }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Add a checklist" }),
    ).toBeInTheDocument();
  });
});

describe("checklists page", () => {
  it("lists checklists under the Templates tabs", async () => {
    renderApp("/templates/checklists", {
      "GET /api/checklists": () => [REVIEW, RELEASE],
    });
    const list = await screen.findByRole("list", { name: "Checklists" });
    expect(
      within(list).getByRole("link", { name: "Code review" }),
    ).toHaveAttribute("href", "/templates/checklists/c2");
    expect(within(list).getByText("Tag build")).toBeInTheDocument();
    const tabs = screen.getByRole("navigation", {
      name: "Templates and checklists",
    });
    expect(
      within(tabs).getByRole("link", { name: "Checklists" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("creates one and opens its editor", async () => {
    const { user, server } = renderApp("/templates/checklists", {
      "GET /api/checklists": () => [],
      "POST /api/checklists": () => ({
        status: 201,
        body: { ...REVIEW, id: "c3", name: "Trip", items: [] },
      }),
      "GET /api/checklists/:id": () => ({
        ...REVIEW,
        id: "c3",
        name: "Trip",
        items: [],
      }),
    });
    expect(await screen.findByText("No checklists")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New checklist" }));
    await user.type(screen.getByLabelText("Name"), "Trip");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(
      await screen.findByRole("textbox", { name: "Checklist name" }),
    ).toHaveValue("Trip");
    expect(server.called("POST /api/checklists")[0]!.body).toEqual({
      name: "Trip",
    });
  });
});

describe("checklist editor", () => {
  function editor() {
    return renderApp("/templates/checklists/c1", {
      "GET /api/checklists/:id": () => RELEASE,
      "PATCH /api/checklists/:id": (req) => ({
        ...RELEASE,
        ...(req.body as object),
        updatedAt: "2026-12-14T10:00:00.000Z",
      }),
      "DELETE /api/checklists/:id": () => ({ status: 204 }),
      "GET /api/checklists": () => [],
    });
  }
  const titles = () =>
    within(screen.getByRole("list", { name: "Items" }))
      .getAllByRole("textbox")
      .map((el) => (el as HTMLInputElement).value);

  it("adds, edits, reorders by keyboard and saves", async () => {
    const { user, server } = editor();
    await screen.findByRole("textbox", { name: "Item 1 title" });
    await user.type(screen.getByLabelText("New item"), "Announce{Enter}");
    expect(titles()).toEqual([
      "Smoke test",
      "Update changelog",
      "Tag build",
      "Announce",
    ]);
    await user.click(screen.getByRole("button", { name: "Move item 1 down" }));
    const tag = screen.getByRole("textbox", { name: "Item 3 title" });
    await user.click(tag);
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(titles()).toEqual([
      "Update changelog",
      "Tag build",
      "Smoke test",
      "Announce",
    ]);
    await user.click(screen.getByRole("button", { name: "Notes of item 4" }));
    await user.type(
      screen.getByLabelText("Notes (copied into the subtask)"),
      "In the channel",
    );
    await user.click(screen.getByRole("button", { name: "Remove item 1" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/checklists/c1")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/checklists/c1")[0]!.body).toEqual({
      name: "Release checklist",
      items: [
        { title: "Tag build" },
        { title: "Smoke test" },
        { title: "Announce", notes: "In the channel" },
      ],
    });
  });

  it("reorders by drag and drop", async () => {
    editor();
    await screen.findByRole("textbox", { name: "Item 1 title" });
    const rows = within(
      screen.getByRole("list", { name: "Items" }),
    ).getAllByRole("listitem");
    fireEvent.dragStart(rows[2]!, {
      dataTransfer: { setData: () => {}, effectAllowed: "" },
    });
    // jsdom has no pointer position on drag events: it lands before the row.
    fireEvent.dragOver(rows[0]!);
    fireEvent.drop(rows[0]!);
    expect(titles()).toEqual(["Tag build", "Smoke test", "Update changelog"]);
  });

  it("deletes after a confirmation", async () => {
    const { user, server } = editor();
    await screen.findByRole("textbox", { name: "Item 1 title" });
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const confirm = await screen.findByRole("dialog");
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(server.called("DELETE /api/checklists/c1")).toHaveLength(1),
    );
    expect(await screen.findByText("No checklists")).toBeInTheDocument();
  });
});
