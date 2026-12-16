import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { invalidate } from "../lib/live";
import { renderApp } from "../test/render";
import {
  ALPHA,
  bootstrap,
  INBOX,
  MAYA,
  person,
  project,
  task,
} from "../test/fixtures";

describe("project header", () => {
  it("Escape cancels a rename instead of saving it", async () => {
    const { user, server } = renderApp("/projects/alpha", {
      "GET /api/tasks": () => [],
    });
    const name = await screen.findByRole("textbox", { name: "Project name" });
    await user.clear(name);
    await user.type(name, "Oops{Escape}");
    expect(name).toHaveValue("Alpha Launch");
    expect(server.called("PATCH /api/projects/alpha")).toHaveLength(0);
  });

  it("shows a long description whole (grows instead of clipping)", async () => {
    const long = "Line one of a long description.\n".repeat(8);
    renderApp(
      "/projects/alpha",
      { "GET /api/tasks": () => [] },
      bootstrap({
        projects: [INBOX, { ...ALPHA, description: long }],
      }),
    );
    const desc = await screen.findByRole("textbox", {
      name: "Project description",
    });
    expect(desc).toHaveValue(long);
    expect(desc.style.height).not.toBe("");
  });
});

describe("person page", () => {
  it("does not reset the field being typed when data refetches", async () => {
    const { user, server } = renderApp("/people/p-maya", {
      "GET /api/people/:id": () => ({
        person: { ...MAYA, note: "" },
        openTasks: [],
        waitingOn: [],
      }),
    });
    const note = await screen.findByLabelText("Note");
    await user.type(note, "Producer on Alpha");
    act(() => invalidate(["people", "tasks"]));
    await waitFor(() =>
      expect(server.called("GET /api/people/p-maya").length).toBeGreaterThan(1),
    );
    expect(note).toHaveValue("Producer on Alpha");
  });

  it("puts the old value back when the server refuses it", async () => {
    const { user } = renderApp("/people/p-maya", {
      "GET /api/people/:id": () => ({
        person: MAYA,
        openTasks: [],
        waitingOn: [],
      }),
      "PATCH /api/people/:id": () => ({
        status: 409,
        body: {
          error: { code: "conflict", message: "Handle @jess is taken." },
        },
      }),
    });
    const handle = await screen.findByLabelText("Handle");
    await user.clear(handle);
    await user.type(handle, "jess{Enter}");
    expect(
      await screen.findByText("Handle @jess is taken."),
    ).toBeInTheDocument();
    await waitFor(() => expect(handle).toHaveValue("maya"));
  });
});

describe("all tasks", () => {
  it("searches after a pause, with one request for the whole word", async () => {
    const { user, server } = renderApp("/tasks", {
      "GET /api/tasks": () => [task({ id: "t1", title: "Deck" })],
    });
    const box = await screen.findByRole("searchbox", {
      name: "Search title and notes",
    });
    await screen.findByText("Deck");
    const before = server.called("GET /api/tasks").length;
    await user.type(box, "deck");
    await waitFor(() =>
      expect(
        server
          .called("GET /api/tasks")
          .some((c) => c.query.get("text") === "deck"),
      ).toBe(true),
    );
    const searches = server.called("GET /api/tasks").slice(before);
    expect(searches.map((c) => c.query.get("text"))).toEqual(["deck"]);
    // The list stayed on screen while it reloaded.
    expect(screen.getByText("Deck")).toBeInTheDocument();
  });

  it("says when the list is cut at 500", async () => {
    const many = Array.from({ length: 500 }, (_, i) =>
      task({ id: `t${i}`, title: `Task ${i}` }),
    );
    renderApp("/tasks", { "GET /api/tasks": () => many });
    expect(
      await screen.findByText(/Showing the first 500 tasks/),
    ).toBeInTheDocument();
  });

  it("drops selected rows that a new filter hides", async () => {
    const all = [
      task({ id: "a", title: "Alpha one", projectId: "alpha" }),
      task({ id: "b", title: "Inbox one" }),
    ];
    const { user } = renderApp("/tasks", {
      "GET /api/tasks": (req) =>
        req.query.get("project") === "alpha" ? [all[0]] : all,
    });
    await screen.findByText("Inbox one");
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("Alpha one"));
    await user.click(screen.getByText("Inbox one"));
    await user.keyboard("{/Meta}");
    expect(await screen.findByText("2 selected")).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Project" }),
      "alpha",
    );
    expect(await screen.findByText("1 selected")).toBeInTheDocument();
  });
});

