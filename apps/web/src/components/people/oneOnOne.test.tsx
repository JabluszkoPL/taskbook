import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { TalkingPointList, TalkingPointView } from "@taskbook/contracts";
import { MAYA, bootstrap, detail, person, task } from "../../test/fixtures";
import { renderApp } from "../../test/render";

const AT = "2026-12-10T10:00:00.000Z";

function point(
  over: Partial<TalkingPointView> & { id: string; text: string },
): TalkingPointView {
  return {
    personId: "p-maya",
    taskId: null,
    task: null,
    done: false,
    doneAt: null,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

const BUDGET = task({ id: "t-budget", title: "Budget", dueDate: "2026-12-10" });
const SPEC = task({
  id: "t-spec",
  title: "Review the spec",
  status: "waiting",
  waitingOn: "p-maya",
  dueDate: "2026-12-14",
});
const NOTES = task({
  id: "t-notes",
  title: "Release notes",
  dueDate: "2026-12-16",
  openBlockers: [{ id: "t-build", title: "Final build", status: "doing" }],
});
const LATER = task({ id: "t-later", title: "Plan Q3", dueDate: "2027-02-01" });

const LIST: TalkingPointList = {
  personId: "p-maya",
  open: [
    point({ id: "a", text: "Promotion timeline" }),
    point({
      id: "b",
      text: "Budget",
      taskId: "t-budget",
      task: { id: "t-budget", title: "Budget", status: "todo" },
      sortOrder: 1,
    }),
  ],
  discussed: [
    point({
      id: "c",
      text: "Holiday plans",
      done: true,
      doneAt: "2026-12-11T10:00:00.000Z",
    }),
  ],
};

function personPage(list: TalkingPointList = LIST) {
  return renderApp("/people/p-maya", {
    "GET /api/people/:id": () => ({
      person: { ...MAYA, openPointCount: list.open.length },
      openTasks: [BUDGET, NOTES, LATER],
      waitingOn: [SPEC],
    }),
    "GET /api/people/:id/talking-points": () => list,
    "POST /api/people/:id/talking-points": (req) => ({
      status: 201,
      body: point({ id: "n", text: (req.body as { text: string }).text }),
    }),
    "PATCH /api/talking-points/:id": (_req, p) =>
      point({ id: p.id!, text: "x" }),
    "DELETE /api/talking-points/:id": () => ({ status: 204 }),
    "POST /api/people/:id/talking-points/reorder": () => list,
  });
}

describe("Next 1:1 on the person page", () => {
  it("lists open points, what is worth raising and, collapsed, what was discussed", async () => {
    personPage();
    const points = await screen.findByRole("list", {
      name: "Talking points with Maya",
    });
    expect(
      within(points)
        .getAllByRole("textbox")
        .map((i) => (i as HTMLInputElement).value),
    ).toEqual(["Promotion timeline", "Budget"]);
    expect(
      within(points).getByRole("button", { name: "Open task: Budget" }),
    ).toBeInTheDocument();

    const context = screen.getByLabelText("Worth raising");
    expect(within(context).getByText("Waiting on Maya")).toBeInTheDocument();
    expect(within(context).getByText("Review the spec")).toBeInTheDocument();
    expect(within(context).getByText("Release notes")).toBeInTheDocument();
    expect(
      within(context).getByText("Blocked by Final build"),
    ).toBeInTheDocument();
    expect(within(context).getByText("Budget")).toBeInTheDocument();
    expect(within(context).queryByText("Plan Q3")).not.toBeInTheDocument();

    const discussed = screen.getByText(/Discussed \(1\)/).closest("details")!;
    expect(discussed.open).toBe(false);
    expect(within(discussed).getByText("Holiday plans")).toBeInTheDocument();
  });

  it("adds with Enter, checks off, reopens and deletes", async () => {
    const { user, server } = personPage();
    const input = await screen.findByRole("textbox", {
      name: "New talking point with Maya",
    });
    await user.type(input, "Team offsite{Enter}");
    await waitFor(() =>
      expect(
        server.called("POST /api/people/p-maya/talking-points"),
      ).toHaveLength(1),
    );
    expect(
      server.called("POST /api/people/p-maya/talking-points")[0]!.body,
    ).toEqual({ text: "Team offsite" });
    await waitFor(() => expect(input).toHaveValue(""));
    // Focus stays, so the next point can be typed straight away.
    expect(input).toHaveFocus();
    await user.type(input, "Draft");
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();

    await user.click(
      screen.getByRole("checkbox", { name: "Discussed: Promotion timeline" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/talking-points/a")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/talking-points/a")[0]!.body).toEqual({
      done: true,
    });

    await user.click(screen.getByText(/Discussed \(1\)/));
    await user.click(
      screen.getByRole("checkbox", { name: "Back on the list: Holiday plans" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/talking-points/c")[0]!.body).toEqual({
        done: false,
      }),
    );

    await user.click(
      screen.getByRole("button", { name: "Delete talking point 2" }),
    );
    await waitFor(() =>
      expect(server.called("DELETE /api/talking-points/b")).toHaveLength(1),
    );
  });

  it("edits a point's text in place", async () => {
    const { user, server } = personPage();
    const first = await screen.findByRole("textbox", {
      name: "Talking point 1",
    });
    await user.clear(first);
    await user.type(first, "Promotion and pay{Enter}");
    await waitFor(() =>
      expect(server.called("PATCH /api/talking-points/a")[0]!.body).toEqual({
        text: "Promotion and pay",
      }),
    );
  });

  it("reorders with Alt+Down, the arrows and a drag", async () => {
    const { user, server } = personPage();
    const first = await screen.findByRole("textbox", {
      name: "Talking point 1",
    });
    first.focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() =>
      expect(
        server.called("POST /api/people/p-maya/talking-points/reorder"),
      ).toHaveLength(1),
    );
    expect(
      server.called("POST /api/people/p-maya/talking-points/reorder")[0]!.body,
    ).toEqual({ ids: ["b", "a"] });

    // The host's answer (here: the old order) replaces the optimistic one.
    await waitFor(() =>
      expect(
        server.called("GET /api/people/p-maya/talking-points"),
      ).toHaveLength(2),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Talking point 1" }),
      ).toHaveValue("Promotion timeline"),
    );
    const up = screen.getByRole("button", { name: "Move talking point 2 up" });
    await user.click(up);
    await waitFor(() =>
      expect(
        server.called("POST /api/people/p-maya/talking-points/reorder"),
      ).toHaveLength(2),
    );

    const list = screen.getByRole("list", { name: "Talking points with Maya" });
    const rows = within(list).getAllByRole("listitem");
    fireEvent.dragStart(rows[1]!, { dataTransfer: fakeTransfer() });
    fireEvent.dragOver(rows[0]!, { clientY: 0, dataTransfer: fakeTransfer() });
    fireEvent.drop(list, { dataTransfer: fakeTransfer() });
    await waitFor(() =>
      expect(
        server.called("POST /api/people/p-maya/talking-points/reorder"),
      ).toHaveLength(3),
    );
  });

  it("copies the agenda as Markdown", async () => {
    const { user } = personPage();
    await screen.findByRole("list", { name: "Talking points with Maya" });
    await user.click(screen.getByRole("button", { name: "Copy agenda" }));
    expect(await navigator.clipboard.readText()).toBe(
      [
        "## 1:1 with Maya (2026-12-14)",
        "",
        "### Talking points",
        "- [ ] Promotion timeline",
        "- [ ] Budget",
        "",
        "### Waiting on Maya",
        "- Review the spec (due today)",
        "",
        "### Blocked",
        "- Release notes (due 2026-12-16), blocked by Final build",
        "",
        "### Due soon",
        "- Budget (overdue, due 2026-12-10)",
        "",
      ].join("\n"),
    );
  });

  it("says what deleting the person takes with them", async () => {
    const { user } = personPage();
    await screen.findByRole("list", { name: "Talking points with Maya" });
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "their 1:1 talking points (2 open) are deleted",
    );
  });
});

