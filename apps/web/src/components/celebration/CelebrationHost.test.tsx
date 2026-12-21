import { readFileSync } from "node:fs";
import { act, screen, waitFor } from "@testing-library/react";
import {
  DEFAULT_SETTINGS,
  type CelebrationSettings,
  type Settings,
} from "@taskbook/core";
import { celebrate } from "../../lib/celebrate";
import {
  playCelebrationSound,
  stopCelebrationSound,
} from "../../lib/celebrationSound";
import { dialogOpen } from "../../lib/dom";
import { dispatchLiveEvent } from "../../lib/live";
import {
  ALPHA,
  bootstrap,
  INBOX,
  project,
  task,
  TODAY,
} from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { REDUCED_MS, REDUCED_SOUND_MS } from "./CelebrationHost";

vi.mock("../../lib/celebrationSound", async (original) => ({
  ...(await original<typeof import("../../lib/celebrationSound")>()),
  playCelebrationSound: vi.fn(),
  stopCelebrationSound: vi.fn(),
}));

const FIFTH = task({ id: "t5", title: "Send the invoice", dueDate: TODAY });
/** A project only the second bootstrap has: proof that it arrived. */
const LATER = project({ id: "later", name: "Arrived later" });

const ON: CelebrationSettings = {
  enabled: true,
  every: 5,
  sound: false,
  volume: "low",
};

/**
 * Today with one open task and four already done; the host's count turns
 * to 5 when `bump()` is called or the task is completed.
 */
function fourDone(celebrations: Partial<CelebrationSettings> = {}) {
  let count = 4;
  const settings = {
    ...structuredClone(DEFAULT_SETTINGS),
    // These tests walk the day from 4 to the 5th: every 5, not the default.
    celebrations: {
      ...DEFAULT_SETTINGS.celebrations,
      every: 5,
      ...celebrations,
    },
  };
  const app = renderApp("/", {
    "GET /api/bootstrap": () =>
      bootstrap({
        doneToday: count,
        settings,
        projects: count > 4 ? [INBOX, ALPHA, LATER] : [INBOX, ALPHA],
      }),
    "GET /api/agenda": () => ({
      today: TODAY,
      overdue: [],
      dueToday: [FIFTH],
      upcoming: [],
      waiting: [],
      days: 7,
    }),
    "POST /api/tasks/:id/complete": () => {
      count = 5;
      return { ...FIFTH, status: "done" };
    },
  });
  return { ...app, bump: () => (count = 5) };
}

async function completeTheFifth(user: ReturnType<typeof fourDone>["user"]) {
  await user.click(
    await screen.findByRole("checkbox", {
      name: 'Mark "Send the invoice" done',
    }),
  );
}

const banner = () => document.querySelector(".celebration-banner");

/** A stylesheet as written: vitest serves CSS imports empty (css: false). */
const sheet = (path: string): string =>
  readFileSync(new URL(path, import.meta.url), "utf8");

beforeEach(() => {
  vi.mocked(playCelebrationSound).mockClear();
  vi.mocked(stopCelebrationSound).mockClear();
});

