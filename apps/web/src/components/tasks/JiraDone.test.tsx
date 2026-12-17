import { screen, waitFor, within } from "@testing-library/react";
import type { Attachment } from "@taskbook/core";
import type { TaskView } from "@taskbook/contracts";
import { renderApp } from "../../test/render";
import { bootstrap, detail, task, TODAY } from "../../test/fixtures";

function jira(key: string, status: string, sortOrder = 0): Attachment {
  return {
    id: `a-${key}`,
    taskId: "t1",
    projectId: null,
    kind: "jira",
    url: `https://acme.atlassian.net/browse/${key}`,
    title: "",
    channel: "",
    author: "",
    quote: "",
    key,
    status,
    statusUpdatedAt: "2026-12-14T07:00:00.000Z",
    doneSuggestedFor: status,
    sortOrder,
    createdAt: "2026-12-01T09:00:00.000Z",
  };
}

const T = task({
  id: "t1",
  title: "Fix the login bug",
  projectId: "alpha",
  stageId: "s-pre",
  dueDate: TODAY,
  attachments: [jira("ABC-1", "Done"), jira("ABC-2", "Closed", 1)],
  jiraDoneSuggested: true,
});

const agenda = (t: TaskView) => () => ({
  today: TODAY,
  overdue: [],
  dueToday: [t],
  upcoming: [],
  waiting: [],
  days: 7,
});

const rowOf = async (title: string) =>
  (await screen.findByText(title)).closest(".task-row") as HTMLElement;

describe("Jira done suggestion", () => {
  it("completes the task from its row in one click", async () => {
    const { user, server } = renderApp("/", {
      "GET /api/agenda": agenda(T),
      "POST /api/tasks/:id/complete": () => ({
        ...T,
        status: "done",
        completedAt: "2026-12-14T09:00:00.000Z",
        jiraDoneSuggested: false,
      }),
    });
    const row = await rowOf("Fix the login bug");
    const chip = within(row).getByText("Jira done").closest(".jira-done")!;
    expect(chip).toHaveAttribute(
      "title",
      "Jira done: ABC-1 Done, ABC-2 Closed",
    );
    await user.click(
      within(row).getByRole("button", {
        name: 'Complete "Fix the login bug": Jira is done',
      }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/tasks/:id/complete")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/:id/complete")[0]!.path).toBe(
      "/api/tasks/t1/complete",
    );
    // The click did not also open the panel.
    expect(server.called("GET /api/tasks/:id")).toHaveLength(0);
  });

  it("dismisses it from the row", async () => {
    let current = T;
    const { user, server } = renderApp("/", {
      "GET /api/agenda": () => agenda(current)(),
      "POST /api/tasks/:id/jira-done/dismiss": () => {
        current = { ...T, jiraDoneSuggested: false };
        return current;
      },
    });
    const row = await rowOf("Fix the login bug");
    await user.click(
      within(row).getByRole("button", {
        name: 'Dismiss the Jira done suggestion for "Fix the login bug"',
      }),
    );
    await waitFor(() =>
      expect(
        server.called("POST /api/tasks/:id/jira-done/dismiss"),
      ).toHaveLength(1),
    );
    await waitFor(() =>
      expect(within(row).queryByText("Jira done")).toBeNull(),
    );
  });

  it("shows nothing without a suggestion", async () => {
    renderApp("/", {
      "GET /api/agenda": agenda({ ...T, jiraDoneSuggested: false }),
    });
    const row = await rowOf("Fix the login bug");
    expect(within(row).queryByText("Jira done")).toBeNull();
  });

  it("shows on the board card", async () => {
    renderApp("/projects/alpha/board", { "GET /api/tasks": () => [T] });
    const card = (await screen.findByText("Fix the login bug")).closest(
      ".board-card",
    ) as HTMLElement;
    expect(within(card).getByText("Jira done")).toBeInTheDocument();
    expect(
      within(card).getByRole("button", {
        name: 'Complete "Fix the login bug": Jira is done',
      }),
    ).toBeInTheDocument();
  });

  it("asks in the task panel, with Complete and Dismiss", async () => {
    const { user, server } = renderApp("/?task=t1", {
      "GET /api/tasks/:id": () => detail(T),
      "POST /api/tasks/:id/jira-done/dismiss": () => ({
        ...T,
        jiraDoneSuggested: false,
      }),
    });
    const banner = (await screen.findByText(/Jira says done/)).closest(
      ".jira-done-banner",
    ) as HTMLElement;
    expect(banner).toHaveTextContent(
      "Jira says done (ABC-1 Done, ABC-2 Closed). Complete this task?",
    );
    expect(
      within(banner).getByRole("button", {
        name: 'Complete "Fix the login bug": Jira is done',
      }),
    ).toBeInTheDocument();
    await user.click(
      within(banner).getByRole("button", {
        name: 'Dismiss the Jira done suggestion for "Fix the login bug"',
      }),
    );
    await waitFor(() =>
      expect(
        server.called("POST /api/tasks/:id/jira-done/dismiss"),
      ).toHaveLength(1),
    );
  });

  it("has a Settings > Notifications switch, on by default", async () => {
    const boot = bootstrap();
    const { user, server } = renderApp(
      "/settings/notifications",
      {
        "PATCH /api/settings": () => ({
          ...boot.settings,
          notifications: { ...boot.settings.notifications, jiraDone: false },
        }),
      },
      boot,
    );
    const sw = await screen.findByRole("checkbox", { name: "Jira done" });
    expect(sw).toBeChecked();
    await user.click(sw);
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")[0]?.body).toEqual({
        notifications: { jiraDone: false },
      }),
    );
  });
});
