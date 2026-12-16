import { act, screen, waitFor, within } from "@testing-library/react";
import type { UpdateView } from "../../lib/hostBridge";
import { renderApp } from "../../test/render";

/** A fake desktop bridge: `answer` is what the next check resolves to. */
function fakeDesktop(initial: UpdateView = { kind: "none" }) {
  let current: unknown = initial;
  const listeners = new Set<(view: unknown) => void>();
  const calls = { check: 0, start: 0, restart: 0 };
  let answer: () => Promise<unknown> = async () => ({
    kind: "current",
    version: "0.1.12",
    note: null,
  });
  window.taskbook = {
    isDesktop: true,
    version: "0.1.12",
    update: {
      view: async () => current,
      onChange: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      check: () => {
        calls.check++;
        return answer();
      },
      start: async () => {
        calls.start++;
      },
      restart: async () => {
        calls.restart++;
      },
      openInBrowser: async () => undefined,
    },
  };
  const push = (view: UpdateView) =>
    act(() => {
      current = view;
      for (const l of listeners) l(view);
    });
  return {
    calls,
    push,
    answer: (f: () => Promise<unknown>) => (answer = f),
  };
}

const checkButton = () =>
  screen.findByRole("button", { name: "Check for updates" });

describe("Settings > About > Updates", () => {
  afterEach(() => {
    delete window.taskbook;
  });

  it("is not there in a browser tab", async () => {
    renderApp("/settings/about");
    await screen.findByText("Version");
    expect(screen.queryByText("Updates")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Check for updates" }),
    ).toBeNull();
  });

  it("checks on click and says it is up to date", async () => {
    const desk = fakeDesktop();
    const { user } = renderApp("/settings/about");
    await user.click(await checkButton());
    expect(desk.calls.check).toBe(1);
    expect(
      await screen.findByText(
        "You're up to date: v0.1.12 is the latest version.",
      ),
    ).toBeInTheDocument();
  });

  it("says when the check failed", async () => {
    const desk = fakeDesktop();
    desk.answer(async () => ({
      kind: "error",
      message: "GitHub answered 503.",
    }));
    const { user } = renderApp("/settings/about");
    await user.click(await checkButton());
    expect(
      await screen.findByText(
        "Couldn't check for updates: GitHub answered 503.",
      ),
    ).toBeInTheDocument();
  });

  it("offers a newer version, then the restart", async () => {
    const desk = fakeDesktop();
    desk.answer(async () => {
      // The desktop pushes the new state before the check resolves.
      desk.push({ kind: "available", version: "0.1.13", install: true });
      return { kind: "newer", version: "0.1.13" };
    });
    const { user } = renderApp("/settings/about");
    await user.click(await checkButton());
    expect(
      await screen.findByText("Taskbook 0.1.13 is available."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Update now" }));
    expect(desk.calls.start).toBe(1);

    desk.push({ kind: "downloading", version: "0.1.13", progress: 0.4 });
    expect(
      await screen.findByText("Downloading Taskbook 0.1.13 - 40%"),
    ).toBeInTheDocument();

    desk.push({ kind: "ready", version: "0.1.13" });
    await user.click(
      await within(screen.getByRole("main")).findByRole("button", {
        name: "Restart to update",
      }),
    );
    await waitFor(() => expect(desk.calls.restart).toBe(1));
  });
});
