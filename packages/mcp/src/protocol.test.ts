import { describe, expect, it, vi } from "vitest";
import {
  handleMcpMessage,
  LATEST_PROTOCOL_VERSION,
  MAX_COMPLETIONS,
  negotiateVersion,
  PromptArgumentError,
  RPC_ERRORS,
  toolError,
  toolResult,
  type McpServerHooks,
} from "./protocol";
import { availableTools, SERVER_INSTRUCTIONS } from "./catalog";
import { PROMPT_DEFINITIONS } from "./prompts";

function hooks(overrides: Partial<McpServerHooks> = {}): McpServerHooks {
  return {
    serverInfo: { name: "taskbook", version: "9.9.9" },
    instructions: SERVER_INSTRUCTIONS,
    listTools: () => availableTools({ allowWrites: false }),
    callTool: vi.fn(async () => toolResult({ ok: true })),
    ...overrides,
  };
}

const rpc = (method: string, params?: unknown, id: number | string = 1) => ({
  jsonrpc: "2.0",
  id,
  method,
  ...(params === undefined ? {} : { params }),
});

describe("handleMcpMessage", () => {
  it("answers initialize with the requested version, tools and instructions", async () => {
    const reply = await handleMcpMessage(
      rpc("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      }),
      hooks(),
    );
    expect(reply).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "taskbook", version: "9.9.9" },
      },
    });
    expect(
      (reply as { result: { instructions: string } }).result.instructions,
    ).toContain("Taskbook");
  });

  it("offers its latest version to a client asking for one it doesn't know", () => {
    expect(negotiateVersion("1999-01-01")).toBe(LATEST_PROTOCOL_VERSION);
    expect(negotiateVersion(undefined)).toBe(LATEST_PROTOCOL_VERSION);
    expect(negotiateVersion("2025-03-26")).toBe("2025-03-26");
  });

  it("sends nothing back for notifications and responses", async () => {
    expect(
      await handleMcpMessage(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        hooks(),
      ),
    ).toBeNull();
    expect(
      await handleMcpMessage({ jsonrpc: "2.0", id: 4, result: {} }, hooks()),
    ).toBeNull();
  });

  it("answers ping", async () => {
    expect(
      await handleMcpMessage(rpc("ping", undefined, "p"), hooks()),
    ).toEqual({ jsonrpc: "2.0", id: "p", result: {} });
  });

  it("lists only the tools the hooks allow, with schemas and hints", async () => {
    const reply = (await handleMcpMessage(rpc("tools/list"), hooks())) as {
      result: {
        tools: {
          name: string;
          inputSchema: unknown;
          annotations: { readOnlyHint: boolean };
        }[];
      };
    };
    const names = reply.result.tools.map((t) => t.name);
    expect(names).toContain("get_project");
    expect(names).toContain("get_agenda");
    expect(names).not.toContain("create_task");
    const getProject = reply.result.tools.find(
      (t) => t.name === "get_project",
    )!;
    expect(getProject.annotations.readOnlyHint).toBe(true);
    expect(getProject.inputSchema).toMatchObject({
      type: "object",
      required: ["project"],
    });
    // The access level is the host's business, not the client's.
    expect(JSON.stringify(reply)).not.toContain('"access"');
  });

  it("calls a listed tool with its arguments", async () => {
    const callTool = vi.fn(async () => toolResult({ hello: "world" }));
    const reply = await handleMcpMessage(
      rpc("tools/call", { name: "list_projects", arguments: { x: 1 } }),
      hooks({ callTool }),
    );
    expect(callTool).toHaveBeenCalledWith("list_projects", { x: 1 });
    expect(reply).toMatchObject({
      result: {
        content: [{ type: "text", text: expect.stringContaining("world") }],
      },
    });
  });

  it("refuses a tool that is not listed (a write while writes are off)", async () => {
    const callTool = vi.fn();
    const reply = await handleMcpMessage(
      rpc("tools/call", { name: "create_task", arguments: { title: "x" } }),
      hooks({ callTool }),
    );
    expect(callTool).not.toHaveBeenCalled();
    expect(reply).toMatchObject({
      error: { code: RPC_ERRORS.invalidParams },
    });
  });

  it("turns a failing host into an error result the model can read", async () => {
    const reply = await handleMcpMessage(
      rpc("tools/call", { name: "list_projects" }),
      hooks({
        callTool: async () => {
          throw new Error("database is locked");
        },
      }),
    );
    expect(reply).toMatchObject({
      result: { isError: true, content: [{ text: "database is locked" }] },
    });
  });

  it("rejects malformed messages, batches and unknown methods", async () => {
    expect(
      await handleMcpMessage({ id: 1, method: "ping" }, hooks()),
    ).toMatchObject({ error: { code: RPC_ERRORS.invalidRequest } });
    expect(await handleMcpMessage([rpc("ping")], hooks())).toMatchObject({
      error: { code: RPC_ERRORS.invalidRequest },
    });
    expect(
      await handleMcpMessage(rpc("resources/list"), hooks()),
    ).toMatchObject({ error: { code: RPC_ERRORS.methodNotFound } });
    expect(
      await handleMcpMessage(
        rpc("tools/call", { name: "list_projects", arguments: [1] }),
        hooks(),
      ),
    ).toMatchObject({ error: { code: RPC_ERRORS.invalidParams } });
  });

  it("passes a known but unlisted tool to callTool, so it can say why", async () => {
    const callTool = vi.fn(async () => toolError("Changes are turned off."));
    const reply = await handleMcpMessage(
      rpc("tools/call", { name: "create_task", arguments: { title: "x" } }),
      hooks({ callTool, isKnownTool: (n) => n === "create_task" }),
    );
    expect(callTool).toHaveBeenCalled();
    expect(reply).toMatchObject({
      result: { isError: true, content: [{ text: "Changes are turned off." }] },
    });
  });
});

