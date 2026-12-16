import { screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@taskbook/core";
import { renderApp } from "../test/render";
import { bootstrap, task, TODAY } from "../test/fixtures";

const NOW = task({
  id: "t-now",
  title: "Meet art team",
  projectId: "alpha",
  dueDate: TODAY,
});

function agenda() {
  return {
    "GET /api/agenda": () => ({
      today: TODAY,
      overdue: [],
      dueToday: [NOW],
      upcoming: [],
      waiting: [],
      days: 7,
    }),
  };
}

describe("Settings -> General -> Task rows", () => {
  it("defaults to compact and saves Two lines", async () => {
    const { user, server } = renderApp("/settings/general", {
      "PATCH /api/settings": () => ({
        ...DEFAULT_SETTINGS,
        taskRows: "twoLine",
      }),
    });
    expect(await screen.findByRole("radio", { name: "Compact" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Two lines" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/settings")[0]?.body).toEqual({
      taskRows: "twoLine",
    });
  });

  it("puts a task's meta on its own line when set to two lines", async () => {
    renderApp(
      "/",
      agenda(),
      bootstrap({ settings: { ...DEFAULT_SETTINGS, taskRows: "twoLine" } }),
    );
    const row = (await screen.findByText("Meet art team")).closest("li")!;
    expect(row).toHaveClass("two-line");
    expect(within(row).getByText(/Alpha Launch/)).toBeVisible();
  });

  it("keeps rows compact by default", async () => {
    renderApp("/", agenda());
    const row = (await screen.findByText("Meet art team")).closest("li")!;
    expect(row).not.toHaveClass("two-line");
  });
});
