import { screen, waitFor, within } from "@testing-library/react";
import type { Attachment } from "@taskbook/core";
import { renderApp } from "../../test/render";
import { detail, task, TODAY } from "../../test/fixtures";

function jira(
  over: Partial<Attachment> & { id: string; key: string },
): Attachment {
  return {
    taskId: "t1",
    projectId: null,
    kind: "jira",
    url: `https://acme.atlassian.net/browse/${over.key}`,
    title: "",
    channel: "",
    author: "",
    quote: "",
    status: "",
    statusUpdatedAt: null,
    doneSuggestedFor: "",
    sortOrder: 0,
    createdAt: "2026-12-01T09:00:00.000Z",
    ...over,
  };
}

const T = task({
  id: "t1",
  title: "Fix the login bug",
  projectId: "alpha",
  dueDate: TODAY,
  attachments: [
    jira({
      id: "a1",
      key: "ABC-7",
      status: "In Progress",
      statusUpdatedAt: "2026-12-14T07:00:00.000Z",
    }),
    jira({ id: "a2", key: "ABC-8", sortOrder: 1 }),
  ],
});

const agenda = () => ({
  today: TODAY,
  overdue: [],
  dueToday: [T],
  upcoming: [],
  waiting: [],
  days: 7,
});

describe("Jira statuses", () => {
  it("shows the status as a toned badge on the task row, with when it was set", async () => {
    renderApp("/", { "GET /api/agenda": agenda });
    const row = (await screen.findByText("Fix the login bug")).closest(
      ".task-row",
    ) as HTMLElement;
    const badge = within(row).getByText("In Progress");
    expect(badge).toHaveClass("jira-status", "tone-active");
    expect(badge).toHaveAttribute(
      "title",
      "Jira status: In Progress (updated 3 h ago)",
    );
    // No status yet: no badge, and rows have no editor.
    expect(within(row).getByText("ABC-8")).toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: /Jira status/ }),
    ).toBeNull();
  });

  it("sets, changes and clears a status by hand in the task panel", async () => {
    const { user, server } = renderApp("/?task=t1", {
      "GET /api/tasks/:id": () => detail(T),
      "PATCH /api/attachments/:id": (req) => ({
        ...T.attachments[0],
        status: (req.body as { status: string }).status,
      }),
    });

    // A ticket without a status: set one.
    await user.click(
      await screen.findByRole("button", {
        name: "Set the Jira status of ABC-8",
      }),
    );
    const input = screen.getByLabelText("ABC-8 status");
    expect(input).toHaveFocus();
    await user.type(input, "  Code Review {Enter}");
    await waitFor(() =>
      expect(server.called("PATCH /api/attachments/a2")[0]?.body).toEqual({
        status: "Code Review",
      }),
    );
    expect(screen.queryByLabelText("ABC-8 status")).toBeNull();

    // The badge edits the stored one; Escape cancels, Clear clears.
    const badge = screen.getByRole("button", {
      name: "Jira status: In Progress (updated 3 h ago). Change",
    });
    await user.click(badge);
    expect(screen.getByLabelText("ABC-7 status")).toHaveValue("In Progress");
    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("ABC-7 status")).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(badge);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/attachments/a1")[0]?.body).toEqual({
        status: "",
      }),
    );
  });
});
