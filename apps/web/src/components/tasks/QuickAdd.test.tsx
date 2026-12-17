import { screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/render";
import { detail, task } from "../../test/fixtures";

describe("quick add", () => {
  it("previews what the line means, then creates the task", async () => {
    const { user, server } = renderApp("/", {
      "POST /api/tasks/quick-add": (req) => ({
        status: 201,
        body: {
          parsed: {},
          task: task({
            id: "t-new",
            title: "Send deck to @jess",
            projectId: "alpha",
            dueDate: "2026-12-15",
          }),
        },
        req,
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Send deck to @jess #alpha /beta tomorrow 15:00");

    const preview = document.querySelector(".quick-preview")!;
    expect(preview).toHaveTextContent("Send deck to @jess");
    expect(preview).toHaveTextContent("Alpha Launch");
    expect(preview).toHaveTextContent("Beta");
    expect(preview).toHaveTextContent("Tomorrow (2026-12-15)");
    expect(preview).toHaveTextContent("15:00");
    expect(preview).toHaveTextContent("Jess");

    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/quick-add")[0]!.body).toMatchObject({
      line: "Send deck to @jess #alpha /beta tomorrow 15:00",
    });
    expect(
      await screen.findByText('Added "Send deck to @jess"'),
    ).toBeInTheDocument();
    expect(input).toHaveValue("");
  });

  it("dates a line with no date today, and reads Polish dates", async () => {
    const { user } = renderApp("/");
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Call the bank");
    const implied = document.querySelector(".token-date")!;
    expect(implied).toHaveTextContent("Today (2026-12-14)");
    expect(implied).toHaveClass("token-implied");

    await user.clear(input);
    await user.type(input, "Zadzwonić do banku w piątek");
    const preview = document.querySelector(".quick-preview")!;
    expect(preview).toHaveTextContent("Zadzwonić do banku");
    expect(preview).toHaveTextContent("(2026-12-18)");
    expect(document.querySelector(".token-date")).not.toHaveClass(
      "token-implied",
    );
  });

  it("previews a typed repeat rule in words", async () => {
    const { user, server } = renderApp("/", {
      "POST /api/tasks/quick-add": () => ({
        status: 201,
        body: { parsed: {}, task: task({ id: "t3", title: "Gym" }) },
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Gym every tue and fri");
    const preview = document.querySelector(".quick-preview")!;
    expect(preview).toHaveTextContent("Gym");
    expect(preview).not.toHaveTextContent("every");
    expect(document.querySelector(".token-repeat")).toHaveTextContent(
      "Weekly on Tue, Fri",
    );
    // No date typed: the first Tuesday from today, implied.
    const date = document.querySelector(".token-date")!;
    expect(date).toHaveTextContent("(2026-12-15)");
    expect(date).toHaveClass("token-implied");

    await user.clear(input);
    await user.type(input, "Raport co kwartał");
    expect(document.querySelector(".token-repeat")).toHaveTextContent(
      "Every 3 months on day 14",
    );
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add")[0]?.body).toMatchObject(
        { line: "Raport co kwartał" },
      ),
    );
  });

  it("marks unknown people as new and keeps the list's project", async () => {
    const { user, server } = renderApp("/projects/alpha", {
      "POST /api/tasks/quick-add": () => ({
        status: 201,
        body: { parsed: {}, task: task({ id: "t2", title: "x" }) },
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Ask @zoe about it");
    expect(document.querySelector(".quick-preview")).toHaveTextContent(
      "Zoe (new)",
    );
    // The project the list belongs to is implied.
    expect(document.querySelector(".token-implied")).toHaveTextContent(
      "Alpha Launch",
    );
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add")[0]?.body).toMatchObject(
        { projectId: "alpha" },
      ),
    );
  });

  it("turns a pasted list into one task per line", async () => {
    const { user, server } = renderApp("/", {
      "POST /api/tasks/quick-add/batch": () => ({
        status: 201,
        body: {
          items: [],
          tasks: [
            task({ id: "b1", title: "Send deck to @jess" }),
            task({ id: "b2", title: "Pack" }),
          ],
        },
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.click(input);
    await user.paste(
      "- Send deck to @jess tomorrow\n- [x] Pay rent\n\n3. Pack #alpha /beta",
    );

    expect(document.querySelector(".quick-preview")).toBeNull();
    const batch = document.querySelector(".quick-batch") as HTMLElement;
    expect(batch).toHaveTextContent("3 tasks");
    const rows = within(batch).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Send deck to @jess");
    expect(rows[0]).toHaveTextContent("Tomorrow (2026-12-15)");
    expect(rows[0]).toHaveTextContent("Jess");
    expect(rows[1]).toHaveTextContent("Pay rent");
    expect(rows[1]).toHaveTextContent("Done");
    expect(rows[2]).toHaveTextContent("Pack");
    expect(rows[2]).toHaveTextContent("Alpha Launch");
    expect(rows[2]).toHaveTextContent("Beta");
    // Outside a project, lines without #project go to the Inbox.
    expect(
      within(batch).getByRole("combobox", {
        name: "Project for lines without #project",
      }),
    ).toHaveValue("");

    await user.click(
      within(batch).getByRole("button", { name: "Remove line 2 (Pay rent)" }),
    );
    expect(batch).toHaveTextContent("2 tasks");
    expect(input).toHaveFocus();

    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add/batch")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/quick-add/batch")[0]!.body).toEqual({
      lines: ["- Send deck to @jess tomorrow", "3. Pack #alpha /beta"],
      stageId: null,
      parentId: null,
    });
    expect(server.called("POST /api/tasks/quick-add")).toHaveLength(0);
    expect(await screen.findByText("Added 2 tasks")).toBeInTheDocument();
    expect(input).toHaveValue("");
  });

  it("starts a list with Shift+Enter, for the page's project by default", async () => {
    const { user, server } = renderApp("/projects/alpha", {
      "POST /api/tasks/quick-add/batch": () => ({
        status: 201,
        body: {
          items: [],
          tasks: [
            task({ id: "b1", title: "Book flights" }),
            task({ id: "b2", title: "Pack bags" }),
          ],
        },
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "Book flights{Shift>}{Enter}{/Shift}Pack bags");
    const batch = document.querySelector(".quick-batch") as HTMLElement;
    expect(batch).toHaveTextContent("2 tasks");
    const picker = within(batch).getByRole("combobox", {
      name: "Project for lines without #project",
    });
    expect(picker).toHaveValue("alpha");
    expect(
      within(batch)
        .getAllByRole("listitem")[1]!
        .querySelector(".token-project.token-implied"),
    ).toHaveTextContent("Alpha Launch");

    await user.selectOptions(picker, "");
    expect(batch.querySelector(".token-project")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add 2 tasks" }));
    await waitFor(() =>
      expect(
        server.called("POST /api/tasks/quick-add/batch")[0]?.body,
      ).toMatchObject({ lines: ["Book flights", "Pack bags"] }),
    );
    expect(
      server.called("POST /api/tasks/quick-add/batch")[0]!.body,
    ).not.toHaveProperty("projectId");
  });

  it("keeps a single line as before, and refuses more than 100 lines", async () => {
    const { user, server } = renderApp("/");
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.type(input, "- Call the bank");
    expect(document.querySelector(".quick-batch")).toBeNull();
    expect(document.querySelector(".quick-preview-title")).toHaveTextContent(
      "- Call the bank",
    );

    await user.clear(input);
    await user.paste(
      Array.from({ length: 101 }, (_, i) => `Task ${i + 1}`).join("\n"),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "At most 100 tasks at once: this list has 101. Remove 1 line to add it.",
    );
    expect(
      screen.getByRole("button", { name: "Add 101 tasks" }),
    ).toBeDisabled();
    await user.keyboard("{Enter}");
    expect(server.called("POST /api/tasks/quick-add/batch")).toHaveLength(0);
  });

  it("adds a pasted list as subtasks, without a project picker", async () => {
    const parent = task({ id: "t1", title: "Trip", projectId: "alpha" });
    const { user, server } = renderApp("/?task=t1", {
      "GET /api/tasks/:id": () => detail(parent),
      "POST /api/tasks/quick-add/batch": () => ({
        status: 201,
        body: {
          items: [],
          tasks: [
            task({ id: "s1", title: "Book #alpha", parentId: "t1" }),
            task({ id: "s2", title: "Pack /beta", parentId: "t1" }),
          ],
        },
      }),
    });
    const input = await screen.findByRole("textbox", { name: "Add a subtask" });
    await user.click(input);
    await user.paste("Book #alpha\nPack /beta");
    const batch = input
      .closest(".quick-add")!
      .querySelector(".quick-batch") as HTMLElement;
    expect(batch).toHaveTextContent("2 tasks");
    expect(within(batch).queryByRole("combobox")).toBeNull();
    const rows = within(batch).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Book #alpha");
    expect(rows[1]).toHaveTextContent("Pack /beta");
    expect(batch.querySelector(".token-project, .token-stage")).toBeNull();

    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add/batch")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/quick-add/batch")[0]!.body).toEqual({
      lines: ["Book #alpha", "Pack /beta"],
      stageId: null,
      parentId: "t1",
    });
  });

  it("keeps a stage list's stage only for that list's project", async () => {
    const { user, server } = renderApp("/projects/alpha", {
      "POST /api/tasks/quick-add/batch": () => ({
        status: 201,
        body: {
          items: [],
          tasks: [
            task({ id: "b1", title: "One" }),
            task({ id: "b2", title: "Two" }),
          ],
        },
      }),
    });
    const input = await screen.findByRole("textbox", {
      name: "Add a task to Pre-production",
    });
    await user.click(input);
    await user.paste("One\nTwo /beta");
    const batch = input
      .closest(".quick-add")!
      .querySelector(".quick-batch") as HTMLElement;
    const rows = within(batch).getAllByRole("listitem");
    expect(rows[0]!.querySelector(".token-stage")).toHaveTextContent(
      "Pre-production",
    );
    expect(rows[1]!.querySelector(".token-stage")).toHaveTextContent("Beta");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add/batch")).toHaveLength(1),
    );
    expect(
      server.called("POST /api/tasks/quick-add/batch")[0]!.body,
    ).toMatchObject({ projectId: "alpha", stageId: "s-pre" });

    await user.click(input);
    await user.paste("Three\nFour");
    // The list was cleared after adding: a new preview.
    const again = input
      .closest(".quick-add")!
      .querySelector(".quick-batch") as HTMLElement;
    expect(again.querySelector(".token-stage")).toHaveTextContent(
      "Pre-production",
    );
    await user.selectOptions(
      within(again).getByRole("combobox", {
        name: "Project for lines without #project",
      }),
      "",
    );
    expect(again.querySelector(".token-stage")).toBeNull();
    await user.click(input);
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add/batch")).toHaveLength(2),
    );
    const second = server.called("POST /api/tasks/quick-add/batch")[1]!.body;
    expect(second).toMatchObject({ lines: ["Three", "Four"], stageId: null });
    expect(second).not.toHaveProperty("projectId");
  });

  it("names a line with no title left and sends nothing", async () => {
    const { user, server } = renderApp("/");
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.click(input);
    await user.paste("Good one\n#alpha tomorrow");
    await user.keyboard("{Enter}");
    expect(
      await screen.findByText("Line 2 has nothing left for a title."),
    ).toBeInTheDocument();
    expect(server.called("POST /api/tasks/quick-add/batch")).toHaveLength(0);
    expect(input).toHaveValue("Good one\n#alpha tomorrow");
  });

  it("shows nothing to add for line breaks without a task", async () => {
    const { user } = renderApp("/");
    const input = await screen.findByRole("textbox", {
      name: "Quick add a task",
    });
    await user.click(input);
    await user.paste("-\n---\n-");
    expect(document.querySelector(".quick-batch")).toBeNull();
    expect(document.querySelector(".quick-preview")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
  });

  it("opens from anywhere with N", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    await user.keyboard("n");
    expect(
      await screen.findByRole("dialog", { name: "New task" }),
    ).toBeInTheDocument();
  });
});
