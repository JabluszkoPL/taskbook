import { screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/render";
import { task, TODAY } from "../../test/fixtures";

describe("bulk actions", () => {
  it("selects rows with Cmd/Shift-click and postpones them together", async () => {
    const tasks = ["One", "Two", "Three"].map((title, i) =>
      task({ id: `t${i}`, title, dueDate: TODAY, sortOrder: i }),
    );
    const { user, server } = renderApp("/", {
      "GET /api/agenda": () => ({
        today: TODAY,
        overdue: [],
        dueToday: tasks,
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      "POST /api/tasks/bulk": (req) => ({
        ids: (req.body as { ids: string[] }).ids,
      }),
    });
    await screen.findByText("One");
    // A plain click opens the panel; selection needs a modifier.
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("One"));
    await user.keyboard("{/Meta}{Shift>}");
    await user.click(screen.getByText("Three"));
    await user.keyboard("{/Shift}");
    const bar = await screen.findByRole("region", { name: "Bulk actions" });
    expect(within(bar).getByText("3 selected")).toBeInTheDocument();
    await user.click(
      within(bar).getByRole("button", { name: "Postpone selected" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "+1 week" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/bulk")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/bulk")[0]!.body).toEqual({
      ids: ["t0", "t1", "t2"],
      action: "postpone",
      by: { weeks: 1 },
    });
  });
});
