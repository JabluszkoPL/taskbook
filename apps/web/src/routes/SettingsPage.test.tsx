import { StrictMode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Bootstrap } from "@taskbook/contracts";
import {
  DEFAULT_SETTINGS,
  type CelebrationSettings,
  type Settings,
} from "@taskbook/core";
import {
  CELEBRATION_VARIANTS,
  VARIANT_LABEL,
  celebrate,
} from "../lib/celebrate";
import { AppProviders, AppRoutes } from "../App";
import { bootstrap, TODAY } from "../test/fixtures";
import { renderApp } from "../test/render";
import { fakeServer, type Handler } from "../test/server";

function boot(celebrations: Partial<CelebrationSettings> = {}): Bootstrap {
  return bootstrap({
    settings: {
      ...structuredClone(DEFAULT_SETTINGS),
      celebrations: {
        enabled: true,
        every: 5,
        sound: false,
        volume: "medium",
        ...celebrations,
      },
    },
  });
}

/** A host that keeps the settings it is sent, like the real one. */
function settingsRoutes(start: Bootstrap): Record<string, Handler> {
  let settings: Settings = start.settings;
  return {
    "GET /api/bootstrap": () => ({ ...start, settings }),
    "PATCH /api/settings": (req) => {
      const body = req.body as { celebrations?: Partial<CelebrationSettings> };
      settings = {
        ...settings,
        celebrations: { ...settings.celebrations, ...body.celebrations },
      };
      return settings;
    },
  };
}

function open(celebrations: Partial<CelebrationSettings> = {}) {
  const start = boot(celebrations);
  return renderApp("/settings/celebrations", settingsRoutes(start), start);
}

const stopButton = () => screen.getByRole("button", { name: "Stop preview" });
const banner = () => document.querySelector(".celebration-banner");

/**
 * This window finishes the day's 5th task: what lib/api.ts and the next
 * bootstrap answer do, without a task list on the page.
 */
function earnOne(): void {
  act(() => {
    celebrate.observe({ day: TODAY, count: 4 }, boot().settings.celebrations);
    celebrate.markLocalCompletion();
    celebrate.observe({ day: TODAY, count: 5 }, boot().settings.celebrations);
  });
}

