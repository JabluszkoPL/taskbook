import { act, screen, waitFor, within } from "@testing-library/react";
import type { UpdateView } from "../../lib/hostBridge";
import { renderApp } from "../../test/render";

/** A fake desktop bridge whose update state the test pushes. */
function fakeDesktop(initial: UpdateView) {
  let current: unknown = initial;
  const listeners = new Set<(view: unknown) => void>();
  const calls = { start: 0, restart: 0, openInBrowser: 0 };
  window.taskbook = {
    isDesktop: true,
    version: "0.1.2",
    update: {
      view: async () => current,
      onChange: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      start: async () => {
        calls.start++;
      },
      restart: async () => {
        calls.restart++;
      },
      openInBrowser: async () => {
        calls.openInBrowser++;
      },
    },
  };
  const push = (view: UpdateView) =>
    act(() => {
      current = view;
      for (const l of listeners) l(view);
    });
  return { calls, push };
}

const sidebar = () => screen.getByRole("complementary", { name: "Sidebar" });

describe("update button", () => {
  afterEach(() => {
    delete window.taskbook;
  });

  it("is not there in a browser tab", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    expect(within(sidebar()).queryByText(/update/i)).toBeNull();
  });

  it("is not there without an update", async () => {
    fakeDesktop({ kind: "none" });
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    expect(within(sidebar()).queryByText(/update/i)).toBeNull();
  });

  it("downloads on click, shows progress, then asks to restart", async () => {
    const desk = fakeDesktop({
      kind: "available",
      version: "0.1.3",
      install: true,
    });
    const { user } = renderApp("/");
    const button = await screen.findByRole("button", {
      name: "Update to 0.1.3",
    });
    await user.click(button);
    expect(desk.calls.start).toBe(1);

    desk.push({ kind: "downloading", version: "0.1.3", progress: 0.42 });
    expect(
      await screen.findByRole("button", { name: "Downloading 42%" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("progressbar", { name: "Downloading Taskbook 0.1.3" }),
    ).toHaveAttribute("aria-valuenow", "42");

    desk.push({ kind: "ready", version: "0.1.3" });
    const dialog = await screen.findByRole("dialog", {
      name: "Taskbook 0.1.3 is ready",
    });
    // Later keeps the restart button; a click asks again.
    await user.click(within(dialog).getByRole("button", { name: "Later" }));
    expect(desk.calls.restart).toBe(0);
    await user.click(screen.getByRole("button", { name: "Restart to update" }));
    const again = await screen.findByRole("dialog", {
      name: "Taskbook 0.1.3 is ready",
    });
    await user.click(
      within(again).getByRole("button", { name: "Restart Now" }),
    );
    await waitFor(() => expect(desk.calls.restart).toBe(1));
  });

  it("does not ask on its own when the download was not started here", async () => {
    fakeDesktop({ kind: "ready", version: "0.1.3" });
    renderApp("/");
    expect(
      await screen.findByRole("button", { name: "Restart to update" }),
    ).toBeEnabled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says a download failed, retries, and offers the browser", async () => {
    const desk = fakeDesktop({
      kind: "failed",
      version: "0.1.3",
      message: "The download does not match GitHub's checksum.",
    });
    const { user } = renderApp("/");
    const retry = await screen.findByRole("button", {
      name: "Update failed - retry",
    });
    expect(retry).toHaveAttribute(
      "title",
      "The download does not match GitHub's checksum. Click to try again.",
    );
    await user.click(retry);
    expect(desk.calls.start).toBe(1);
    await user.click(
      screen.getByRole("button", { name: "Download in browser" }),
    );
    expect(desk.calls.openInBrowser).toBe(1);
  });

  it("opens the browser when the app cannot replace itself", async () => {
    const desk = fakeDesktop({
      kind: "available",
      version: "0.1.3",
      install: false,
    });
    const { user } = renderApp("/");
    await user.click(
      await screen.findByRole("button", { name: "Update to 0.1.3" }),
    );
    expect(desk.calls.openInBrowser).toBe(1);
    expect(desk.calls.start).toBe(0);
  });
});