describe("1:1 points elsewhere", () => {
  it("shows each person's open point count on the People list", async () => {
    renderApp(
      "/people",
      {},
      bootstrap({
        people: [
          person({
            id: "p-jess",
            name: "Jess",
            handle: "jess",
            openPointCount: 3,
          }),
          MAYA,
        ],
      }),
    );
    const table = await screen.findByRole("table");
    expect(
      within(table).getByRole("columnheader", { name: "1:1 points" }),
    ).toBeInTheDocument();
    const jess = within(table).getByRole("row", { name: /Jess/ });
    expect(within(jess).getAllByRole("cell").at(-1)).toHaveTextContent("3");
  });

  it("adds a task to the 1:1 with someone on it, from the task panel", async () => {
    const T = task({ id: "t1", title: "Budget", personIds: ["p-maya"] });
    const { user, server } = renderApp("/?task=t1", {
      "GET /api/tasks/:id": () => detail(T, { people: [MAYA] }),
      "POST /api/people/:id/talking-points": () => ({
        status: 201,
        body: point({ id: "n", text: "Budget", taskId: "t1" }),
      }),
    });
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    await user.click(
      await within(panel).findByRole("button", {
        name: "Add to 1:1 with Maya",
      }),
    );
    await waitFor(() =>
      expect(
        server.called("POST /api/people/p-maya/talking-points"),
      ).toHaveLength(1),
    );
    expect(
      server.called("POST /api/people/p-maya/talking-points")[0]!.body,
    ).toEqual({ taskId: "t1" });
    expect(
      await screen.findByText("Added to the 1:1 with Maya"),
    ).toBeInTheDocument();
  });
});

function fakeTransfer() {
  return {
    effectAllowed: "",
    dropEffect: "",
    setData: () => {},
    getData: () => "",
  };
}