describe("settings: celebrations", () => {
  it("has its own section, reached from the section list", async () => {
    const start = boot();
    const { user } = renderApp("/settings", settingsRoutes(start), start);
    const nav = await screen.findByRole("navigation", {
      name: "Settings sections",
    });
    await user.click(within(nav).getByRole("link", { name: "Celebrations" }));
    const group = await screen.findByRole("region", { name: "Celebrations" });
    expect(
      within(group).getByRole("checkbox", { name: "Celebrate milestones" }),
    ).toBeChecked();
    expect(
      within(group).getByRole("checkbox", { name: "Sound" }),
    ).not.toBeChecked();
    expect(
      within(nav).getByRole("link", { name: "Celebrations" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("turns celebrations off and says so to the host", async () => {
    const { user, server } = open();
    const sw = await screen.findByRole("checkbox", {
      name: "Celebrate milestones",
    });
    await user.click(sw);
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/settings")[0]!.body).toEqual({
      celebrations: { enabled: false },
    });
    await waitFor(() => expect(sw).not.toBeChecked());
  });

  it("sets how many tasks earn a celebration with the arrows and keys", async () => {
    const { user, server } = open({ every: 3 });
    const value = await screen.findByRole("spinbutton", {
      name: "Tasks per celebration",
    });
    expect(value).toHaveAttribute("aria-valuenow", "3");
    expect(value).toHaveTextContent("3 tasks");

    await user.click(
      screen.getByRole("button", { name: "Increase tasks per celebration" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/settings")[0]!.body).toEqual({
      celebrations: { every: 4 },
    });
    await waitFor(() => expect(value).toHaveAttribute("aria-valuenow", "4"));

    value.focus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(3),
    );
    expect(server.called("PATCH /api/settings")[2]!.body).toEqual({
      celebrations: { every: 2 },
    });
    await user.keyboard("{Home}");
    await waitFor(() => expect(value).toHaveTextContent("1 task"));
    expect(
      screen.getByRole("button", { name: "Decrease tasks per celebration" }),
    ).toBeDisabled();
  });

  it("locks the stepper while celebrations are off", async () => {
    open({ enabled: false });
    const value = await screen.findByRole("spinbutton", {
      name: "Tasks per celebration",
    });
    expect(value).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("button", { name: "Increase tasks per celebration" }),
    ).toBeDisabled();
  });

  it("turns sound on, which unlocks the volume", async () => {
    const { user, server } = open();
    const volume = await screen.findByRole("radiogroup", { name: "Volume" });
    for (const name of ["Quiet", "Normal", "Loud"])
      expect(within(volume).getByRole("radio", { name })).toBeDisabled();
    expect(within(volume).getByRole("radio", { name: "Normal" })).toBeChecked();

    await user.click(screen.getByRole("checkbox", { name: "Sound" }));
    await waitFor(() =>
      expect(within(volume).getByRole("radio", { name: "Loud" })).toBeEnabled(),
    );
    expect(server.called("PATCH /api/settings")[0]!.body).toEqual({
      celebrations: { sound: true },
    });

    await user.click(within(volume).getByRole("radio", { name: "Loud" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")).toHaveLength(2),
    );
    expect(server.called("PATCH /api/settings")[1]!.body).toEqual({
      celebrations: { volume: "high" },
    });
    await waitFor(() =>
      expect(within(volume).getByRole("radio", { name: "Loud" })).toBeChecked(),
    );
  });

  it("previews each variant, even with celebrations turned off", async () => {
    const { user } = open({ enabled: false, sound: true, volume: "low" });
    await screen.findByRole("region", { name: "Celebrations" });
    for (const variant of CELEBRATION_VARIANTS) {
      await user.click(
        screen.getByRole("button", { name: VARIANT_LABEL[variant] }),
      );
      expect(celebrate.current()).toMatchObject({
        variant,
        count: 5,
        preview: true,
        sound: true,
        volume: "low",
      });
      // The banner over the page is that variant's, and the only one.
      const shown = document.querySelectorAll(".celebration-banner");
      expect(shown).toHaveLength(1);
      expect(shown[0]).toHaveAttribute("data-variant", variant);
      expect(
        within(shown[0] as HTMLElement).getByText(VARIANT_LABEL[variant]),
      ).toHaveClass("celebration-kicker");
    }
  });

  it("plays all four in order, one banner at a time", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Play all" }));
    const seen: string[] = [];
    const counts: (string | null)[] = [];
    while (celebrate.current()) {
      const shown = document.querySelectorAll(".celebration-banner");
      expect(shown).toHaveLength(1);
      seen.push(shown[0]!.getAttribute("data-variant")!);
      counts.push(shown[0]!.querySelector(".celebration-count")!.textContent);
      const { id } = celebrate.current()!;
      // What the scene does when its time is up.
      act(() => celebrate.finish(id));
    }
    expect(seen).toEqual([...CELEBRATION_VARIANTS]);
    expect(counts).toEqual([
      "5 tasks done today",
      "10 tasks done today",
      "15 tasks done today",
      "20 tasks done today",
    ]);
    expect(banner()).toBeNull();
    expect(stopButton()).toHaveAttribute("aria-disabled", "true");
  });

  it("previews silently while Sound is off", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Loot drop" }));
    expect(celebrate.current()).toMatchObject({
      variant: "loot",
      sound: false,
    });
    expect(
      screen.getByText(/Previews play sound only when Sound is on/),
    ).toBeInTheDocument();
  });

  it("plays all four in a row and can be stopped", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Play all" }));
    const first = celebrate.current()!;
    expect(first).toMatchObject({ variant: "cannons", preview: true });
    act(() => celebrate.finish(first.id));
    expect(celebrate.current()).toMatchObject({ variant: "stage" });

    const stop = stopButton();
    expect(stop).toHaveAttribute("aria-disabled", "false");
    await user.click(stop);
    expect(celebrate.current()).toBeNull();
    expect(banner()).toBeNull();
    // The button stays, so focus does not fall back to the page.
    expect(stopButton()).toBe(stop);
    expect(stop).toHaveAttribute("aria-disabled", "true");
    expect(stop).toHaveFocus();
  });

  it("keeps Stop in the heading, away from the banner and the previews", async () => {
    const { user } = open();
    const group = await screen.findByRole("region", { name: "Celebrations" });
    const stop = stopButton();
    // Next to the title, not in the Preview row the banner covers.
    expect(stop.closest(".settings-group-head")).not.toBeNull();
    expect(stop.closest(".settings-row")).toBeNull();
    expect(group).toContainElement(stop);
    expect(stop).toHaveTextContent("Stop");
    // There before any preview: marked as disabled, still focusable.
    expect(stop).toHaveAttribute("aria-disabled", "true");
    expect(stop).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Loot drop" }));
    expect(stopButton()).toBe(stop);
    expect(stop).toHaveAttribute("aria-disabled", "false");
  });

  it("leaves focus on Stop when the preview ends by itself", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Loot drop" }));
    const stop = stopButton();
    act(() => stop.focus());
    expect(stop).toHaveFocus();
    // What the scene does when its time is up.
    act(() => celebrate.finish(celebrate.current()!.id));
    expect(celebrate.current()).toBeNull();
    expect(stopButton()).toBe(stop);
    expect(stop).toHaveFocus();
    // With nothing to stop, pressing it does nothing.
    await user.keyboard("{Enter}");
    expect(celebrate.current()).toBeNull();
  });

  it("does not let Stop end an earned celebration", async () => {
    const { user } = open();
    await screen.findByRole("region", { name: "Celebrations" });
    earnOne();
    const earned = celebrate.current()!;
    expect(earned).toMatchObject({ count: 5, preview: false });
    expect(stopButton()).toHaveAttribute("aria-disabled", "true");
    await user.click(stopButton());
    expect(celebrate.current()).toBe(earned);
    expect(banner()).not.toBeNull();
  });

  it("ends the previews when the section is left, the queue included", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Play all" }));
    expect(banner()).toHaveAttribute("data-variant", "cannons");
    await user.click(screen.getByRole("link", { name: "About" }));
    await screen.findByRole("region", { name: "About Taskbook" });
    expect(celebrate.current()).toBeNull();
    expect(banner()).toBeNull();
  });

  it("ends a preview when Settings is left for another page", async () => {
    const { user } = open();
    await user.click(
      await screen.findByRole("button", { name: "Stage clear" }),
    );
    expect(banner()).toHaveAttribute("data-variant", "stage");
    await user.click(screen.getByRole("link", { name: /^Today/ }));
    await screen.findByRole("heading", { name: "Today", level: 1 });
    expect(celebrate.current()).toBeNull();
    expect(banner()).toBeNull();
  });

  it("keeps an earned celebration when the section is left", async () => {
    const { user } = open();
    await screen.findByRole("region", { name: "Celebrations" });
    earnOne();
    const earned = celebrate.current()!;
    await user.click(screen.getByRole("link", { name: "About" }));
    await screen.findByRole("region", { name: "About Taskbook" });
    expect(celebrate.current()).toBe(earned);
    expect(banner()).not.toBeNull();
  });

  it("gives the rest of Play all the Sound setting as it is by then", async () => {
    const { user } = open({ sound: true, volume: "high" });
    await user.click(await screen.findByRole("button", { name: "Play all" }));
    const first = celebrate.current()!;
    expect(first).toMatchObject({ variant: "cannons", sound: true });

    // Sound goes off while the first one plays.
    const sound = screen.getByRole("checkbox", { name: "Sound" });
    await user.click(sound);
    await waitFor(() => expect(sound).not.toBeChecked());
    act(() => celebrate.finish(first.id));
    expect(celebrate.current()).toMatchObject({
      variant: "stage",
      preview: true,
      sound: false,
    });
    // So the hint under the buttons holds for every one of them.
    expect(
      screen.getByText(/Previews play sound only when Sound is on/),
    ).toBeInTheDocument();

    // Back on, and quieter: the next one has both.
    await user.click(sound);
    await waitFor(() => expect(sound).toBeChecked());
    await user.click(screen.getByRole("radio", { name: "Quiet" }));
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Quiet" })).toBeChecked(),
    );
    act(() => celebrate.finish(celebrate.current()!.id));
    expect(celebrate.current()).toMatchObject({
      variant: "loot",
      sound: true,
      volume: "low",
    });
  });

  it("previews under StrictMode: its extra cleanup ends nothing", async () => {
    const start = boot();
    fakeServer({
      "GET /api/agenda": () => ({
        today: start.today,
        overdue: [],
        dueToday: [],
        upcoming: [],
        waiting: [],
        days: 7,
      }),
      ...settingsRoutes(start),
    });
    const user = userEvent.setup();
    render(
      <StrictMode>
        <MemoryRouter
          initialEntries={["/settings/celebrations"]}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <AppProviders>
            <AppRoutes />
          </AppProviders>
        </MemoryRouter>
      </StrictMode>,
    );
    await user.click(await screen.findByRole("button", { name: "Play all" }));
    const seen: string[] = [];
    while (celebrate.current()) {
      expect(document.querySelectorAll(".celebration-banner")).toHaveLength(1);
      expect(stopButton()).toHaveAttribute("aria-disabled", "false");
      seen.push(banner()!.getAttribute("data-variant")!);
      const { id } = celebrate.current()!;
      act(() => celebrate.finish(id));
    }
    expect(seen).toEqual([...CELEBRATION_VARIANTS]);

    // And leaving still ends one.
    await user.click(screen.getByRole("button", { name: "Fireworks finale" }));
    expect(banner()).toHaveAttribute("data-variant", "fireworks");
    await user.click(screen.getByRole("link", { name: "About" }));
    await screen.findByRole("region", { name: "About Taskbook" });
    expect(celebrate.current()).toBeNull();
    expect(banner()).toBeNull();
  });
});