describe("celebration host", () => {
  it("celebrates the 5th task this window completed today", async () => {
    const { user } = fourDone();
    await completeTheFifth(user);
    expect(await screen.findByText("5 tasks done today")).toBeInTheDocument();
    // 14 December, milestone 5: (14 + 1) % 4 is the fireworks.
    expect(banner()).toHaveAttribute("data-variant", "fireworks");
    expect(screen.getByText("Fireworks finale")).toBeInTheDocument();
    expect(screen.getByText("On fire!")).toBeInTheDocument();
    expect(screen.getByText("Nice")).toHaveClass("celebration-tier");
    const canvas = document.querySelector("canvas.celebration-canvas");
    expect(canvas).toHaveAttribute("aria-hidden", "true");
    // Sound is off unless the user turned it on.
    expect(playCelebrationSound).not.toHaveBeenCalled();
  });

  it("announces only the count, in a live region that was already there", async () => {
    const { user } = fourDone();
    await screen.findByRole("heading", { name: "Today" });
    const region = document.querySelector(".celebration")!;
    expect(region).toHaveAttribute("role", "status");
    expect(region).toBeEmptyDOMElement();
    await completeTheFifth(user);
    await screen.findByText("5 tasks done today");
    expect(region).toContainElement(banner() as HTMLElement);
    const spoken = [...region.querySelectorAll("*")].filter(
      (el) => !el.closest("[aria-hidden='true']") && !el.children.length,
    );
    expect(spoken.map((el) => el.textContent)).toEqual(["5 tasks done today"]);
  });

  it("plays the variant's sound at the chosen volume when sound is on", async () => {
    const { user } = fourDone({ sound: true, volume: "high" });
    await completeTheFifth(user);
    await screen.findByText("5 tasks done today");
    expect(playCelebrationSound).toHaveBeenCalledTimes(1);
    expect(playCelebrationSound).toHaveBeenCalledWith("fireworks", "high");
  });

  it("stays quiet when the count grows without a completion here", async () => {
    const { bump } = fourDone();
    await screen.findByRole("heading", { name: "Today" });
    bump();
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
    // The new bootstrap (count 5) is on screen, and nothing celebrates.
    await screen.findByRole("link", { name: /Arrived later/ });
    expect(banner()).toBeNull();
    expect(document.querySelector("canvas")).toBeNull();
  });

  it("stays quiet when celebrations are off", async () => {
    const { user } = fourDone({ enabled: false });
    await completeTheFifth(user);
    await screen.findByRole("link", { name: /Arrived later/ });
    expect(banner()).toBeNull();
  });

  it("shows the variant a Settings preview asks for", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    act(() => celebrate.preview("loot", ON));
    expect(banner()).toHaveAttribute("data-variant", "loot");
    expect(screen.getByText("Loot drop")).toHaveClass("celebration-kicker");
    expect(screen.getByText("Loot drop!")).toHaveClass("celebration-headline");
    expect(screen.getByText("5 tasks done today")).toBeInTheDocument();

    // A second preview replaces the first; its count picks the cheer.
    act(() => celebrate.preview("stage", { ...ON, sound: true }, 20));
    expect(document.querySelectorAll(".celebration-banner")).toHaveLength(1);
    expect(banner()).toHaveAttribute("data-variant", "stage");
    expect(screen.getByText("Stage clear!")).toBeInTheDocument();
    expect(screen.getByText("20 tasks done today")).toBeInTheDocument();
    expect(screen.getByText("Unstoppable")).toBeInTheDocument();
    expect(playCelebrationSound).toHaveBeenCalledTimes(1);
    expect(playCelebrationSound).toHaveBeenCalledWith("stage", "low");

    act(() => celebrate.stop());
    expect(banner()).toBeNull();
    expect(document.querySelector("canvas")).toBeNull();
  });

  it("is not a dialog: shortcuts keep working under it", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    const before = document.activeElement;
    act(() => celebrate.preview("cannons", ON));
    expect(banner()).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.querySelector(".modal-backdrop")).toBeNull();
    expect(dialogOpen()).toBe(false);
    expect(document.activeElement).toBe(before);
    await user.keyboard("n");
    expect(
      await screen.findByRole("dialog", { name: "New task" }),
    ).toBeInTheDocument();
  });

  it("ends the scene and tells the store", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    act(() => celebrate.preview("cannons", ON));
    const id = celebrate.current()!.id;
    // What the engine does when the scene's time is up.
    act(() => celebrate.finish(id));
    expect(banner()).toBeNull();
    expect(celebrate.current()).toBeNull();
  });

  it("ends at once when the window is hidden, the queue included", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    act(() => celebrate.previewAll(ON));
    expect(banner()).toHaveAttribute("data-variant", "cannons");
    const state = vi.spyOn(document, "visibilityState", "get");
    state.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    state.mockRestore();
    expect(banner()).toBeNull();
    expect(celebrate.current()).toBeNull();
  });

  it("shows only the banner, briefly, with reduced motion", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
    }));
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    vi.useRealTimers();
    vi.useFakeTimers();
    act(() => celebrate.preview("fireworks", ON));
    expect(banner()).toHaveAttribute("data-variant", "fireworks");
    expect(screen.getByText("5 tasks done today")).toBeInTheDocument();
    expect(document.querySelector("canvas")).toBeNull();
    expect(playCelebrationSound).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(REDUCED_MS - 1);
    });
    expect(banner()).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(banner()).toBeNull();
  });

  it("keeps the banner until the sound is over, with reduced motion", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
    }));
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    vi.useRealTimers();
    vi.useFakeTimers();
    act(() => celebrate.preview("fireworks", { ...ON, sound: true }));
    expect(document.querySelector("canvas")).toBeNull();
    expect(playCelebrationSound).toHaveBeenCalledWith("fireworks", "low");
    act(() => {
      vi.advanceTimersByTime(REDUCED_SOUND_MS - 1);
    });
    expect(banner()).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(banner()).toBeNull();
    expect(stopCelebrationSound).toHaveBeenCalled();
  });

  it("runs the full scene when motion is not reduced", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    act(() => celebrate.preview("loot", ON));
    expect(document.querySelector("canvas.celebration-canvas")).not.toBeNull();
  });

  it("cuts the playing sound when Sound is turned off, and only then", async () => {
    let settings: Settings = {
      ...structuredClone(DEFAULT_SETTINGS),
      celebrations: { enabled: true, every: 5, sound: true, volume: "high" },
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
    expect(playCelebrationSound).toHaveBeenCalledTimes(1);
    expect(playCelebrationSound).toHaveBeenCalledWith("cannons", "high");
    vi.mocked(stopCelebrationSound).mockClear();

    // Another setting changes: the sound plays on.
    const enabled = screen.getByRole("checkbox", {
      name: "Celebrate milestones",
    });
    await user.click(enabled);
    await waitFor(() => expect(enabled).not.toBeChecked());
    expect(stopCelebrationSound).not.toHaveBeenCalled();

    const sound = screen.getByRole("checkbox", { name: "Sound" });
    await user.click(sound);
    await waitFor(() => expect(sound).not.toBeChecked());
    expect(stopCelebrationSound).toHaveBeenCalledTimes(1);
    // The scene itself goes on, silent.
    expect(celebrate.current()).toBe(first);
    expect(banner()).toHaveAttribute("data-variant", "cannons");

    // And the next one in the queue starts without sound.
    act(() => celebrate.finish(first.id));
    expect(banner()).toHaveAttribute("data-variant", "stage");
    expect(celebrate.current()).toMatchObject({ sound: false });
    expect(playCelebrationSound).toHaveBeenCalledTimes(1);
  });

  it("plays every variant in turn for Play all", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    act(() => celebrate.previewAll(ON));
    const seen: string[] = [];
    while (celebrate.current()) {
      seen.push(banner()!.getAttribute("data-variant")!);
      const id = celebrate.current()!.id;
      act(() => celebrate.finish(id));
    }
    expect(seen).toEqual(["cannons", "stage", "loot", "fireworks"]);
    await waitFor(() => expect(banner()).toBeNull());
  });
});

