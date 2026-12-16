import { screen, waitFor } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@taskbook/core";
import { renderApp } from "../test/render";
import { bootstrap } from "../test/fixtures";

describe("Settings -> General -> Done tasks", () => {
  it("defaults to a subtle 5 s countdown hiding over 2 s, and each part can change", async () => {
    const { user, server } = renderApp("/settings/general", {
      "PATCH /api/settings": () => DEFAULT_SETTINGS,
    });
    expect(
      await screen.findByRole("radio", { name: "Hide after a countdown" }),
    ).toBeChecked();
    expect(screen.getByRole("radio", { name: "5 seconds" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Subtle" })).toBeChecked();
    expect(
      screen.getByRole("radio", { name: "Hide over 2 seconds" }),
    ).toBeChecked();
    expect(
      screen.getByText(/stays in its list for 5 s, .* slides away over 2 s/),
    ).toBeVisible();
    expect(screen.getByText(/before it hides: now 5 seconds/)).toBeVisible();
    expect(screen.getByText(/slide away: now 2 seconds/)).toBeVisible();
    expect(
      screen
        .getAllByRole("radio")
        .map((r) => r.getAttribute("aria-label") ?? r.textContent)
        .filter((n) => /second|Instant/.test(n ?? "")),
    ).toEqual([
      "10 seconds",
      "5 seconds",
      "2 seconds",
      "1 second",
      "0.5 seconds",
      "Instant",
      "Hide over 0.5 seconds",
      "Hide over 1 second",
      "Hide over 2 seconds",
    ]);

    await user.click(screen.getByRole("radio", { name: "0.5 seconds" }));
    await user.click(screen.getByRole("radio", { name: "Instant" }));
    await user.click(screen.getByRole("radio", { name: "Strong" }));
    await user.click(
      screen.getByRole("radio", { name: "Keep until tomorrow" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(4),
    );
    expect(server.called("PATCH /api/settings").map((r) => r.body)).toEqual([
      { doneTasks: { seconds: 0.5 } },
      { doneTasks: { hideSeconds: 0 } },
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
    expect(screen.getByRole("radio", { name: "Instant" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Medium" })).toBeDisabled();
    expect(screen.getByText(/checked, until midnight/)).toBeVisible();
  });
});
