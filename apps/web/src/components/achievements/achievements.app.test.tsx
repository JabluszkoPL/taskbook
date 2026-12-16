/**
 * Achievements through the whole app: the banner for badges a change
 * unlocked (only where the completion was made, or for one by the MCP),
 * and the Achievements page with replay.
 */
import { act, screen, waitFor, within } from "@testing-library/react";
import type { AchievementList, ChangeEvent } from "@taskbook/contracts";
import { ACHIEVEMENTS, EMPTY_STATS } from "@taskbook/core";
import { celebrate } from "../../lib/celebrate";
import { dispatchLiveEvent } from "../../lib/live";
import { renderApp } from "../../test/render";

const banner = () => document.querySelector(".achievement-banner");

function unlockEvent(actor: ChangeEvent["actor"], ids: string[]): ChangeEvent {
  return {
    type: "change",
    actor,
    entities: ["tasks", "history", "achievements"],
    taskIds: ["t1"],
    projectIds: [],
    achievements: ids.map((id) => ({
      id,
      unlockedAt: "2026-12-14T10:00:00.000Z",
      taskId: "t1",
    })),
    at: "2026-12-14T10:00:00.000Z",
  };
}

function list(unlocked: string[]): AchievementList {
  return {
    stats: {
      ...EMPTY_STATS,
      total: 12,
      today: 3,
      currentStreak: 2,
      bestStreak: 4,
      bestDay: 6,
    },
    achievements: ACHIEVEMENTS.map((a) => {
      const got = unlocked.includes(a.id);
      const hidden = !!a.secret && !got;
      return {
        id: a.id,
        title: hidden ? "???" : a.title,
        description: a.description,
        emoji: a.emoji,
        category: a.category,
        secret: !!a.secret,
        unlockedAt: got ? "2026-12-13T21:30:00.000Z" : null,
        progress: !got && a.goal ? { value: 0, target: a.goal.target } : null,
      };
    }),
  };
}

describe("achievement banner", () => {
  it("announces a badge this window earned", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    celebrate.markLocalCompletion();
    act(() => dispatchLiveEvent(unlockEvent("user", ["night-owl"])));
    await waitFor(() => expect(banner()).not.toBeNull());
    expect(banner()).toHaveTextContent("Achievement unlocked");
    expect(banner()).toHaveTextContent("Night Owl");
  });

  it("stays quiet in another window, but not for the AI assistant", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    act(() => dispatchLiveEvent(unlockEvent("user", ["night-owl"])));
    expect(banner()).toBeNull();
    act(() => dispatchLiveEvent(unlockEvent("mcp", ["robot-sidekick"])));
    await waitFor(() => expect(banner()).toHaveTextContent("Robot Sidekick"));
  });

  it("shows several one after another, and Dismiss moves on", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    act(() =>
      dispatchLiveEvent(unlockEvent("mcp", ["first-step", "robot-sidekick"])),
    );
    await waitFor(() => expect(banner()).toHaveTextContent("First Step"));
    await user.click(
      within(banner() as HTMLElement).getByRole("button", { name: "Dismiss" }),
    );
    await waitFor(() => expect(banner()).toHaveTextContent("Robot Sidekick"));
  });
});

describe("Achievements page", () => {
  it("lists badges by group with progress, and replays an unlocked one", async () => {
    const { user } = renderApp("/achievements", {
      "GET /api/achievements": () => list(["night-owl", "first-step"]),
    });
    await screen.findByRole("heading", { name: "Achievements" });
    expect(
      await screen.findByText(`2 / ${ACHIEVEMENTS.length}`),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Around the clock/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("???").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("progressbar", { name: "Centurion progress" }),
    ).toHaveAttribute("aria-valuemax", "100");
    await user.click(screen.getByRole("button", { name: /Night Owl/ }));
    await waitFor(() => expect(banner()).toHaveTextContent("Night Owl"));
  });
});
