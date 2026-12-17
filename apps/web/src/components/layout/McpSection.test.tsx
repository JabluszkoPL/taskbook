import { screen, within } from "@testing-library/react";
import type { McpInfo } from "@taskbook/contracts";
import { DEFAULT_SETTINGS } from "@taskbook/core";
import { bootstrap } from "../../test/fixtures";
import { renderApp } from "../../test/render";

function info(over: Partial<McpInfo> = {}): McpInfo {
  return {
    enabled: true,
    allowWrites: true,
    url: "http://127.0.0.1:5291/mcp",
    token: "test-token",
    setup: { claudeCode: "claude mcp add", codex: "codex mcp add", json: "{}" },
    prompts: [
      {
        name: "plan_my_week",
        title: "Plan my week",
        description: "A balanced plan for the week.",
        arguments: [{ name: "start", required: false }],
      },
      {
        name: "status_update",
        title: "Status update",
        description: "A Slack-ready project update.",
        arguments: [{ name: "project", required: true }],
      },
    ],
    ...over,
  };
}

function boot(mcp: { enabled: boolean; allowWrites: boolean }) {
  return bootstrap({
    settings: { ...structuredClone(DEFAULT_SETTINGS), mcp },
  });
}

describe("Settings > AI assistants: ready-made prompts", () => {
  it("names each prompt with its Claude Code command and copies it", async () => {
    const { user } = renderApp(
      "/settings/mcp",
      { "GET /api/mcp": () => info() },
      boot({ enabled: true, allowWrites: true }),
    );
    const group = await screen.findByRole("region", {
      name: "Ready-made prompts",
    });
    expect(
      within(group).getByText("/mcp__taskbook__plan_my_week [start]"),
    ).toBeInTheDocument();
    expect(
      within(group).getByText("/mcp__taskbook__status_update <project>"),
    ).toBeInTheDocument();
    expect(within(group).getByText("Status update")).toBeInTheDocument();
    expect(group).toHaveTextContent("changes nothing until you agree");

    await user.click(
      within(group).getByRole("button", {
        name: "Copy /mcp__taskbook__status_update",
      }),
    );
    expect(await navigator.clipboard.readText()).toBe(
      "/mcp__taskbook__status_update",
    );
    expect(
      within(group).getByText("Copied /mcp__taskbook__status_update."),
    ).toBeInTheDocument();
  });

  it("says the assistant only proposes while changes are off, and hides them when MCP is off", async () => {
    const first = renderApp(
      "/settings/mcp",
      { "GET /api/mcp": () => info({ allowWrites: false }) },
      boot({ enabled: true, allowWrites: false }),
    );
    expect(
      await screen.findByRole("region", { name: "Ready-made prompts" }),
    ).toHaveTextContent("the assistant only proposes");
    first.unmount();

    renderApp(
      "/settings/mcp",
      { "GET /api/mcp": () => info({ enabled: false }) },
      boot({ enabled: false, allowWrites: true }),
    );
    await screen.findByText("Allow AI clients to connect");
    expect(
      screen.queryByRole("region", { name: "Ready-made prompts" }),
    ).not.toBeInTheDocument();
  });
});
