import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/render";
import { task } from "../../test/fixtures";

const TASKS = [
  task({
    id: "a",
    title: "Kickoff",
    projectId: "alpha",
    stageId: "s-pre",
    sortOrder: 0,
  }),
  task({
    id: "b",
    title: "Brief",
    projectId: "alpha",
    stageId: "s-pre",
    sortOrder: 1,
  }),
  task({
    id: "c",
    title: "Old done",
    projectId: "alpha",
    stageId: "s-pre",
    sortOrder: 2,
    status: "done",
  }),
  task({
    id: "d",
    title: "Playtest",
    projectId: "alpha",
    stageId: "s-beta",
    sortOrder: 0,
  }),
];

function setup() {
  return renderApp("/projects/alpha", {
    "GET /api/tasks": () => TASKS,
    "POST /api/tasks/:id/move": () => TASKS[0],
  });
}

async function openMenu(user: ReturnType<typeof setup>["user"], title: string) {
  await user.click(
    await screen.findByRole("button", { name: `More actions for "${title}"` }),
  );
  return screen.findByRole("menu");
}

describe("project list", () => {
  it("groups tasks by stage and hides done ones until asked", async () => {
    const { user } = setup();
    const pre = await screen.findByRole("list", {
      name: "Pre-production tasks",
    });
    expect(
      within(pre)
        .getAllByRole("listitem")
        .map((li) => li.getAttribute("aria-label")),
    ).toEqual(["Kickoff", "Brief"]);
    await user.click(screen.getByRole("button", { name: "Show done (1)" }));
    expect(within(pre).getByText("Old done")).toBeInTheDocument();
  });

  it("moves a task down with the keyboard alternative", async () => {
    const { user, server } = setup();
    const menu = await openMenu(user, "Kickoff");
    expect(
      within(menu).getByRole("menuitem", { name: "Move up" }),
    ).toBeDisabled();
    await user.click(within(menu).getByRole("menuitem", { name: "Move down" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/a/move")).toHaveLength(1),
    );
    // Among its siblings without itself [b, c], after "Brief".
    expect(server.called("POST /api/tasks/a/move")[0]!.body).toEqual({
      index: 1,
    });
  });

  it("moves a task up", async () => {
    const { user, server } = setup();
    const menu = await openMenu(user, "Brief");
    await user.click(within(menu).getByRole("menuitem", { name: "Move up" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/b/move")[0]?.body).toEqual({
        index: 0,
      }),
    );
  });

  it("moves a task to another stage from the menu", async () => {
    const { user, server } = setup();
    const menu = await openMenu(user, "Playtest");
    await user.click(
      within(menu).getByRole("menuitem", { name: "Move to Pre-production" }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/tasks/d/move")[0]?.body).toEqual({
        stageId: "s-pre",
      }),
    );
  });

  it("drops a dragged row into another stage, after the row it is over", async () => {
    const { server } = setup();
    const playtest = await screen.findByRole("listitem", { name: "Playtest" });
    const kickoff = screen.getByRole("listitem", { name: "Kickoff" });
    const dataTransfer = {
      setData: () => {},
      getData: () => "",
      types: [] as string[],
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(playtest, { dataTransfer });
    // jsdom has no layout or pointer position: this reads as the lower half,
    // so the task lands after "Kickoff", before "Brief".
    fireEvent.dragOver(kickoff, { dataTransfer });
    fireEvent.drop(kickoff, { dataTransfer });
    await waitFor(() =>
      expect(server.called("POST /api/tasks/d/move")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/d/move")[0]!.body).toEqual({
      projectId: "alpha",
      stageId: "s-pre",
      index: 1,
    });
  });
});
