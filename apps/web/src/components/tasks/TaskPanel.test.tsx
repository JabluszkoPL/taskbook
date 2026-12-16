import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/render";
import { detail, task } from "../../test/fixtures";

const T = task({
  id: "t1",
  title: "Send the retro form",
  projectId: "alpha",
  stageId: "s-pre",
  dueDate: "2026-12-15",
});

function setup() {
  return renderApp("/?task=t1", {
    "GET /api/tasks/:id": () => detail(T),
    "PATCH /api/tasks/:id": (req) => ({ ...T, ...(req.body as object) }),
    "POST /api/tasks/:id/postpone": () => T,
    "POST /api/tasks/:id/people": () => T,
    "POST /api/tasks/:id/attachments": () => ({ status: 201, body: {} }),
    "POST /api/tasks/:id/comments": () => ({ status: 201, body: {} }),
  });
}

describe("task panel", () => {
  it("shows the short task id and copies it", async () => {
    const { user } = renderApp("/?task=3f9c2a71-0b4e-4c1d-9a2b-123456789abc", {
      "GET /api/tasks/:id": () =>
        detail({ ...T, id: "3f9c2a71-0b4e-4c1d-9a2b-123456789abc" }),
    });
    await user.click(
      await screen.findByRole("button", { name: "Copy task id 3f9c2a71" }),
    );
    expect(await navigator.clipboard.readText()).toBe("#3f9c2a71");
    expect(await screen.findByText("Task id copied")).toBeTruthy();
  });

  it("edits the title in place", async () => {
    const { user, server } = setup();
    const title = await screen.findByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "Send the retro survey{Enter}");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t1")[0]!.body).toEqual({
      title: "Send the retro survey",
    });
  });

  it("postpones with the quick buttons", async () => {
    const { user, server } = setup();
    const group = await screen.findByRole("group", { name: "Postpone" });
    await user.click(within(group).getByRole("button", { name: "+1 day" }));
    await user.click(within(group).getByRole("button", { name: "Today" }));
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/postpone")).toHaveLength(2),
    );
    expect(
      server.called("POST /api/tasks/t1/postpone").map((c) => c.body),
    ).toEqual([{ days: 1 }, { to: "2026-12-14" }]);
  });

  it("changes status and stage", async () => {
    const { user, server } = setup();
    await user.selectOptions(await screen.findByLabelText("Status"), "waiting");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        status: "waiting",
      }),
    );
    server.on("POST /api/tasks/:id/move", () => T);
    await user.selectOptions(screen.getByLabelText("Stage"), "s-beta");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/move")[0]?.body).toEqual({
        stageId: "s-beta",
      }),
    );
  });

  it("adds a person with @ autocomplete", async () => {
    const { user, server } = setup();
    const input = await screen.findByRole("combobox", { name: "Add person" });
    await user.type(input, "ma");
    expect(
      screen.getByRole("option", { name: /Maya @maya/ }),
    ).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/people")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/t1/people")[0]!.body).toEqual({
      personIds: ["p-maya"],
    });
  });

  it("creates a new person from an unknown handle", async () => {
    const { user, server } = setup();
    const input = await screen.findByRole("combobox", { name: "Add person" });
    await user.type(input, "@zoe{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/people")[0]?.body).toEqual({
        handles: ["zoe"],
      }),
    );
  });

  it("adds a pasted Slack link as an attachment at once", async () => {
    const { user, server } = setup();
    const input = await screen.findByRole("textbox", {
      name: "Add attachment",
    });
    await user.click(input);
    await user.paste(
      "https://acme.slack.com/archives/C0C1SBQSPC4/p1796813696961559",
    );
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/attachments")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/t1/attachments")[0]!.body).toEqual({
      text: "https://acme.slack.com/archives/C0C1SBQSPC4/p1796813696961559",
    });
  });

  it("turns a link pasted into the title into an attachment", async () => {
    const { user, server } = setup();
    const title = await screen.findByRole("textbox", { name: "Title" });
    await user.click(title);
    await user.paste("https://docs.google.com/document/d/abc/edit");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/attachments")[0]?.body).toEqual({
        text: "https://docs.google.com/document/d/abc/edit",
      }),
    );
    expect(title).toHaveValue("Send the retro form");
    await user.keyboard("{Enter}");
    expect(server.called("PATCH /api/tasks/t1")).toHaveLength(0);
  });

  it("moves a link typed into the title to the attachments", async () => {
    const { user, server } = setup();
    const title = await screen.findByRole("textbox", { name: "Title" });
    await user.type(title, " https://example.com/brief now{Enter}");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        title: "Send the retro form now",
      }),
    );
    expect(server.called("POST /api/tasks/t1/attachments")[0]?.body).toEqual({
      text: "https://example.com/brief",
    });
  });

  it("shows what typed text will become before adding it", async () => {
    const { user, server } = setup();
    const input = await screen.findByRole("textbox", {
      name: "Add attachment",
    });
    await user.type(input, "HCBC-123");
    expect(screen.getByText("Jira")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/attachments")[0]?.body).toEqual({
        text: "HCBC-123",
      }),
    );
  });

  it("inserts a mention in notes and saves on blur", async () => {
    const { user, server } = setup();
    const notes = await screen.findByRole("combobox", { name: "Notes" });
    await user.type(notes, "Ask @je");
    await user.keyboard("{Enter}");
    expect(notes).toHaveValue("Ask @jess ");
    fireEvent.blur(notes);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        notes: "Ask @jess ",
      }),
    );
  });

  it("closes with Escape", async () => {
    const { user } = setup();
    await screen.findByRole("dialog", { name: "Task details" });
    (document.querySelector(".task-panel") as HTMLElement).focus();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Task details" }),
      ).not.toBeInTheDocument(),
    );
  });
});
