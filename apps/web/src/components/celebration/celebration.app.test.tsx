/**
 * The milestone celebration through the whole app: every way of marking
 * tasks done that should start one, the ways a count can jump that must
 * not, a Settings preview giving way to an earned one, and the real sound
 * module against a stand-in AudioContext (the host test next door replaces
 * that module instead).
 */
import { act, screen, waitFor, within } from "@testing-library/react";
import {
  DEFAULT_SETTINGS,
  type CelebrationSettings,
  type Settings,
} from "@taskbook/core";
import { celebrate } from "../../lib/celebrate";
import { dispatchLiveEvent } from "../../lib/live";
import {
  ALPHA,
  bootstrap,
  detail,
  INBOX,
  project,
  task,
  TODAY,
} from "../../test/fixtures";
import { renderApp } from "../../test/render";
import type { FakeServer, Handler } from "../../test/server";
import { SAFETY_MS } from "./CelebrationHost";
import { SCENES } from "./scenes";

/** A project only a later bootstrap has: proof that it arrived. */
const LATER = project({ id: "later", name: "Arrived later" });

const QUIET: CelebrationSettings = {
  enabled: true,
  every: 5,
  sound: false,
  volume: "medium",
};

const banner = () => document.querySelector(".celebration-banner");
const banners = () => document.querySelectorAll(".celebration-banner");

/**
 * A host whose count of tasks done today starts at `from`; `set` moves it,
 * as a route handler or the test does. LATER shows once it has moved.
 */
function counting(
  from: number,
  celebrations: Partial<CelebrationSettings>,
  doneSound = true,
) {
  let count = from;
  const settings = {
    ...structuredClone(DEFAULT_SETTINGS),
    // These tests walk the day from 4 to the 5th: every 5, not the default.
    celebrations: {
      ...DEFAULT_SETTINGS.celebrations,
      every: 5,
      ...celebrations,
    },
    doneTasks: { ...DEFAULT_SETTINGS.doneTasks, sound: doneSound },
  };
  const routes: Record<string, Handler> = {
    "GET /api/bootstrap": () =>
      bootstrap({
        doneToday: count,
        settings,
        projects: count === from ? [INBOX, ALPHA] : [INBOX, ALPHA, LATER],
      }),
  };
  return { routes, set: (n: number) => (count = n) };
}

function agenda(dueToday: ReturnType<typeof task>[]): Handler {
  return () => ({
    today: TODAY,
    overdue: [],
    dueToday,
    upcoming: [],
    waiting: [],
    days: 7,
  });
}

/** Someone else changed tasks: the page refetches its bootstrap. */
function changeElsewhere(): void {
  act(() =>
    dispatchLiveEvent({
      type: "change",
      actor: "mcp",
      entities: ["tasks"],
      taskIds: [],
      projectIds: [],
      at: "",
    }),
  );
}

/** The same, and wait until the page has the new bootstrap answer. */
async function refetched(server: FakeServer): Promise<void> {
  const before = server.called("GET /api/bootstrap").length;
  changeElsewhere();
  await waitFor(() =>
    expect(server.called("GET /api/bootstrap").length).toBeGreaterThan(before),
  );
  // Let the answer reach the page and its effects.
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}

const arrivedLater = () => screen.findByRole("link", { name: /Arrived later/ });

/**
 * A stand-in for Web Audio that only counts: contexts made and sources
 * started. Every node answers any method and has any parameter.
 */
function stubAudio() {
  const heard = { contexts: 0, started: 0 };
  const param = (): object => {
    const p = {
      value: 0,
      setValueAtTime: () => p,
      linearRampToValueAtTime: () => p,
      exponentialRampToValueAtTime: () => p,
      setTargetAtTime: () => p,
    };
    return p;
  };
  const quiet = new Set(["connect", "disconnect", "stop", "setPeriodicWave"]);
  const node = (): object =>
    new Proxy<Record<string, unknown>>(
      {},
      {
        get(own, key) {
          if (typeof key !== "string" || key === "then") return undefined;
          if (key in own) return own[key];
          if (key === "start") return () => void (heard.started += 1);
          if (quiet.has(key)) return () => undefined;
          return param();
        },
        set(own, key, value) {
          if (typeof key === "string") own[key] = value;
          return true;
        },
      },
    );
  class StubAudioContext {
    state = "running";
    currentTime = 0;
    sampleRate = 8000;
    destination = node();
    createGain = node;
    createOscillator = node;
    createBufferSource = node;
    createBiquadFilter = node;
    createDelay = node;
    createConvolver = node;
    createDynamicsCompressor = node;
    constructor() {
      heard.contexts += 1;
    }
    createPeriodicWave(): object {
      return {};
    }
    createBuffer(_channels: number, length: number): object {
      return { getChannelData: () => new Float32Array(length) };
    }
    resume(): Promise<void> {
      return Promise.resolve();
    }
    suspend(): Promise<void> {
      return Promise.resolve();
    }
    close(): Promise<void> {
      this.state = "closed";
      return Promise.resolve();
    }
  }
  vi.stubGlobal("AudioContext", StubAudioContext);
  return heard;
}

