import { screen, waitFor } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@taskbook/core";
import { renderApp } from "../test/render";
import { bootstrap } from "../test/fixtures";

describe("Settings -> General -> Done tasks", () => {
  it("defaults to a subtle 5 s countdown, and each part can change", async () => {
    const { user, server } = renderApp("/settings/general", {
      "PATCH /api/settings": () => DEFAULT_SETTINGS,
    });
    expect(
      await screen.findByRole("radio", { name: "Hide after a countdown" }),
    ).toBeChecked();
    expect(screen.getByRole("radio", { name: "5 seconds" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Subtle" })).toBeChecked();
    expect(screen.getByText(/stays in its list for 5 s/)).toBeVisible();

    await user.click(screen.getByRole("radio", { name: "10 seconds" }));
    await user.click(screen.getByRole("radio", { name: "Strong" }));
    await user.click(
      screen.getByRole("radio", { name: "Keep until tomorrow" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(3),
    );
    expect(server.called("PATCH /api/settings").map((r) => r.body)).toEqual([
      { doneTasks: { seconds: 10 } },
      { doneTasks: { highlight: "strong" } },
      { doneTasks: { mode: "untilTomorrow" } },
    ]);
  });

  it("turns countdown and highlight off while done tasks stay all day", async () => {
    renderApp(
      "/settings/general",
      {},
      bootstrap({
        settings: {
          ...DEFAULT_SETTINGS,
          doneTasks: { ...DEFAULT_SETTINGS.doneTasks, mode: "untilTomorrow" },
        },
      }),
    );
    expect(
      await screen.findByRole("radio", { name: "Keep until tomorrow" }),
    ).toBeChecked();
    expect(screen.getByRole("radio", { name: "10 seconds" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Medium" })).toBeDisabled();
    expect(screen.getByText(/checked, until midnight/)).toBeVisible();
  });
});
