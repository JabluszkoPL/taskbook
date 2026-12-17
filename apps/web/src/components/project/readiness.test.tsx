import { screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/render";
import {
  ALPHA,
  bootstrap,
  detail,
  INBOX,
  project,
  readiness,
  task,
} from "../../test/fixtures";

const LATE = task({
  id: "late",
  title: "Fix crash",
  projectId: "alpha",
  stageId: "s-pre",
  dueDate: "2026-12-12",
});
const KICKOFF = task({
  id: "kick",
  title: "Kickoff",
  projectId: "alpha",
  stageId: "s-pre",
  dueDate: "2026-12-01",
  status: "done",
});

const WITH_READINESS = project({
  ...ALPHA,
  readiness: [
    readiness("s-pre", {
      done: 1,
      open: 1,
      total: 2,
      percent: 50,
      end: "2026-12-12",
      warnings: [
        {
          kind: "ended",
          days: 2,
          tasks: [{ id: "late", title: "Fix crash", dueDate: "2026-12-12" }],
        },
      ],
    }),
    readiness("s-beta"),
  ],
});

function setup(path: string) {
  return renderApp(
    path,
    {
      "GET /api/tasks": () => [LATE, KICKOFF],
      "GET /api/tasks/:id": () => detail(LATE),
    },
    bootstrap({ projects: [INBOX, WITH_READINESS] }),
  );
}

describe("stage readiness", () => {
  it("shows a bar with the percent in the list's stage header", async () => {
    setup("/projects/alpha");
    const bar = await screen.findByRole("progressbar", {
      name: "Pre-production readiness",
    });
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    expect(bar).toHaveAttribute("aria-valuetext", "50%, 1 of 2 done");
    // Nothing to count: no bar.
    expect(
      screen.queryByRole("progressbar", { name: "Beta readiness" }),
    ).not.toBeInTheDocument();
  });

  it("lists a warning's tasks and opens one", async () => {
    const { user, server } = setup("/projects/alpha");
    const warn = await screen.findByRole("button", {
      name: "Pre-production: Ended 2 days ago, 1 open. Show the tasks",
    });
    expect(warn).toHaveTextContent("Ended 2 days ago, 1 open");
    expect(warn).toHaveClass("badge-danger");
    await user.click(warn);
    const menu = await screen.findByRole("menu");
    await user.click(
      within(menu).getByRole("menuitem", { name: "Fix crash · 2 days ago" }),
    );
    await waitFor(() =>
      expect(server.called("GET /api/tasks/late").length).toBeGreaterThan(0),
    );
  });

  it("shows the bar and warnings on stage columns of the board", async () => {
    setup("/projects/alpha/board");
    const col = await screen.findByRole("listitem", {
      name: /^Pre-production, /,
    });
    expect(
      within(col).getByRole("progressbar", {
        name: "Pre-production readiness",
      }),
    ).toHaveAttribute("aria-valuenow", "50");
    expect(
      within(col).getByRole("button", { name: /Ended 2 days ago/ }),
    ).toBeInTheDocument();
  });

  it("shows the bar in the project's stage settings", async () => {
    setup("/projects/alpha/settings");
    expect(
      await screen.findByRole("progressbar", {
        name: "Pre-production readiness",
      }),
    ).toHaveAttribute("aria-valuenow", "50");
  });
});
