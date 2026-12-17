import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { TaskView } from "@taskbook/contracts";
import { starAllNext } from "../../lib/taskActions";
import { renderApp } from "../../test/render";
import { detail, task, TODAY } from "../../test/fixtures";

const ONE = task({ id: "t1", title: "Fix crash", dueDate: TODAY });
const TWO = task({
  id: "t2",
  title: "Ship build",
  dueDate: TODAY,
  starred: true,
});

function agenda(dueToday: TaskView[]) {
  return () => ({
    today: TODAY,
    overdue: [],
    dueToday,
    upcoming: [],
    waiting: [],
    days: 7,
  });
}

function setupToday(path = "/") {
  return renderApp(path, {
    "GET /api/agenda": agenda([TWO, ONE]),
    "GET /api/tasks/:id": (_req, p) => detail(p.id === "t2" ? TWO : ONE),
    "PATCH /api/tasks/:id": (req, p) => ({
      ...(p.id === "t2" ? TWO : ONE),
      ...(req.body as object),
    }),
    "POST /api/tasks/bulk": (req) => ({
      ids: (req.body as { ids: string[] }).ids,
    }),
    "POST /api/undo": () => ({ status: 204 }),
  });
}

const row = (title: string) =>
  screen
    .getAllByRole("listitem")
    .find(
      (el) =>
        el.dataset.taskRow !== undefined && el.textContent?.includes(title),
    )!;

describe("priority star", () => {
  it("toggles from the row's star button, which shows the state", async () => {
    const { user, server } = setupToday();
    await screen.findByText("Fix crash");
    expect(
      screen.getByRole("button", { name: 'Star "Ship build"' }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(row("Ship build")).toHaveClass("starred");
    await user.click(screen.getByRole("button", { name: 'Star "Fix crash"' }));
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t1")[0]!.body).toEqual({
      starred: true,
    });
  });

  it("says so with Undo, which takes the star back", async () => {
    const { user, server } = setupToday();
    await screen.findByText("Fix crash");
    await user.click(screen.getByRole("button", { name: 'Star "Fix crash"' }));
    const toast = (await screen.findByText("Starred: Fix crash")).closest(
      ".toast",
    ) as HTMLElement;
    await user.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(server.called("POST /api/undo").map((c) => c.body)).toEqual([
        { tokens: ["undo-1"] },
      ]),
    );
  });

  it("Cmd+Z takes back a bulk star from *", async () => {
    const { user, server } = setupToday();
    await screen.findByText("Fix crash");
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("Fix crash"));
    await user.click(screen.getByText("Ship build"));
    await user.keyboard("{/Meta}");
    await screen.findByRole("region", { name: "Bulk actions" });
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "*" });
    await screen.findByText("Starred 2 tasks");
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() =>
      expect(server.called("POST /api/undo")).toHaveLength(1),
    );
  });

  it("toggles from the row menu", async () => {
    const { user, server } = setupToday();
    await screen.findByText("Fix crash");
    await user.click(
      screen.getByRole("button", { name: 'More actions for "Ship build"' }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Remove star" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t2")[0]?.body).toEqual({
        starred: false,
      }),
    );
  });

  it("* toggles the focused row", async () => {
    const { server } = setupToday();
    await screen.findByText("Fix crash");
    const r = row("Fix crash");
    r.focus();
    fireEvent.keyDown(r, { key: "*" });
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        starred: true,
      }),
    );
    const starred = row("Ship build");
    starred.focus();
    fireEvent.keyDown(starred, { key: "*" });
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t2")[0]?.body).toEqual({
        starred: false,
      }),
    );
  });

  it("* stars the selected rows, or unstars them when all are starred", async () => {
    const { user, server } = setupToday();
    await screen.findByText("Fix crash");
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("Fix crash"));
    await user.click(screen.getByText("Ship build"));
    await user.keyboard("{/Meta}");
    await screen.findByRole("region", { name: "Bulk actions" });
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "*" });
    await waitFor(() =>
      expect(server.called("POST /api/tasks/bulk")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/bulk")[0]!.body).toEqual({
      ids: ["t1", "t2"],
      action: "star",
      starred: true,
    });
    expect(await screen.findByText("Starred 2 tasks")).toBeInTheDocument();
  });

  it("* unstars the selected rows when every one is starred", async () => {
    const both = [TWO, { ...ONE, starred: true }];
    const { user, server } = renderApp("/", {
      "GET /api/agenda": agenda(both),
      // Nothing changed: the toast says so.
      "POST /api/tasks/bulk": () => ({ ids: [] }),
    });
    await screen.findByText("Fix crash");
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("Fix crash"));
    await user.click(screen.getByText("Ship build"));
    await user.keyboard("{/Meta}");
    await screen.findByRole("region", { name: "Bulk actions" });
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "*" });
    await waitFor(() =>
      expect(server.called("POST /api/tasks/bulk")[0]?.body).toEqual({
        ids: ["t1", "t2"],
        action: "star",
        starred: false,
      }),
    );
    expect(await screen.findByText("None were starred")).toBeInTheDocument();
  });

  it("* typed in quick add is text, not the shortcut", async () => {
    const { user, server } = setupToday();
    await screen.findByText("Fix crash");
    const input = screen.getByRole("textbox", { name: "Quick add a task" });
    await user.click(input);
    await user.keyboard("a*b");
    expect(input).toHaveValue("a*b");
    expect(server.called("PATCH /api/tasks/t1")).toEqual([]);
    expect(server.called("POST /api/tasks/bulk")).toEqual([]);
  });

  it("stars and unstars from the bulk bar", async () => {
    const { user, server } = setupToday();
    await screen.findByText("Fix crash");
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("Fix crash"));
    await user.click(screen.getByText("Ship build"));
    await user.keyboard("{/Meta}");
    const bar = await screen.findByRole("region", { name: "Bulk actions" });
    await user.click(within(bar).getByRole("button", { name: "Unstar" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/bulk")[0]?.body).toEqual({
        ids: ["t1", "t2"],
        action: "star",
        starred: false,
      }),
    );
    // Done: the selection clears.
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Bulk actions" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("toggles in the task panel header, by click and by *", async () => {
    const { user, server } = setupToday("/?task=t1");
    await screen.findByRole("textbox", { name: "Title" });
    const head = document.querySelector<HTMLElement>(".task-panel-head")!;
    const star = within(head).getByRole("button", {
      name: 'Star "Fix crash"',
      pressed: false,
    });
    await user.click(star);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1),
    );
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "*" });
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(2),
    );
  });

  it("shows the star in the quick-add preview", async () => {
    const { user } = setupToday();
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Call vendor ! tomorrow");
    const preview = await screen.findByText("Call vendor");
    const tokens = preview.parentElement!;
    expect(within(tokens).getByText("Starred")).toHaveClass("token-star");
    await user.clear(input);
    await user.type(input, "Wow! nice");
    expect(screen.queryByText("Starred")).not.toBeInTheDocument();
  });
});

