/**
 * The done sound through the whole app: every way of marking a task done
 * here plays one, reopening and completions made elsewhere (another window,
 * the AI assistant over MCP) play none, and the setting silences it. The
 * audio layer is replaced: jsdom has no Web Audio.
 */
import { act, screen, waitFor, within } from "@testing-library/react";
import type { AgendaView, ChangeEvent } from "@taskbook/contracts";
import { DEFAULT_SETTINGS, type Settings } from "@taskbook/core";
import { bootstrap, detail, task, TODAY } from "../test/fixtures";
import { renderApp } from "../test/render";
import type { Handler } from "../test/server";
import type { MockInstance } from "vitest";
import { DONE_SOUNDS } from "./celebrationSound";
import { doneSound } from "./doneSound";
import { dispatchLiveEvent } from "./live";

let played: MockInstance<typeof doneSound.play>;

beforeEach(() => {
  played = vi.spyOn(doneSound, "play").mockImplementation(() => {});
});

afterEach(() => played.mockRestore());

const INVOICE = task({ id: "t1", title: "Send the invoice", dueDate: TODAY });
const REPORT = task({ id: "t2", title: "File the report", dueDate: TODAY });

function settings(sound: boolean): Settings {
  const s = structuredClone(DEFAULT_SETTINGS);
  s.doneTasks.sound = sound;
  return s;
}

function agenda(dueToday: ReturnType<typeof task>[]): AgendaView {
  return {
    today: TODAY,
    overdue: [],
    dueToday,
    upcoming: [],
    waiting: [],
    days: 7,
  };
}

/**
 * A host with two tasks due today. A done task leaves the agenda, as on the
 * real host (the row stays, checked, for its countdown); reopening brings
 * it back.
 */
function routes(over: Record<string, Handler> = {}): Record<string, Handler> {
  const done = new Set<string>();
  const byId = (id: string | undefined) =>
    id === REPORT.id ? REPORT : INVOICE;
  return {
    "GET /api/agenda": () =>
      agenda([INVOICE, REPORT].filter((t) => !done.has(t.id))),
    "POST /api/tasks/:id/complete": (_req, p) => {
      done.add(p.id!);
      return { ...byId(p.id), status: "done" };
    },
    "POST /api/tasks/:id/reopen": (_req, p) => {
      done.delete(p.id!);
      return byId(p.id);
    },
    ...over,
  };
}

function today(sound = true, over: Record<string, Handler> = {}) {
  return renderApp("/", routes(over), bootstrap({ settings: settings(sound) }));
}

const checkbox = (title: string) =>
  screen.findByRole("checkbox", { name: `Mark "${title}" done` });

