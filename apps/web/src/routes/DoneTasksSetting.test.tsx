import { screen, waitFor } from "@testing-library/react";
import { DEFAULT_SETTINGS, type Settings } from "@taskbook/core";
import { renderApp } from "../test/render";

describe("Settings -> General -> Done tasks", () => {
  it("hides done tasks after 10 s by default and can keep them all day", async () => {
    const { user, server } = renderApp("/settings/general", {
      "PATCH /api/settings": (req) =>
        ({ ...DEFAULT_SETTINGS, ...(req.body as object) }) as Settings,
    });
    const group = await screen.findByRole("radiogroup", { name: "Done tasks" });
    expect(group).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: "Hide after 10 s" }),
    ).toBeChecked();
    expect(screen.getByText(/stays in its list for 10 seconds/)).toBeVisible();

    await user.click(
      screen.getByRole("radio", { name: "Keep until tomorrow" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/settings")[0]!.body).toEqual({
      doneTasks: "untilTomorrow",
    });
  });
});