describe("quick add contexts", () => {
  it("in a stage list, previews the implied stage", async () => {
    const { user } = renderApp("/projects/alpha", {
      "GET /api/tasks": () => [],
    });
    const input = await screen.findByRole("textbox", {
      name: "Add a task to Beta",
    });
    await user.type(input, "Book the room");
    const preview = input
      .closest(".quick-add")!
      .querySelector(".quick-preview")!;
    expect(preview).toHaveTextContent("Beta");
  });

  it("in a subtask list, keeps #words in the title and saves what it shows", async () => {
    const parent = task({ id: "p1", title: "Parent", projectId: "alpha" });
    const { user, server } = renderApp("/?task=p1", {
      "GET /api/tasks/:id": () => ({
        task: parent,
        project: ALPHA,
        stage: null,
        parent: null,
        subtasks: [],
        people: [],
        comments: [],
        history: [],
        blockedBy: [],
        blocking: [],
      }),
      "POST /api/tasks": () => ({
        status: 201,
        body: task({ id: "s1", title: "Post in #alpha" }),
      }),
    });
    const input = await screen.findByRole("textbox", { name: "Add a subtask" });
    await user.type(input, "Post in #alpha tomorrow");
    const preview = input
      .closest(".quick-add")!
      .querySelector(".quick-preview")!;
    expect(preview.querySelector(".token-project")).toBeNull();
    expect(preview).toHaveTextContent("Post in #alpha");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks")[0]!.body).toMatchObject({
      title: "Post in #alpha",
      parentId: "p1",
      dueDate: "2026-12-15",
    });
    expect(server.called("POST /api/tasks/quick-add")).toHaveLength(0);
  });

  it("keeps focus in the field after adding, so N types instead of opening the dialog", async () => {
    const { user } = renderApp("/", {
      "POST /api/tasks/quick-add": () => ({
        status: 201,
        body: { parsed: {}, task: task({ id: "n1", title: "One" }) },
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "One{Enter}");
    await screen.findByText('Added "One"');
    expect(input).toHaveFocus();
    await user.keyboard("n");
    expect(input).toHaveValue("n");
    expect(
      screen.queryByRole("dialog", { name: "New task" }),
    ).not.toBeInTheDocument();
  });
});

describe("history feed", () => {
  const ev = (seq: number) => ({
    id: `h${seq}`,
    seq,
    at: "2026-12-14T09:00:00.000Z",
    actor: "user" as const,
    kind: "task_renamed" as const,
    entity: "task" as const,
    entityId: null,
    projectId: null,
    taskId: null,
    summary: `Event ${seq}`,
    before: null,
    after: null,
  });

  it("keeps older pages when something new happens", async () => {
    let newest = 10;
    const { user } = renderApp("/history", {
      "GET /api/history": (req) => {
        const before = req.query.get("before");
        if (before) return { events: [ev(4), ev(3)], nextBefore: null };
        const events = [];
        for (let s = newest; s > newest - 5; s--) events.push(ev(s));
        return { events, nextBefore: newest - 5 + 1 };
      },
    });
    await screen.findByText("Event 10");
    await user.click(screen.getByRole("button", { name: "Load older" }));
    expect(await screen.findByText("Event 3")).toBeInTheDocument();
    newest = 11;
    act(() => invalidate(["history"]));
    expect(await screen.findByText("Event 11")).toBeInTheDocument();
    expect(screen.getByText("Event 3")).toBeInTheDocument();
    expect(screen.getAllByText("Event 10")).toHaveLength(1);
  });
});

describe("board", () => {
  it("drops into the empty space of a column at its end", async () => {
    const tasks = [
      task({ id: "a", title: "Kickoff", projectId: "alpha", stageId: "s-pre" }),
      task({ id: "b", title: "Brief", projectId: "alpha", stageId: "s-pre" }),
      task({
        id: "c",
        title: "Playtest",
        projectId: "alpha",
        stageId: "s-beta",
      }),
    ];
    const { server } = renderApp("/projects/alpha/board", {
      "GET /api/tasks": () => tasks,
      "POST /api/tasks/:id/move": () => tasks[2],
    });
    const playtest = await screen.findByRole("listitem", { name: "Playtest" });
    const pre = screen.getByRole("listitem", {
      name: /Pre-production, 2 tasks/,
    });
    const brief = within(pre).getByRole("listitem", { name: "Brief" });
    const dataTransfer = {
      setData: () => {},
      getData: () => "",
      types: [] as string[],
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(playtest, { dataTransfer });
    fireEvent.dragOver(brief, { dataTransfer }); // over a card first...
    fireEvent.dragOver(pre.querySelector(".board-col-head")!, { dataTransfer }); // ...then empty space
    fireEvent.drop(pre, { dataTransfer });
    await waitFor(() =>
      expect(server.called("POST /api/tasks/c/move")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/c/move")[0]!.body).toEqual({
      stageId: "s-pre",
      index: 2,
    });
  });
});

describe("project settings stages", () => {
  it("drops a stage after the hovered one and at the end", async () => {
    const three = {
      ...ALPHA,
      stages: [
        { id: "s1", projectId: "alpha", name: "One", note: "", sortOrder: 0 },
        { id: "s2", projectId: "alpha", name: "Two", note: "", sortOrder: 1 },
        { id: "s3", projectId: "alpha", name: "Three", note: "", sortOrder: 2 },
      ],
    };
    const { server } = renderApp(
      "/projects/alpha/settings",
      {
        "POST /api/projects/:id/stages/reorder": (req) =>
          (req.body as { ids: string[] }).ids,
      },
      bootstrap({ projects: [INBOX, three] }),
    );
    const list = await screen.findByRole("list", { name: "Stages" });
    const rows = within(list).getAllByRole("listitem");
    const dt = {
      setData: () => {},
      getData: () => "",
      types: [] as string[],
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(rows[0]!, { dataTransfer: dt });
    fireEvent.dragOver(rows[1]!, { dataTransfer: dt }); // lower half in jsdom -> after "Two"
    fireEvent.drop(rows[1]!, { dataTransfer: dt });
    await waitFor(() =>
      expect(
        server.called("POST /api/projects/alpha/stages/reorder"),
      ).toHaveLength(1),
    );
    expect(
      server.called("POST /api/projects/alpha/stages/reorder")[0]!.body,
    ).toEqual({ ids: ["s2", "s1", "s3"] });

    fireEvent.dragStart(rows[0]!, { dataTransfer: dt });
    fireEvent.dragOver(list, { dataTransfer: dt });
    fireEvent.drop(list, { dataTransfer: dt });
    await waitFor(() =>
      expect(
        server.called("POST /api/projects/alpha/stages/reorder"),
      ).toHaveLength(2),
    );
    expect(
      server.called("POST /api/projects/alpha/stages/reorder")[1]!.body,
    ).toEqual({ ids: ["s2", "s3", "s1"] });
  });
});

describe("command palette", () => {
  it("runs Enter on the results for what was typed, not the previous search", async () => {
    let release: (() => void) | undefined;
    const { user } = renderApp("/", {
      "GET /api/search": (req) => {
        const q = req.query.get("q");
        const hit = task({
          id: q === "de" ? "old" : "new",
          title: q === "de" ? "Old hit" : "Deck review",
        });
        if (q === "deck")
          return new Promise(
            (res) =>
              (release = () => res({ tasks: [hit], projects: [], people: [] })),
          );
        return { tasks: [hit], projects: [], people: [] };
      },
      "GET /api/tasks/:id": (_r, p) => ({
        task: task({
          id: p.id,
          title: p.id === "new" ? "Deck review" : "Old hit",
        }),
        project: INBOX,
        stage: null,
        parent: null,
        subtasks: [],
        people: [],
        comments: [],
        history: [],
        blockedBy: [],
        blocking: [],
      }),
    });
    await screen.findByRole("heading", { name: "Today" });
    await user.keyboard("{Meta>}k{/Meta}");
    const input = await screen.findByRole("combobox", { name: /Search tasks/ });
    await user.type(input, "de");
    expect(
      await screen.findByRole("option", { name: /Old hit/ }),
    ).toBeInTheDocument();
    await user.type(input, "ck{Enter}");
    // The old result is gone at once, and Enter waits for the fresh one.
    expect(
      screen.queryByRole("option", { name: /Old hit/ }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(release).toBeDefined());
    act(() => release!());
    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue(
      "Deck review",
    );
  });
});

it("keeps fixture people valid", () => {
  expect(person({ id: "x", name: "X", handle: "x" }).handle).toBe("x");
  expect(project({ id: "q", name: "Q" }).status).toBe("active");
});
