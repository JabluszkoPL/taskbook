import { screen, waitFor, within } from "@testing-library/react";
import type { TimelineView } from "@taskbook/contracts";
import type { ProjectHealth } from "@taskbook/core";
import { renderApp } from "../../test/render";
import {
  ALPHA,
  bootstrap,
  detail,
  INBOX,
  project,
  readiness,
  stage,
  task,
  TODAY,
} from "../../test/fixtures";

const LATE = task({
  id: "late",
  title: "Fix crash",
  projectId: "alpha",
  stageId: "s-pre",
  dueDate: "2026-12-12",
});
const STUCK = task({
  id: "stuck",
  title: "Sign contract",
  projectId: "alpha",
  status: "waiting",
  dueDate: "2026-12-20",
});

const OFF_TRACK: ProjectHealth = {
  level: "off_track",
  reasons: [
    {
      kind: "stage_ended",
      level: "off_track",
      text: "Pre-production ended 2 days ago, 1 open",
      stageId: "s-pre",
      tasks: [{ id: "late", title: "Fix crash", dueDate: "2026-12-12" }],
    },
    {
      kind: "waiting",
      level: "at_risk",
      text: "1 task waiting for over 7 days",
      stageId: null,
      tasks: [{ id: "stuck", title: "Sign contract", dueDate: "2026-12-20" }],
    },
  ],
  quietDays: null,
};

const SICK = project({ ...ALPHA, health: OFF_TRACK });
const CALM = project({
  id: "calm",
  name: "Calm Port",
  sortOrder: 2,
  health: { level: "on_track", reasons: [], quietDays: 20 },
});
const PAUSED = project({
  id: "zeta",
  name: "Zeta Port",
  status: "paused",
  sortOrder: 3,
});

const TIMELINE: TimelineView = {
  today: TODAY,
  from: null,
  to: null,
  projects: [
    {
      id: "alpha",
      name: "Alpha Launch",
      emoji: "",
      color: "",
      status: "active",
      health: OFF_TRACK,
      currentStageId: null,
      stages: [
        {
          ...stage("s-pre", "alpha", "Pre-production", 0),
          span: null,
          readiness: readiness("s-pre"),
        },
      ],
    },
  ],
};

function setup(path: string) {
  return renderApp(
    path,
    {
      "GET /api/tasks": () => [LATE, STUCK],
      "GET /api/tasks/:id": () => detail(LATE),
      "GET /api/timeline": () => TIMELINE,
    },
    bootstrap({ projects: [INBOX, SICK, CALM, PAUSED] }),
  );
}

describe("project health", () => {
  it("shows a toned badge on project cards, and none when not active", async () => {
    setup("/projects");
    await screen.findByRole("heading", { name: "Calm Port" });
    const cards = document.querySelector<HTMLElement>(".project-grid")!;
    const sick = within(cards).getByRole("button", {
      name: /^Alpha Launch health: Off track: /,
    });
    expect(sick).toHaveTextContent("Off track");
    expect(sick).toHaveClass("badge-danger");
    // On track: a plain badge, with the quiet note beside it.
    const calm = within(cards)
      .getByRole("link", { name: "Calm Port" })
      .closest("li")!;
    expect(within(calm).getByText("On track")).toBeInTheDocument();
    expect(within(calm).getByText("Quiet")).toHaveAttribute(
      "title",
      "Quiet: no changes in 20 days",
    );
    expect(within(calm).queryByRole("button", { name: /health/ })).toBeNull();
    // Paused and the Inbox have no health.
    const paused = within(cards)
      .getByRole("link", { name: "Zeta Port" })
      .closest("li")!;
    expect(within(paused).queryByText(/track|risk/i)).toBeNull();
  });

  it("lists the reasons with their tasks in the header and opens one", async () => {
    const { user, server } = setup("/projects/alpha");
    const btn = await screen.findByRole("button", {
      name: "Alpha Launch health: Off track: Pre-production ended 2 days ago, 1 open; 1 task waiting for over 7 days. Show the tasks",
    });
    await user.click(btn);
    const menu = await screen.findByRole("menu");
    expect(
      within(menu).getByText("Pre-production ended 2 days ago, 1 open"),
    ).toBeInTheDocument();
    expect(
      within(menu).getByText("1 task waiting for over 7 days"),
    ).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Fix crash · 2 days ago", "Sign contract · Sun"]);
    // Each task is described by the reason it is listed under.
    expect(
      within(menu).getByRole("menuitem", { name: "Fix crash · 2 days ago" }),
    ).toHaveAccessibleDescription("Pre-production ended 2 days ago, 1 open");
    expect(
      within(menu).getByRole("menuitem", { name: "Sign contract · Sun" }),
    ).toHaveAccessibleDescription("1 task waiting for over 7 days");
    await user.click(
      within(menu).getByRole("menuitem", { name: "Fix crash · 2 days ago" }),
    );
    await waitFor(() =>
      expect(server.called("GET /api/tasks/late").length).toBeGreaterThan(0),
    );
  });

  it("shows the badge in timeline row headers", async () => {
    setup("/timeline");
    const row = await screen.findByRole("region", { name: "Alpha Launch" });
    expect(
      within(row).getByRole("button", {
        name: /^Alpha Launch health: Off track/,
      }),
    ).toHaveTextContent("Off track");
  });
});