describe("the done sound", () => {
  it("plays once for the checkbox, and not again on reopen", async () => {
    const { user, server } = today();
    await user.click(await checkbox("Send the invoice"));
    expect(played).toHaveBeenCalledTimes(1);
    expect(DONE_SOUNDS).toContain(played.mock.calls[0]![0]);

    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Reopen "Send the invoice"',
      }),
    );
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/reopen")).toHaveLength(1),
    );
    expect(played).toHaveBeenCalledTimes(1);
  });

  it("never plays the same sound twice in a row", async () => {
    const { user } = today();
    await user.click(await checkbox("Send the invoice"));
    await user.click(await checkbox("File the report"));
    expect(played).toHaveBeenCalledTimes(2);
    expect(played.mock.calls[1]![0]).not.toBe(played.mock.calls[0]![0]);
  });

  it("plays for X on the focused row", async () => {
    const { user, server } = today();
    const row = await screen.findByRole("listitem", {
      name: "Send the invoice",
    });
    act(() => row.focus());
    await user.keyboard("x");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/complete")).toHaveLength(1),
    );
    expect(played).toHaveBeenCalledTimes(1);
  });

  it("plays for the row menu's Set done", async () => {
    const { user, server } = today(true, {
      "PATCH /api/tasks/:id": (req) => ({
        ...INVOICE,
        ...(req.body as object),
      }),
    });
    await user.click(
      await screen.findByRole("button", {
        name: 'More actions for "Send the invoice"',
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Set done" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        status: "done",
      }),
    );
    expect(played).toHaveBeenCalledTimes(1);
  });

  it("plays once for a bulk Done of several tasks", async () => {
    const { user, server } = today(true, {
      "POST /api/tasks/bulk": (req) => ({
        ids: (req.body as { ids: string[] }).ids,
      }),
    });
    await screen.findByText("Send the invoice");
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("Send the invoice"));
    await user.click(screen.getByText("File the report"));
    await user.keyboard("{/Meta}");
    const bar = await screen.findByRole("region", { name: "Bulk actions" });
    await user.click(
      within(bar).getByRole("button", { name: "Set status of selected" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Done" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/bulk")).toHaveLength(1),
    );
    expect(played).toHaveBeenCalledTimes(1);
  });

  it("plays for the task panel's Status, but not for another status", async () => {
    const { user, server } = renderApp(
      "/?task=t1",
      {
        "GET /api/tasks/:id": () => detail(INVOICE),
        "PATCH /api/tasks/:id": (req) => ({
          ...INVOICE,
          ...(req.body as object),
        }),
      },
      bootstrap({ settings: settings(true) }),
    );
    const status = await screen.findByLabelText("Status");
    await user.selectOptions(status, "waiting");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1),
    );
    expect(played).not.toHaveBeenCalled();
    await user.selectOptions(status, "done");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(2),
    );
    expect(played).toHaveBeenCalledTimes(1);
  });

  it("stays silent with the setting off", async () => {
    const { user, server } = today(false);
    await user.click(await checkbox("Send the invoice"));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/complete")).toHaveLength(1),
    );
    expect(played).not.toHaveBeenCalled();
  });

  it("stays silent for the AI assistant's and another window's completions", async () => {
    today();
    await checkbox("Send the invoice");
    const event = (actor: ChangeEvent["actor"]): ChangeEvent => ({
      type: "change",
      actor,
      entities: ["history", "tasks"],
      taskIds: [INVOICE.id],
      projectIds: [],
      completed: [{ ...INVOICE, status: "done" }],
      at: "",
    });
    act(() => dispatchLiveEvent(event("mcp")));
    act(() => dispatchLiveEvent({ ...event("user"), completed: undefined }));
    // Toasts and the refetch went by; no sound among them.
    expect(await screen.findByText(/AI assistant|assistant/i)).toBeVisible();
    expect(played).not.toHaveBeenCalled();
  });
});

describe("the done sound in Mini Today", () => {
  function mini(sound: boolean) {
    return renderApp(
      "/mini",
      {
        ...routes(),
        "POST /api/tasks/:id/open": () => undefined,
      },
      bootstrap({ settings: settings(sound) }),
    );
  }

  it("plays for the checkbox", async () => {
    const { user } = mini(true);
    await user.click(await checkbox("Send the invoice"));
    expect(played).toHaveBeenCalledTimes(1);
  });

  it("respects the setting", async () => {
    const { user, server } = mini(false);
    await user.click(await checkbox("Send the invoice"));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/complete")).toHaveLength(1),
    );
    expect(played).not.toHaveBeenCalled();
  });
});

describe("Settings -> General -> Done tasks: Sound", () => {
  it("is on by default, turns off, and Play tries one either way", async () => {
    const { user, server } = renderApp("/settings/general", {
      "PATCH /api/settings": () => settings(false),
    });
    const sound = await screen.findByRole("checkbox", { name: "Sound" });
    expect(sound).toBeChecked();
    await user.click(sound);
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")[0]?.body).toEqual({
        doneTasks: { sound: false },
      }),
    );
    await user.click(screen.getByRole("button", { name: "Play a done sound" }));
    expect(played).toHaveBeenCalledTimes(1);
  });
});
