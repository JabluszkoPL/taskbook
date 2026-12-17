import { act, screen, waitFor, within } from "@testing-library/react";
import {
  NAVIGATE_EVENT,
  QUICK_ADD_EVENT,
  SEARCH_EVENT,
} from "../../lib/hostBridge";
import { renderApp } from "../../test/render";
import { task } from "../../test/fixtures";

/** Dispatch a host event the way the desktop app does; true when handled. */
function hostEvent(name: string, detail: Record<string, string>): boolean {
  const event = new CustomEvent(name, { cancelable: true, detail });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

async function quickAddDialog() {
  const dialog = await screen.findByRole("dialog", { name: "New task" });
  return within(dialog).getByRole("textbox", { name: "Quick add a task" });
}

describe("taskbook:// links in the page", () => {
  it("opens quick add prefilled, previews it, and saves on Enter", async () => {
    const { user, server } = renderApp("/", {
      "POST /api/tasks/quick-add": () => ({
        status: 201,
        body: { parsed: {}, task: task({ id: "t-new", title: "Call Maya" }) },
      }),
    });
    await screen.findByRole("heading", { name: "Today" });
    expect(hostEvent(QUICK_ADD_EVENT, { text: "Call Maya tomorrow" })).toBe(
      true,
    );
    const input = await quickAddDialog();
    expect(input).toHaveValue("Call Maya tomorrow");
    expect(input).toHaveFocus();
    const preview = screen
      .getByRole("dialog", { name: "New task" })
      .querySelector(".quick-preview")!;
    expect(preview).toHaveTextContent("Call Maya");
    expect(preview).toHaveTextContent("Tomorrow (2026-12-15)");
    expect(server.called("POST /api/tasks/quick-add")).toHaveLength(0);

    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/quick-add")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/quick-add")[0]!.body).toMatchObject({
      line: "Call Maya tomorrow",
    });
  });

  it("puts a second link's text into quick add that is already open", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    hostEvent(QUICK_ADD_EVENT, { text: "First" });
    expect(await quickAddDialog()).toHaveValue("First");
    hostEvent(QUICK_ADD_EVENT, { text: "Second" });
    await waitFor(async () =>
      expect(await quickAddDialog()).toHaveValue("Second"),
    );
  });

  it("keeps a typed draft when Quick add is asked for again without text", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    hostEvent(QUICK_ADD_EVENT, {});
    const input = await quickAddDialog();
    await user.type(input, "Half a thought");
    const again = new Event(QUICK_ADD_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(again);
    });
    expect(again.defaultPrevented).toBe(true);
    expect(await quickAddDialog()).toHaveValue("Half a thought");
  });

  it("keeps the dialog's draft after it closes; a link's text replaces it", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    hostEvent(QUICK_ADD_EVENT, {});
    await user.type(await quickAddDialog(), "Half a thought");
    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New task" }),
      ).not.toBeInTheDocument(),
    );
    // Asked for again with no text (or by hand): the draft is back.
    hostEvent(QUICK_ADD_EVENT, {});
    expect(await quickAddDialog()).toHaveValue("Half a thought");
    // A link with text of its own replaces it.
    hostEvent(QUICK_ADD_EVENT, { text: "Call Maya" });
    await waitFor(async () =>
      expect(await quickAddDialog()).toHaveValue("Call Maya"),
    );
  });

  it("keeps a typed query when a search link brings none", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    hostEvent(SEARCH_EVENT, { query: "" });
    const input = await screen.findByRole("combobox", { name: /Search tasks/ });
    await user.type(input, "deck");
    hostEvent(SEARCH_EVENT, { query: "" });
    expect(screen.getByRole("combobox", { name: /Search tasks/ })).toHaveValue(
      "deck",
    );
    hostEvent(SEARCH_EVENT, { query: "plan" });
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: /Search tasks/ }),
      ).toHaveValue("plan"),
    );
  });

  it("opens quick add prefilled from /?quickadd=1&text=", async () => {
    renderApp(
      "/?quickadd=1&text=Read%20this%0Apage%20https%3A%2F%2Fexample.com",
    );
    expect(await quickAddDialog()).toHaveValue(
      "Read this page https://example.com",
    );
  });

  it("opens an empty quick add for text over the limit, and says why", async () => {
    renderApp(`/?quickadd=1&text=${"x".repeat(1001)}`);
    expect(await quickAddDialog()).toHaveValue("");
    expect(
      await screen.findByText("The link's text was over 1000 characters."),
    ).toBeInTheDocument();
  });

  it("opens the palette with a link's query and searches", async () => {
    const { server } = renderApp("/", {
      "GET /api/search": () => ({
        tasks: [task({ id: "t1", title: "Send deck" })],
        projects: [],
        people: [],
      }),
    });
    await screen.findByRole("heading", { name: "Today" });
    expect(hostEvent(SEARCH_EVENT, { query: "deck" })).toBe(true);
    const input = await screen.findByRole("combobox", { name: /Search tasks/ });
    expect(input).toHaveValue("deck");
    expect(
      await screen.findByRole("option", { name: /Send deck/ }),
    ).toBeInTheDocument();
    expect(server.called("GET /api/search")[0]!.query.get("q")).toBe("deck");
  });

  it("opens the palette from /?search=", async () => {
    renderApp("/?search=deck");
    expect(
      await screen.findByRole("combobox", { name: /Search tasks/ }),
    ).toHaveValue("deck");
  });

  it("goes to Today, and never off the app", async () => {
    renderApp("/upcoming");
    await screen.findByRole("heading", { name: "Upcoming" });
    expect(hostEvent(NAVIGATE_EVENT, { path: "//example.com" })).toBe(false);
    expect(hostEvent(NAVIGATE_EVENT, { path: "https://example.com" })).toBe(
      false,
    );
    expect(hostEvent(NAVIGATE_EVENT, { path: "/" })).toBe(true);
    expect(
      await screen.findByRole("heading", { name: "Today" }),
    ).toBeInTheDocument();
  });
});
