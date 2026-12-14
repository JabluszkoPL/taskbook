import { act, screen, waitFor } from "@testing-library/react";
import { dispatchLiveEvent } from "../../lib/live";
import { QUICK_ADD_EVENT } from "../../lib/hostBridge";
import { renderApp } from "../../test/render";
import { detail, task } from "../../test/fixtures";

const T = task({ id: "t9", title: "Opened from a notification" });

describe("app shell", () => {
  it("opens a task's panel on the host's open_task event", async () => {
    renderApp("/", { "GET /api/tasks/:id": () => detail(T) });
    await screen.findByRole("heading", { name: "Today" });
    act(() => dispatchLiveEvent({ type: "open_task", taskId: "t9" }));
    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue(
      "Opened from a notification",
    );
  });

  it("refetches what is on screen after a live change", async () => {
    const { server } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    const before = server.called("GET /api/agenda").length;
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
    await waitFor(() =>
      expect(server.called("GET /api/agenda").length).toBeGreaterThan(before),
    );
  });

  it("opens quick add on the desktop app's event and says it did", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    const event = new Event(QUICK_ADD_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(
      await screen.findByRole("dialog", { name: "New task" }),
    ).toBeInTheDocument();
  });

  it("opens quick add from /?quickadd=1", async () => {
    renderApp("/?quickadd=1");
    expect(
      await screen.findByRole("dialog", { name: "New task" }),
    ).toBeInTheDocument();
  });

  it("opens the command palette with Cmd+K and searches the host", async () => {
    const { user, server } = renderApp("/", {
      "GET /api/search": () => ({
        tasks: [task({ id: "t1", title: "Send deck" })],
        projects: [],
        people: [],
      }),
    });
    await screen.findByRole("heading", { name: "Today" });
    await user.keyboard("{Meta>}k{/Meta}");
    const input = await screen.findByRole("combobox", { name: /Search tasks/ });
    await user.type(input, "deck");
    expect(
      await screen.findByRole("option", { name: /Send deck/ }),
    ).toBeInTheDocument();
    expect(server.called("GET /api/search")[0]!.query.get("q")).toBe("deck");
  });

  it("explains when the host is down", async () => {
    renderApp("/", {
      "GET /api/bootstrap": () => ({
        status: 500,
        body: { error: { code: "internal", message: "Boom." } },
      }),
    });
    expect(
      await screen.findByRole("heading", {
        name: "Taskbook can't reach its host",
      }),
    ).toBeInTheDocument();
  });
});