describe("celebration: marking tasks done", () => {
  const FIFTH = task({ id: "t5", title: "Send the invoice", dueDate: TODAY });

  /** Today with one open task and four already done today. */
  function fourDone(celebrations: Partial<CelebrationSettings> = {}) {
    const host = counting(4, celebrations);
    const app = renderApp("/", {
      ...host.routes,
      "GET /api/agenda": agenda([FIFTH]),
      "POST /api/tasks/:id/complete": () => {
        host.set(5);
        return { ...FIFTH, status: "done" };
      },
    });
    return { ...app, host };
  }

  const tick = (user: ReturnType<typeof fourDone>["user"]) =>
    screen
      .findByRole("checkbox", { name: 'Mark "Send the invoice" done' })
      .then((box) => user.click(box));

  it("shows the banner for the 5th task ticked on Today, then clears", async () => {
    const { user, server } = fourDone();
    await tick(user);
    expect(await screen.findByText("5 tasks done today")).toBeInTheDocument();
    // 14 December, milestone 5: (14 + 1) % 4 is the fireworks.
    expect(banner()).toHaveAttribute("data-variant", "fireworks");
    expect(screen.getByText("On fire!")).toHaveClass("celebration-headline");
    expect(screen.getByText("Nice")).toHaveClass("celebration-tier");
    expect(document.querySelector("canvas.celebration-canvas")).not.toBeNull();
    expect(celebrate.current()).toMatchObject({ count: 5, preview: false });

    act(() => celebrate.stop());
    expect(banner()).toBeNull();
    expect(document.querySelector("canvas")).toBeNull();
    // The count is known now: hearing it again starts nothing.
    await refetched(server);
    expect(celebrate.current()).toBeNull();
    expect(banner()).toBeNull();
  });

  it("celebrates once when a bulk Done crosses 5", async () => {
    const tasks = ["One", "Two", "Three"].map((title, i) =>
      task({ id: `t${i}`, title, dueDate: TODAY, sortOrder: i }),
    );
    const host = counting(3, {});
    const { user, server } = renderApp("/", {
      ...host.routes,
      "GET /api/agenda": agenda(tasks),
      "POST /api/tasks/bulk": (req) => {
        host.set(6);
        return { ids: (req.body as { ids: string[] }).ids };
      },
    });
    await screen.findByText("One");
    await user.keyboard("{Meta>}");
    await user.click(screen.getByText("One"));
    await user.keyboard("{/Meta}{Shift>}");
    await user.click(screen.getByText("Three"));
    await user.keyboard("{/Shift}");
    const bar = await screen.findByRole("region", { name: "Bulk actions" });
    await user.click(
      within(bar).getByRole("button", { name: "Set status of selected" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Done" }));

    // The real count, not the multiple it passed.
    expect(await screen.findByText("6 tasks done today")).toBeInTheDocument();
    expect(server.called("POST /api/tasks/bulk")[0]!.body).toEqual({
      ids: ["t0", "t1", "t2"],
      action: "status",
      status: "done",
    });
    expect(banners()).toHaveLength(1);
    expect(banner()).toHaveAttribute("data-variant", "fireworks");
    const first = celebrate.current()!;

    // Later answers with the same count neither restart nor repeat it.
    await refetched(server);
    expect(celebrate.current()).toBe(first);
    expect(banners()).toHaveLength(1);
    act(() => celebrate.finish(first.id));
    await refetched(server);
    expect(celebrate.current()).toBeNull();
    expect(banner()).toBeNull();
  });

  it("celebrates when the task panel's Status is set to Done", async () => {
    const T = task({ id: "t1", title: "Send the retro form" });
    const host = counting(9, {});
    const { user, server } = renderApp("/?task=t1", {
      ...host.routes,
      "GET /api/tasks/:id": () => detail(T),
      "PATCH /api/tasks/:id": (req) => {
        host.set(10);
        return { ...T, ...(req.body as object) };
      },
    });
    await user.selectOptions(await screen.findByLabelText("Status"), "done");
    expect(await screen.findByText("10 tasks done today")).toBeInTheDocument();
    expect(server.called("PATCH /api/tasks/t1")[0]!.body).toEqual({
      status: "done",
    });
    // 14 December, milestone 10: (14 + 2) % 4 is the cannons.
    expect(banner()).toHaveAttribute("data-variant", "cannons");
    expect(screen.getByText("Great")).toHaveClass("celebration-tier");
  });

  it("does not celebrate another edit in the panel while the count moves", async () => {
    const T = task({ id: "t1", title: "Send the retro form" });
    const host = counting(4, {});
    const { user } = renderApp("/?task=t1", {
      ...host.routes,
      "GET /api/tasks/:id": () => detail(T),
      "PATCH /api/tasks/:id": (req) => {
        // Someone else finished a task at the same moment.
        host.set(5);
        return { ...T, ...(req.body as object) };
      },
    });
    await user.selectOptions(await screen.findByLabelText("Status"), "waiting");
    await arrivedLater();
    expect(banner()).toBeNull();
  });
});

describe("celebration: an AI assistant marking tasks done (MCP)", () => {
  const FIFTH = task({ id: "t5", title: "Send the invoice", dueDate: TODAY });

  /** The host's event for an MCP completion, naming the task done. */
  function doneByAssistant(t: ReturnType<typeof task>): void {
    act(() =>
      dispatchLiveEvent({
        type: "change",
        actor: "mcp",
        entities: ["history", "tasks"],
        taskIds: [t.id],
        projectIds: [],
        completed: [{ ...t, status: "done" }],
        at: "",
      }),
    );
  }

  it("shows it like a click: the row stays checked, a toast, the 5th celebrates", async () => {
    const host = counting(4, {});
    let open = [FIFTH];
    renderApp("/", {
      ...host.routes,
      "GET /api/agenda": (req, params) => agenda(open)(req, params),
    });
    await screen.findByRole("checkbox", {
      name: 'Mark "Send the invoice" done',
    });

    // The host has it done (and off the agenda) before the event goes out.
    host.set(5);
    open = [];
    doneByAssistant(FIFTH);

    expect(
      await screen.findByText('Done by your AI assistant: "Send the invoice"'),
    ).toBeInTheDocument();
    expect(await screen.findByText("5 tasks done today")).toBeInTheDocument();
    expect(celebrate.current()).toMatchObject({ count: 5, preview: false });
    // The row stayed after the refetch, now checked, counting down.
    const box = await screen.findByRole("checkbox", {
      name: 'Reopen "Send the invoice"',
    });
    expect(box).toHaveAttribute("aria-checked", "true");
  });

  it("does not celebrate when the count crosses nothing", async () => {
    const host = counting(1, {});
    renderApp("/", {
      ...host.routes,
      "GET /api/agenda": agenda([FIFTH]),
    });
    await screen.findByText("Send the invoice");
    host.set(2);
    doneByAssistant(FIFTH);
    expect(
      await screen.findByText('Done by your AI assistant: "Send the invoice"'),
    ).toBeInTheDocument();
    await arrivedLater();
    expect(banner()).toBeNull();
  });
});

describe("celebration: counts that jump by themselves", () => {
  const FIFTH = task({ id: "t5", title: "Send the invoice", dueDate: TODAY });

  it("forgets a completion the host refused", async () => {
    const host = counting(4, {});
    const { user, server } = renderApp("/", {
      ...host.routes,
      "GET /api/agenda": agenda([FIFTH]),
      "POST /api/tasks/:id/complete": () => ({
        status: 500,
        body: { error: { code: "internal", message: "The host said no." } },
      }),
    });
    await user.click(
      await screen.findByRole("checkbox", {
        name: 'Mark "Send the invoice" done',
      }),
    );
    expect(await screen.findByText("The host said no.")).toBeInTheDocument();
    expect(server.called("POST /api/tasks/t5/complete")).toHaveLength(1);

    // Seconds later the MCP finishes a task: the 5th, but not this window's.
    host.set(5);
    changeElsewhere();
    await arrivedLater();
    expect(banner()).toBeNull();
    expect(celebrate.current()).toBeNull();
  });

  it("stays quiet when a restored backup brings a higher count", async () => {
    const host = counting(2, {});
    const { user, server } = renderApp("/settings/backup", {
      ...host.routes,
      "GET /api/backup/snapshots": () => [],
      "POST /api/backup/restore": () => {
        host.set(12);
        return { ok: true };
      },
    });
    const backup = {
      format: "taskbook-backup",
      version: 1,
      exportedAt: "2026-12-14T09:00:00.000Z",
      appVersion: "0.1.0",
      schemaVersion: 1,
      data: {
        projects: [],
        stages: [],
        tasks: [],
        people: [],
        taskPeople: [],
        attachments: [],
        comments: [],
        history: [],
        templates: [],
        notifications: [],
        settings: {},
      },
    };
    const file = new File([JSON.stringify(backup)], "backup.json", {
      type: "application/json",
    });
    // jsdom's File has no text() of its own in every version.
    Object.defineProperty(file, "text", {
      value: () => Promise.resolve(JSON.stringify(backup)),
    });
    await user.upload(await screen.findByLabelText("Backup file"), file);
    await user.click(
      await screen.findByRole("button", { name: "Restore this backup" }),
    );
    const sure = await screen.findByRole("dialog", {
      name: "Replace all data?",
    });
    await user.click(within(sure).getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("Backup restored")).toBeInTheDocument();
    expect(server.called("POST /api/backup/restore")).toHaveLength(1);
    await arrivedLater();
    expect(banner()).toBeNull();
    expect(celebrate.current()).toBeNull();
  });
});

describe("celebration: an earned one and the Settings previews", () => {
  const FIFTH = task({ id: "t5", title: "Send the invoice", dueDate: TODAY });

  function fourDone(path: string) {
    const host = counting(4, {});
    return renderApp(path, {
      ...host.routes,
      "GET /api/agenda": agenda([FIFTH]),
      "POST /api/tasks/:id/complete": () => {
        host.set(5);
        return { ...FIFTH, status: "done" };
      },
    });
  }

  const tick = (user: ReturnType<typeof fourDone>["user"]) =>
    screen
      .findByRole("checkbox", { name: 'Mark "Send the invoice" done' })
      .then((box) => user.click(box));

  it("replaces a playing preview, and ends the rest of Play all", async () => {
    const { user } = fourDone("/");
    await screen.findByRole("heading", { name: "Today" });
    act(() => celebrate.previewAll(QUIET));
    const first = celebrate.current()!;
    // The second preview is up: its count is made up.
    act(() => celebrate.finish(first.id));
    expect(screen.getByText("10 tasks done today")).toBeInTheDocument();

    await tick(user);
    // The real count, in the day's own variant, and nothing else.
    expect(await screen.findByText("5 tasks done today")).toBeInTheDocument();
    expect(banners()).toHaveLength(1);
    expect(banner()).toHaveAttribute("data-variant", "fireworks");
    expect(screen.queryByText("10 tasks done today")).toBeNull();
    const earned = celebrate.current()!;
    expect(earned).toMatchObject({ count: 5, preview: false });

    // No preview comes back after it.
    act(() => celebrate.finish(earned.id));
    expect(celebrate.current()).toBeNull();
    expect(banner()).toBeNull();
  });

  it("does not let Play all follow the user from Settings to Today", async () => {
    const { user } = fourDone("/settings/celebrations");
    await user.click(await screen.findByRole("button", { name: "Play all" }));
    expect(banner()).toHaveAttribute("data-variant", "cannons");

    await user.click(screen.getByRole("link", { name: /^Today/ }));
    const box = await screen.findByRole("checkbox", {
      name: 'Mark "Send the invoice" done',
    });
    // The previews stayed behind with their Stop button.
    expect(celebrate.current()).toBeNull();
    expect(banner()).toBeNull();

    await user.click(box);
    expect(await screen.findByText("5 tasks done today")).toBeInTheDocument();
    expect(celebrate.current()).toMatchObject({ count: 5, preview: false });
    act(() => celebrate.finish(celebrate.current()!.id));
    expect(celebrate.current()).toBeNull();
  });
});

describe("celebration: the scene's own clock", () => {
  it("ends by itself when the scene has played", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    vi.useRealTimers();
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
    act(() => celebrate.preview("cannons", QUIET));
    expect(banner()).toHaveAttribute("data-variant", "cannons");
    const length = SCENES.cannons.durationMs;
    act(() => {
      vi.advanceTimersByTime(length - 100);
    });
    expect(banner()).not.toBeNull();
    // The frame loop ends it, before the host's safety timer would.
    act(() => {
      vi.advanceTimersByTime(100 + SAFETY_MS / 2);
    });
    expect(banner()).toBeNull();
    expect(celebrate.current()).toBeNull();
  });
});

describe("celebration: sound", () => {
  const FIFTH = task({ id: "t5", title: "Send the invoice", dueDate: TODAY });

  function fourDone(
    celebrations: Partial<CelebrationSettings>,
    doneSound = true,
  ) {
    const host = counting(4, celebrations, doneSound);
    return renderApp("/", {
      ...host.routes,
      "GET /api/agenda": agenda([FIFTH]),
      "POST /api/tasks/:id/complete": () => {
        host.set(5);
        return { ...FIFTH, status: "done" };
      },
    });
  }

  const tick = (user: ReturnType<typeof fourDone>["user"]) =>
    screen
      .findByRole("checkbox", { name: 'Mark "Send the invoice" done' })
      .then((box) => user.click(box));

  it("asks for no audio while Sound is off", async () => {
    const heard = stubAudio();
    // The done sound has a setting of its own (lib/doneSound.app.test.tsx).
    const { user } = fourDone({ sound: false }, false);
    await tick(user);
    await screen.findByText("5 tasks done today");
    expect(heard).toEqual({ contexts: 0, started: 0 });
    // A preview with the same setting is silent too.
    act(() => celebrate.preview("stage", QUIET));
    expect(banner()).toHaveAttribute("data-variant", "stage");
    expect(heard).toEqual({ contexts: 0, started: 0 });
  });

  it("plays the variant's sound when Sound is on", async () => {
    const heard = stubAudio();
    const { user } = fourDone({ sound: true, volume: "low" });
    await tick(user);
    await screen.findByText("5 tasks done today");
    expect(heard.contexts).toBe(1);
    expect(heard.started).toBeGreaterThan(0);
    // The next one reuses the context.
    const before = heard.started;
    act(() => celebrate.preview("loot", { ...QUIET, sound: true }));
    expect(heard.contexts).toBe(1);
    expect(heard.started).toBeGreaterThan(before);
  });

  it("celebrates without sound where there is no Web Audio", async () => {
    const { user } = fourDone({ sound: true });
    await tick(user);
    expect(await screen.findByText("5 tasks done today")).toBeInTheDocument();
  });

  it("starts no more audio once Sound is turned off during Play all", async () => {
    const heard = stubAudio();
    let settings: Settings = {
      ...structuredClone(DEFAULT_SETTINGS),
      celebrations: { enabled: true, every: 5, sound: true, volume: "medium" },
    };
    const { user } = renderApp("/settings/celebrations", {
      "GET /api/bootstrap": () => bootstrap({ settings }),
      "PATCH /api/settings": (req) => {
        const body = req.body as { celebrations: Partial<CelebrationSettings> };
        settings = {
          ...settings,
          celebrations: { ...settings.celebrations, ...body.celebrations },
        };
        return settings;
      },
    });
    await user.click(await screen.findByRole("button", { name: "Play all" }));
    const first = celebrate.current()!;
    const afterFirst = heard.started;
    expect(afterFirst).toBeGreaterThan(0);

    const sound = screen.getByRole("checkbox", { name: "Sound" });
    await user.click(sound);
    await waitFor(() => expect(sound).not.toBeChecked());
    // The first scene ends by itself and the next three play through.
    act(() => celebrate.finish(first.id));
    expect(banner()).toHaveAttribute("data-variant", "stage");
    while (celebrate.current()) {
      const { id } = celebrate.current()!;
      act(() => celebrate.finish(id));
    }
    expect(heard.started).toBe(afterFirst);
    expect(heard.contexts).toBe(1);
  });
});
