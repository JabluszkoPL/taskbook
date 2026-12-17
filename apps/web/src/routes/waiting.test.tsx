import { act, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../test/render";
import { detail, JESS, MAYA, task, TODAY } from "../test/fixtures";

const SINCE = "2026-12-11T09:00:00.000Z"; // three days before TODAY
const BUILD = task({
  id: "t-build",
  title: "Get the build",
  status: "waiting",
  waitingOn: MAYA.id,
  waitingSince: SINCE,
  personIds: [MAYA.id],
  dueDate: TODAY,
  draft: "Hi Maya, any news on the build?",
});
const DECK = task({
  id: "t-deck",
  title: "Deck review",
  status: "waiting",
  waitingOn: JESS.id,
  waitingSince: SINCE,
  personIds: [JESS.id],
  dueDate: "2026-12-18",
});
const VENDOR = task({
  id: "t-vendor",
  title: "Vendor quote",
  status: "waiting",
  waitingSince: SINCE,
  dueDate: "2026-12-10",
});
const SPECS = task({
  id: "t-specs",
  title: "Specs from Maya",
  status: "waiting",
  waitingOn: MAYA.id,
  waitingSince: TODAY + "T08:00:00.000Z",
  personIds: [MAYA.id],
  dueDate: "2026-12-20",
});

function today() {
  return renderApp("/", {
    "GET /api/agenda": () => ({
      today: TODAY,
      overdue: [VENDOR],
      dueToday: [BUILD],
      upcoming: [],
      waiting: [VENDOR, BUILD, DECK, SPECS],
      days: 7,
    }),
    "POST /api/tasks/:id/nudge": () => ({
      ...BUILD,
      dueDate: "2026-12-16",
      commentCount: 1,
    }),
  });
}

describe("waiting on someone, on Today", () => {
  it("groups the Waiting section by person, nobody named last", async () => {
    today();
    const section = await screen.findByRole("region", { name: "Waiting" });
    const lists = within(section).getAllByRole("list");
    expect(lists.map((l) => l.getAttribute("aria-label"))).toEqual([
      "Waiting on Jess",
      "Waiting on Maya",
      "Waiting on no one named",
    ]);
    expect(
      within(lists[1]!)
        .getAllByRole("listitem")
        .map((li) => li.getAttribute("aria-label")),
    ).toEqual(["Get the build", "Specs from Maya"]);
    expect(within(section).getByRole("link", { name: "Maya" })).toHaveAttribute(
      "href",
      "/people/p-maya",
    );
  });

  it("shows who and for how long on the row", async () => {
    today();
    const section = await screen.findByRole("region", { name: "Waiting" });
    const row = within(section).getByRole("listitem", {
      name: "Get the build",
    });
    expect(within(row).getByText(/Waiting on Maya/)).toHaveTextContent(
      "Waiting on Maya· 3d",
    );
    const specs = within(section).getByRole("listitem", {
      name: "Specs from Maya",
    });
    expect(within(specs).getByText("· today")).toBeInTheDocument();
  });

  it("offers Nudge only once the follow-up date has come", async () => {
    today();
    const section = await screen.findByRole("region", { name: "Waiting" });
    expect(
      within(section).getByRole("button", {
        name: 'Nudge about "Get the build"',
      }),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("button", {
        name: 'Nudge about "Vendor quote"',
      }),
    ).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", {
        name: 'Nudge about "Deck review"',
      }),
    ).toBeNull();
  });

  it("nudges from the keyboard: copies the draft, then the host notes it", async () => {
    const { user, server } = today();
    const section = await screen.findByRole("region", { name: "Waiting" });
    act(() =>
      within(section)
        .getByRole("button", { name: 'Nudge about "Get the build"' })
        .focus(),
    );
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-build/nudge")).toHaveLength(1),
    );
    expect(await navigator.clipboard.readText()).toBe(
      "Hi Maya, any news on the build?",
    );
    expect(
      await screen.findByText("Nudged. Follow up 16 Dec"),
    ).toBeInTheDocument();
  });

  it("nudges from the row menu too, without a draft to copy", async () => {
    const { user, server } = today();
    const section = await screen.findByRole("region", { name: "Waiting" });
    await navigator.clipboard.writeText("untouched");
    await user.click(
      within(section).getByRole("button", {
        name: 'More actions for "Vendor quote"',
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Nudge" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t-vendor/nudge")).toHaveLength(1),
    );
    expect(await navigator.clipboard.readText()).toBe("untouched");
  });
});

describe("waiting on, in the task panel", () => {
  const T = task({ id: "t1", title: "Ask for the logo", dueDate: TODAY });

  it("picks the person with the @ autocomplete", async () => {
    const { user, server } = renderApp("/?task=t1", {
      "GET /api/tasks/:id": () => detail(T),
      "PATCH /api/tasks/:id": (req) => ({ ...T, ...(req.body as object) }),
    });
    const input = await screen.findByRole("combobox", { name: "Waiting on" });
    await user.type(input, "ma");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t1")[0]!.body).toEqual({
      waitingOn: MAYA.id,
    });
  });

  it("creates a new person to wait on", async () => {
    const { user, server } = renderApp("/?task=t1", {
      "GET /api/tasks/:id": () => detail(T),
      "POST /api/people": () => ({
        status: 201,
        body: { ...MAYA, id: "p-ola", name: "Ola", handle: "ola" },
      }),
      "PATCH /api/tasks/:id": (req) => ({ ...T, ...(req.body as object) }),
    });
    const input = await screen.findByRole("combobox", { name: "Waiting on" });
    await user.type(input, "ola{Enter}");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1),
    );
    expect(server.called("POST /api/people")[0]!.body).toEqual({
      name: "Ola",
      handle: "ola",
    });
    expect(server.called("PATCH /api/tasks/t1")[0]!.body).toEqual({
      waitingOn: "p-ola",
    });
  });

  it("shows who and how long, and stops waiting on them", async () => {
    const { user, server } = renderApp("/?task=t-build", {
      "GET /api/tasks/:id": () => detail(BUILD, { people: [MAYA] }),
      "PATCH /api/tasks/:id": (req) => ({ ...BUILD, ...(req.body as object) }),
    });
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    expect(
      await within(panel).findByText("Waiting for 3 days"),
    ).toBeInTheDocument();
    await user.click(
      within(panel).getByRole("button", { name: "Stop waiting on Maya" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t-build")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t-build")[0]!.body).toEqual({
      waitingOn: null,
    });
  });
});

describe("waiting on, on the person page", () => {
  it("lists what waits on them", async () => {
    renderApp("/people/p-maya", {
      "GET /api/people/:id": () => ({
        person: MAYA,
        openTasks: [BUILD],
        waitingOn: [BUILD],
      }),
    });
    const list = await screen.findByRole("list", { name: "Waiting on Maya" });
    expect(within(list).getByText("Get the build")).toBeInTheDocument();
  });
});