describe("prompts over the protocol", () => {
  const withPrompts = (overrides: Partial<McpServerHooks> = {}) =>
    hooks({
      listPrompts: () => PROMPT_DEFINITIONS,
      getPrompt: vi.fn((name: string) => ({
        description: `about ${name}`,
        messages: [
          {
            role: "user" as const,
            content: { type: "text" as const, text: name },
          },
        ],
      })),
      completePromptArgument: vi.fn(() => ["Alpha", "Beta"]),
      ...overrides,
    });

  it("advertises prompts and completions only when the hooks offer them", async () => {
    const init = (await handleMcpMessage(
      rpc("initialize", { protocolVersion: "2025-06-18" }),
      withPrompts(),
    )) as { result: { capabilities: Record<string, unknown> } };
    expect(init.result.capabilities).toEqual({
      tools: { listChanged: false },
      prompts: { listChanged: false },
      completions: {},
    });
    const bare = (await handleMcpMessage(
      rpc("initialize", { protocolVersion: "2025-06-18" }),
      hooks(),
    )) as { result: { capabilities: Record<string, unknown> } };
    expect(bare.result.capabilities).toEqual({ tools: { listChanged: false } });
    for (const method of [
      "prompts/list",
      "prompts/get",
      "completion/complete",
    ]) {
      expect(await handleMcpMessage(rpc(method, {}), hooks())).toMatchObject({
        error: { code: RPC_ERRORS.methodNotFound },
      });
    }
  });

  it("lists the prompts with their arguments", async () => {
    const reply = (await handleMcpMessage(
      rpc("prompts/list"),
      withPrompts(),
    )) as {
      result: {
        prompts: {
          name: string;
          title: string;
          arguments: { name: string; required?: boolean }[];
        }[];
      };
    };
    expect(reply.result.prompts.map((p) => p.name)).toEqual([
      "plan_my_week",
      "status_update",
      "triage_inbox",
      "daily_brief",
    ]);
    expect(
      reply.result.prompts.find((p) => p.name === "status_update")!.arguments,
    ).toEqual([expect.objectContaining({ name: "project", required: true })]);
  });

  it("gets a prompt with string arguments", async () => {
    const getPrompt = vi.fn(() => ({
      description: "d",
      messages: [
        {
          role: "user" as const,
          content: { type: "text" as const, text: "hi" },
        },
      ],
    }));
    const reply = await handleMcpMessage(
      rpc("prompts/get", {
        name: "status_update",
        arguments: { project: "Alpha" },
      }),
      withPrompts({ getPrompt }),
    );
    expect(getPrompt).toHaveBeenCalledWith("status_update", {
      project: "Alpha",
    });
    expect(reply).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        description: "d",
        messages: [{ role: "user", content: { type: "text", text: "hi" } }],
      },
    });
    const none = vi.fn(() => ({ description: "", messages: [] }));
    await handleMcpMessage(
      rpc("prompts/get", { name: "daily_brief" }),
      withPrompts({ getPrompt: none }),
    );
    expect(none).toHaveBeenCalledWith("daily_brief", {});
  });

  it("refuses unknown prompts, bad arguments and argument errors as invalid params", async () => {
    const getPrompt = vi.fn(() => {
      throw new PromptArgumentError('No project matches "Omega".');
    });
    const h = withPrompts({ getPrompt });
    expect(
      await handleMcpMessage(rpc("prompts/get", { name: "nope" }), h),
    ).toMatchObject({
      error: {
        code: RPC_ERRORS.invalidParams,
        message: "Unknown prompt: nope",
      },
    });
    expect(await handleMcpMessage(rpc("prompts/get", {}), h)).toMatchObject({
      error: { code: RPC_ERRORS.invalidParams },
    });
    expect(
      await handleMcpMessage(
        rpc("prompts/get", {
          name: "status_update",
          arguments: { project: 3 },
        }),
        h,
      ),
    ).toMatchObject({ error: { code: RPC_ERRORS.invalidParams } });
    expect(getPrompt).not.toHaveBeenCalled();
    expect(
      await handleMcpMessage(
        rpc("prompts/get", {
          name: "status_update",
          arguments: { project: "Omega" },
        }),
        h,
      ),
    ).toMatchObject({
      error: {
        code: RPC_ERRORS.invalidParams,
        message: 'No project matches "Omega".',
      },
    });
    const broken = withPrompts({
      getPrompt: () => {
        throw new Error("database is locked");
      },
    });
    expect(
      await handleMcpMessage(
        rpc("prompts/get", { name: "daily_brief" }),
        broken,
      ),
    ).toMatchObject({
      error: { code: RPC_ERRORS.internal, message: "database is locked" },
    });
  });

  it("completes prompt arguments, capped at the protocol's limit", async () => {
    const complete = vi.fn(() => ["Alpha", "Beta"]);
    const reply = await handleMcpMessage(
      rpc("completion/complete", {
        ref: { type: "ref/prompt", name: "status_update" },
        argument: { name: "project", value: "a" },
      }),
      withPrompts({ completePromptArgument: complete }),
    );
    expect(complete).toHaveBeenCalledWith("status_update", "project", "a");
    expect(reply).toMatchObject({
      result: {
        completion: { values: ["Alpha", "Beta"], total: 2, hasMore: false },
      },
    });
    const many = Array.from({ length: MAX_COMPLETIONS + 3 }, (_, i) => `P${i}`);
    const capped = (await handleMcpMessage(
      rpc("completion/complete", {
        ref: { type: "ref/prompt", name: "status_update" },
        argument: { name: "project", value: "" },
      }),
      withPrompts({ completePromptArgument: () => many }),
    )) as {
      result: { completion: { values: string[]; hasMore: boolean } };
    };
    expect(capped.result.completion.values).toHaveLength(MAX_COMPLETIONS);
    expect(capped.result.completion.hasMore).toBe(true);
    // Resources have nothing to complete.
    expect(
      await handleMcpMessage(
        rpc("completion/complete", {
          ref: { type: "ref/resource", uri: "file:///x" },
          argument: { name: "a", value: "" },
        }),
        withPrompts(),
      ),
    ).toMatchObject({ result: { completion: { values: [] } } });
    expect(
      await handleMcpMessage(
        rpc("completion/complete", { ref: { type: "ref/prompt", name: "x" } }),
        withPrompts(),
      ),
    ).toMatchObject({ error: { code: RPC_ERRORS.invalidParams } });
    // A missing ref, an unknown ref type or an unknown prompt is refused.
    const refused = vi.fn(() => ["Alpha"]);
    for (const ref of [
      undefined,
      { type: "ref/other" },
      { type: "ref/prompt", name: "nope" },
      { type: "ref/prompt" },
    ]) {
      expect(
        await handleMcpMessage(
          rpc("completion/complete", {
            ...(ref ? { ref } : {}),
            argument: { name: "project", value: "" },
          }),
          withPrompts({ completePromptArgument: refused }),
        ),
      ).toMatchObject({ error: { code: RPC_ERRORS.invalidParams } });
    }
    expect(refused).not.toHaveBeenCalled();
  });
});