describe("priority star in a quick-add list", () => {
  it("shows the star on the batch rows whose line has a standalone !", async () => {
    const { user } = setupToday();
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.click(input);
    await user.paste("- Call vendor ! tomorrow\n- Wow! nice");
    const batch = document.querySelector(".quick-batch") as HTMLElement;
    const rows = within(batch).getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Starred")).toHaveClass("token-star");
    expect(within(rows[1]!).queryByText("Starred")).not.toBeInTheDocument();
  });
});

describe("priority star in lists", () => {
  it("All tasks filters by the star and sorts starred first", async () => {
    const { user, server } = renderApp("/tasks", {
      "GET /api/tasks": () => [ONE, TWO],
    });
    await screen.findByText("Fix crash");
    await user.click(screen.getByRole("button", { name: "Starred" }));
    await waitFor(() =>
      expect(
        server
          .called("GET /api/tasks")
          .some((c) => c.query.get("starred") === "true"),
      ).toBe(true),
    );
    expect(screen.getByRole("button", { name: "Starred" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort" }),
      "starred",
    );
    await waitFor(() =>
      expect(
        server
          .called("GET /api/tasks")
          .some((c) => c.query.get("sort") === "starred"),
      ).toBe(true),
    );
  });

  it("the project List puts starred tasks first in each stage", async () => {
    const a = task({
      id: "a",
      title: "First by hand",
      projectId: "alpha",
      stageId: "s-pre",
      sortOrder: 0,
    });
    const b = task({
      id: "b",
      title: "Second by hand",
      projectId: "alpha",
      stageId: "s-pre",
      sortOrder: 1,
      starred: true,
    });
    const { user } = renderApp("/projects/alpha", {
      "GET /api/tasks": () => [a, b],
    });
    const list = await screen.findByRole("list", {
      name: "Pre-production tasks",
    });
    const titles = within(list)
      .getAllByRole("listitem")
      .map((li) => li.querySelector(".task-title")?.textContent);
    expect(titles).toEqual(["Second by hand", "First by hand"]);
    // The starred row leads: it cannot move down below the unstarred one.
    await user.click(
      within(list).getByRole("button", {
        name: 'More actions for "Second by hand"',
      }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Move down" }),
    ).toBeDisabled();
  });

  it("board cards carry the star toggle", async () => {
    const b = task({
      id: "b",
      title: "Starred card",
      projectId: "alpha",
      stageId: "s-pre",
      starred: true,
    });
    const { user, server } = renderApp("/projects/alpha/board", {
      "GET /api/tasks": () => [b],
      "PATCH /api/tasks/:id": (req) => ({ ...b, ...(req.body as object) }),
    });
    await user.click(
      await screen.findByRole("button", {
        name: 'Star "Starred card"',
        pressed: true,
      }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/b")[0]?.body).toEqual({
        starred: false,
      }),
    );
  });
});

describe("starAllNext", () => {
  it("stars unless every task already has a star", () => {
    expect(starAllNext([false, false])).toBe(true);
    expect(starAllNext([true, false])).toBe(true);
    expect(starAllNext([true, true])).toBe(false);
    expect(starAllNext([true])).toBe(false);
  });
});

describe("priority star while dragging in the project List", () => {
  const plain = task({
    id: "p",
    title: "Plain row",
    projectId: "alpha",
    stageId: "s-pre",
    sortOrder: 0,
  });
  const hot = task({
    id: "h",
    title: "Hot row",
    projectId: "alpha",
    stageId: "s-pre",
    sortOrder: 1,
    starred: true,
  });
  const hot2 = task({
    id: "h2",
    title: "Hot two",
    projectId: "alpha",
    stageId: "s-pre",
    sortOrder: 2,
    starred: true,
  });
  const dataTransfer = {
    setData: () => {},
    getData: () => "",
    types: [] as string[],
    effectAllowed: "",
    dropEffect: "",
  };
  const li = (title: string) =>
    screen.getByRole("listitem", { name: new RegExp(title) });

  it("shows an unstarred row landing first after the starred ones", async () => {
    const { server } = renderApp("/projects/alpha", {
      "GET /api/tasks": () => [plain, hot, hot2],
      "POST /api/tasks/:id/move": () => plain,
    });
    await screen.findByText("Plain row");
    fireEvent.dragStart(li("Plain row"), { dataTransfer });
    fireEvent.dragOver(li("Hot row"), { dataTransfer });
    expect(li("Hot row")).not.toHaveClass("drop-before");
    expect(li("Hot row")).not.toHaveClass("drop-after");
    // The only plain row is the one dragged: the line goes after the last
    // starred row.
    expect(li("Hot two")).toHaveClass("drop-after");
    fireEvent.drop(li("Hot row"), { dataTransfer });
    await waitFor(() =>
      expect(server.called("POST /api/tasks/p/move")).toHaveLength(1),
    );
  });

  it("shows a starred row landing after the last starred one", async () => {
    const other = task({
      id: "o",
      title: "Other plain",
      projectId: "alpha",
      stageId: "s-pre",
      sortOrder: 3,
    });
    renderApp("/projects/alpha", {
      "GET /api/tasks": () => [plain, hot, hot2, other],
    });
    await screen.findByText("Plain row");
    fireEvent.dragStart(li("Hot row"), { dataTransfer });
    fireEvent.dragOver(li("Other plain"), { dataTransfer });
    expect(li("Other plain")).not.toHaveClass("drop-after");
    expect(li("Hot two")).toHaveClass("drop-after");
  });
});

describe("priority star in templates", () => {
  it("stars a blueprint and saves it", async () => {
    const tpl = {
      id: "tpl",
      name: "Launch",
      description: "",
      kind: "project",
      stages: [{ name: "Beta", tasks: [{ title: "Ping", offsetDays: 0 }] }],
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    };
    const { user, server } = renderApp("/templates/tpl", {
      "GET /api/templates/:id": () => tpl,
      "PATCH /api/templates/:id": (req) => ({
        ...tpl,
        ...(req.body as object),
      }),
    });
    await user.click(
      await screen.findByRole("button", { name: "Star task 1" }),
    );
    expect(screen.getByRole("button", { name: "Star task 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/templates/tpl")).toHaveLength(1),
    );
    const body = server.called("PATCH /api/templates/tpl")[0]!.body as {
      stages: { tasks: { starred?: boolean }[] }[];
    };
    expect(body.stages[0]!.tasks[0]!.starred).toBe(true);
  });
});