describe("celebration.css", () => {
  const CSS = sheet("./celebration.css");
  const TOKENS = sheet("../../styles/tokens.css");

  it("hides the banner while a dialog is open, so its fields stay in sight", async () => {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.append(style);
    try {
      const { user } = renderApp("/");
      await screen.findByRole("heading", { name: "Today" });
      act(() => celebrate.preview("cannons", ON));
      const shown = banner()!;
      expect(getComputedStyle(shown).visibility).toBe("visible");

      await user.keyboard("n");
      const dialog = await screen.findByRole("dialog", { name: "New task" });
      expect(document.querySelector(".modal-backdrop")).not.toBeNull();
      // Still playing, and still the same banner: only out of sight.
      expect(banner()).toBe(shown);
      expect(getComputedStyle(shown).visibility).toBe("hidden");
      // The scene over the window is not part of the rule.
      const canvas = document.querySelector("canvas.celebration-canvas")!;
      expect(getComputedStyle(canvas).visibility).toBe("visible");
      expect(getComputedStyle(dialog).visibility).toBe("visible");

      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(getComputedStyle(shown).visibility).toBe("visible");
    } finally {
      style.remove();
    }
  });

  /** The declarations of the rule with exactly this selector. */
  function rule(css: string, selector: string): Map<string, string> {
    const start = css.indexOf(`\n${selector} {`);
    if (start < 0) throw new Error(`No rule for ${selector}`);
    const open = css.indexOf("{", start);
    const body = css
      .slice(open + 1, css.indexOf("}", open))
      .replace(/\/\*[\s\S]*?\*\//g, "");
    const out = new Map<string, string>();
    for (const decl of body.split(";")) {
      const colon = decl.indexOf(":");
      if (colon < 0) continue;
      out.set(
        decl.slice(0, colon).trim(),
        decl
          .slice(colon + 1)
          .replace(/\s+/g, " ")
          .replace(/\( /g, "(")
          .replace(/ \)/g, ")")
          .trim(),
      );
    }
    return out;
  }

  type Rgb = [number, number, number];

  /** A colour as the browser computes it: var() and srgb color-mix(). */
  function colour(value: string, vars: Map<string, string>): Rgb {
    const v = value.trim();
    const hex = /^#([0-9a-f]{6})$/i.exec(v);
    if (hex)
      return [0, 2, 4].map(
        (i) => parseInt(hex[1]!.slice(i, i + 2), 16) / 255,
      ) as Rgb;
    const ref = /^var\((--[\w-]+)\)$/.exec(v);
    if (ref) {
      const to = vars.get(ref[1]!);
      if (to === undefined) throw new Error(`${ref[1]} is not set`);
      return colour(to, vars);
    }
    const mix = /^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/.exec(v);
    if (!mix) throw new Error(`Cannot read the colour ${v}`);
    const a = colour(mix[1]!, vars);
    const b = colour(mix[3]!, vars);
    const share = Number(mix[2]) / 100;
    return a.map((c, i) => c * share + b[i]! * (1 - share)) as Rgb;
  }

  /** WCAG contrast ratio of two colours. */
  function contrast(x: Rgb, y: Rgb): number {
    const luminance = (c: Rgb): number => {
      const [r, g, b] = c.map((u) =>
        u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
    return (hi! + 0.05) / (lo! + 0.05);
  }

  it.each([
    ["light", ":root"],
    ["dark", ':root[data-theme="dark"]'],
  ])(
    "keeps the loot banner's cheer and headline readable on the %s theme",
    (_theme, root) => {
      // The cascade for a loot banner: the theme, the banner, its variant.
      const vars = new Map([
        ...rule(TOKENS, root),
        ...rule(CSS, ".celebration-banner"),
        ...rule(CSS, '.celebration-banner[data-variant="loot"]'),
      ]);
      const tier = rule(CSS, ".celebration-tier");
      const headline = rule(CSS, ".celebration-headline");
      const panel = colour(vars.get("background-color")!, vars);
      // The small cheer ("Nice") on its chip: 12 px, so 4.5:1.
      expect(
        contrast(
          colour(tier.get("color")!, vars),
          colour(tier.get("background")!, vars),
        ),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(colour(headline.get("color")!, vars), panel),
      ).toBeGreaterThanOrEqual(4.5);
    },
  );
});
