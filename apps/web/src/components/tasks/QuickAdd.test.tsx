import { screen, waitFor } from "@testing-library/react";
import { renderApp } from "../../test/render";
import { task } from "../../test/fixtures";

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

  it("opens from anywhere with N", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    await user.keyboard("n");
    expect(
      await screen.findByRole("dialog", { name: "New task" }),
    ).toBeInTheDocument();
  });
});
