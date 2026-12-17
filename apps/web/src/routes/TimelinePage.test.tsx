import { screen, waitFor, within } from "@testing-library/react";
import type { TimelineProject, TimelineView } from "@taskbook/contracts";
import { renderApp } from "../test/render";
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
} from "../test/fixtures";

const span = (
  start: string,
  end: string,
  derived: "none" | "start" | "end" | "both" = "none",
) => ({
  start,
  end,
  startDerived: derived === "start" || derived === "both",
  endDerived: derived === "end" || derived === "both",
});

const ALPHA_ROW: TimelineProject = {
  id: "alpha",
  name: "Alpha Launch",
  emoji: "🚀",
  color: "",
  status: "active",
  health: { level: "on_track", reasons: [], quietDays: null },
  currentStageId: "s-beta",
  stages: [
    {
      ...stage("s-pre", "alpha", "Pre-production", 0),
      span: span("2026-11-02", "2026-11-27", "both"),
      readiness: readiness("s-pre"),
    },
    {
      ...stage("s-beta", "alpha", "Beta", 1, {
        startDate: "2026-12-01",
        endDate: "2026-12-31",
      }),
      span: span("2026-12-01", "2026-12-31"),
      readiness: readiness("s-beta"),
    },
    {
      ...stage("s-rel", "alpha", "Release", 2),
      span: null,
      readiness: readiness("s-rel"),
    },
    {
      ...stage("s-live", "alpha", "Live ops", 3, { startDate: "2027-06-01" }),
      span: span("2027-06-01", "2027-06-01", "end"),
      readiness: readiness("s-live"),
    },
  ],
};

const PAUSED_ROW: TimelineProject = {
  id: "zeta",
  name: "Zeta Port",
  emoji: "",
  color: "",
  status: "paused",
  health: null,
  currentStageId: null,
  stages: [
    {
      ...stage("s-z", "zeta", "Porting", 0),
      span: span("2026-12-10", "2027-02-15", "start"),
      readiness: readiness("s-z"),
    },
  ],
};

const TIMELINE: TimelineView = {
  today: TODAY,
  from: null,
  to: null,
  projects: [ALPHA_ROW, PAUSED_ROW],
};

function setup() {
  return renderApp(
    "/timeline",
    { "GET /api/timeline": () => TIMELINE },
    bootstrap({
      projects: [
        INBOX,
        ALPHA,
        project({ id: "zeta", name: "Zeta Port", status: "paused" }),
      ],
    }),
  );
}

describe("timeline", () => {
  it("draws stages as bars over three months from last month", async () => {
    setup();
    expect(
      await screen.findByRole("heading", { name: "Nov 2026 - Jan 2027" }),
    ).toBeInTheDocument();
    const alpha = await screen.findByRole("region", { name: "Alpha Launch" });
    const beta = within(alpha).getByRole("link", {
      name: "Beta: 1 Dec - 31 Dec (stage dates)",
    });
    expect(beta).toHaveClass("tl-bar", "current");
    expect(beta).not.toHaveClass("derived");
    // 1 Dec is day 30 of 92 (Nov 1 - Jan 31); December is 31 days.
    expect(beta.style.left).toBe(`${(30 / 92) * 100}%`);
    expect(beta.style.width).toBe(`${(31 / 92) * 100}%`);
    const pre = within(alpha).getByRole("link", {
      name: "Pre-production: 2 Nov - 27 Nov (from task due dates)",
    });
    expect(pre).toHaveClass("derived");
    expect(within(alpha).getByText("No dates")).toBeInTheDocument();
    expect(within(alpha).getByText("1 Jun 2027 →")).toBeInTheDocument();
    expect(within(alpha).getByText("now")).toBeInTheDocument();
    // Paused projects stay hidden until asked.
    expect(screen.queryByRole("region", { name: "Zeta Port" })).toBeNull();
  });

  it("fills bars by readiness and lists a stage's warned tasks", async () => {
    const row: TimelineProject = {
      ...ALPHA_ROW,
      stages: ALPHA_ROW.stages.map((s) =>
        s.id === "s-beta"
          ? {
              ...s,
              readiness: readiness("s-beta", {
                done: 3,
                open: 1,
                total: 4,
                percent: 75,
                end: "2026-12-31",
                warnings: [
                  {
                    kind: "slipping",
                    tasks: [
                      { id: "t-late", title: "Polish", dueDate: "2027-01-08" },
                    ],
                  },
                ],
              }),
            }
          : s,
      ),
    };
    const { user, server } = renderApp(
      "/timeline",
      {
        "GET /api/timeline": () => ({ ...TIMELINE, projects: [row] }),
        "GET /api/tasks/:id": () =>
          detail(
            task({
              id: "t-late",
              title: "Polish",
              projectId: "alpha",
              stageId: "s-beta",
              dueDate: "2027-01-08",
            }),
          ),
      },
      bootstrap({ projects: [INBOX, ALPHA] }),
    );
    const alpha = await screen.findByRole("region", { name: "Alpha Launch" });
    const beta = within(alpha).getByRole("link", {
      name: "Beta: 1 Dec - 31 Dec (stage dates), 75% done",
    });
    expect(beta.querySelector<HTMLElement>(".tl-bar-fill")!.style.width).toBe(
      "75%",
    );
    // Nothing to count: no fill.
    const pre = within(alpha).getByRole("link", { name: /^Pre-production:/ });
    expect(pre.querySelector(".tl-bar-fill")).toBeNull();
    await user.click(
      within(alpha).getByRole("button", {
        name: "Beta: Slipping: 1 due after the stage ends. Show the tasks",
      }),
    );
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", {
        name: "Polish · 8 Jan 2027",
      }),
    );
    await waitFor(() =>
      expect(server.called("GET /api/tasks/t-late").length).toBeGreaterThan(0),
    );
  });

  it("shows paused projects on request", async () => {
    const { user } = setup();
    await user.click(
      await screen.findByRole("checkbox", { name: "Show paused (1)" }),
    );
    const zeta = screen.getByRole("region", { name: "Zeta Port" });
    expect(within(zeta).getByText("paused")).toBeInTheDocument();
    const bar = within(zeta).getByRole("link", {
      name: /Porting: 10 Dec - 15 Feb 2027 \(start from task due dates\)/,
    });
    expect(bar).toHaveClass("derived-start", "clip-end");
  });

  it("moves the range a month at a time", async () => {
    const { user } = setup();
    await screen.findByRole("region", { name: "Alpha Launch" });
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(
      screen.getByRole("heading", { name: "Dec 2026 - Feb 2027" }),
    ).toBeInTheDocument();
    // Pre-production ended in November: now a note, not a bar.
    expect(screen.queryByRole("link", { name: /^Pre-production:/ })).toBeNull();
    expect(screen.getByText("← 2 Nov - 27 Nov")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(
      screen.getByRole("heading", { name: "Oct - Dec 2026" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect(
      screen.getByRole("heading", { name: "Nov 2026 - Jan 2027" }),
    ).toBeInTheDocument();
  });

  it("opens the project from a bar or its name", async () => {
    const { user } = setup();
    const alpha = await screen.findByRole("region", { name: "Alpha Launch" });
    await user.click(within(alpha).getByRole("link", { name: /^Beta: 1 Dec/ }));
    expect(await screen.findByLabelText("Project name")).toHaveValue(
      "Alpha Launch",
    );
    expect(screen.queryByRole("heading", { name: /Nov 2026/ })).toBeNull();
    await user.click(screen.getByRole("link", { name: "Timeline" }));
    await user.click(
      within(
        await screen.findByRole("region", { name: "Alpha Launch" }),
      ).getByRole("link", { name: "Alpha Launch" }),
    );
    expect(await screen.findByLabelText("Project name")).toHaveValue(
      "Alpha Launch",
    );
  });

  it("is in the sidebar and the command palette", async () => {
    const { user } = renderApp("/", {
      "GET /api/timeline": () => TIMELINE,
    });
    await screen.findByRole("heading", { name: "Today" });
    const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
    const link = within(sidebar).getByRole("link", { name: "Timeline" });
    expect(link).toHaveAttribute("title", "Timeline");
    await user.click(link);
    expect(
      await screen.findByRole("heading", { name: "Timeline" }),
    ).toBeInTheDocument();
    await user.click(within(sidebar).getByRole("link", { name: "Upcoming" }));
    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(
      await screen.findByRole("combobox", { name: /Search tasks/ }),
      "timeline",
    );
    await user.click(await screen.findByRole("option", { name: /Timeline/ }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Timeline" }),
      ).toBeInTheDocument(),
    );
  });
});

describe("stage dates in project settings", () => {
  it("sets and clears a stage's start and end", async () => {
    const { user, server } = renderApp("/projects/alpha/settings", {
      "PATCH /api/stages/:id": (req, p) => ({
        ...stage(p.id!, "alpha", "Beta", 1),
        ...(req.body as object),
      }),
    });
    const start = await screen.findByLabelText("Start date for Beta");
    await user.type(start, "2026-12-01");
    await user.tab();
    await waitFor(() =>
      expect(server.called("PATCH /api/stages/s-beta")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/stages/s-beta")[0]!.body).toEqual({
      startDate: "2026-12-01",
    });
  });

  it("refuses an end before the start", async () => {
    const dated = project({
      ...ALPHA,
      stages: [
        stage("s-beta", "alpha", "Beta", 0, {
          startDate: "2026-12-10",
          endDate: "2026-12-20",
        }),
      ],
    });
    const { user, server } = renderApp(
      "/projects/alpha/settings",
      { "PATCH /api/stages/:id": () => dated.stages[0] },
      bootstrap({ projects: [INBOX, dated] }),
    );
    const end = await screen.findByLabelText("End date for Beta");
    expect(end).toHaveValue("2026-12-20");
    await user.clear(end);
    await user.type(end, "2026-12-01");
    await user.tab();
    expect(
      await screen.findByText(/The end can't be before the start/),
    ).toBeInTheDocument();
    expect(server.called("PATCH /api/stages/:id")).toHaveLength(0);
    expect(end).toHaveValue("2026-12-20");

    // Clearing is fine.
    await user.clear(screen.getByLabelText("Start date for Beta"));
    await user.tab();
    await waitFor(() =>
      expect(server.called("PATCH /api/stages/s-beta")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/stages/s-beta")[0]!.body).toEqual({
      startDate: null,
    });
  });
});

describe("project cards", () => {
  it("show the current stage", async () => {
    renderApp(
      "/projects",
      {},
      bootstrap({
        projects: [INBOX, project({ ...ALPHA, currentStageId: "s-beta" })],
      }),
    );
    // The sidebar has a list of the same name.
    const cards = (
      await screen.findAllByRole("list", { name: "Projects" })
    ).find((l) => l.classList.contains("project-grid"))!;
    expect(within(cards).getByText("Current stage:")).toBeInTheDocument();
    expect(
      within(cards).getByTitle("The stage running today"),
    ).toHaveTextContent("Beta");
  });
});
