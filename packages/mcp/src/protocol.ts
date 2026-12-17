/**
 * The Model Context Protocol, as much of it as Taskbook speaks (adapted from
 * Planner).
 *
 * MCP is JSON-RPC 2.0 with a handshake (`initialize`) and a handful of
 * methods. Taskbook offers tools and prompts (no resources or sampling), so
 * the whole server side is `initialize`, `ping`, `tools/list`, `tools/call`,
 * `prompts/list`, `prompts/get` and `completion/complete` (prompt arguments),
 * which is small enough to write out rather than pull in the SDK and its
 * schema library - the same trade Planner makes.
 *
 * Nothing here knows about HTTP or sockets. The host (packages/host, standalone
 * or in Electron's main process) frames requests and passes each decoded body to
 * {@link handleMcpMessage}; what comes back is the body to send, or null for
 * a notification, which gets no reply.
 */
import type { ToolDefinition } from "./schema";

/** Newest first. A client asking for one of these gets it back. */
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

/** JSON-RPC's own error codes. */
export const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
} as const;

export type JsonRpcId = string | number;

export interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: unknown;
}

export interface JsonRpcFailure {
  jsonrpc: "2.0";
  id: JsonRpcId | null;
  error: { code: number; message: string };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure;

/** What `tools/call` returns. Text only: every client renders it. */
export interface CallToolResult {
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

export function toolResult(value: unknown): CallToolResult {
  return {
    content: [
      {
        type: "text",
        // Compact: tool results are read by a model, not a person.
        text: typeof value === "string" ? value : JSON.stringify(value),
      },
    ],
  };
}

/**
 * A tool that ran and failed. MCP reports these as a normal result with
 * `isError`, not as a protocol error, so the model reads the message and can
 * correct itself (a misspelt name, a missing date).
 */
export function toolError(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** A prompt as `prompts/list` sends it. */
export interface PromptDefinition {
  name: string;
  title: string;
  description: string;
  arguments: { name: string; description: string; required?: boolean }[];
}

/** What `prompts/get` returns: text messages for the client to send. */
export interface GetPromptResult {
  description: string;
  messages: { role: "user"; content: { type: "text"; text: string } }[];
}

/**
 * A bad `prompts/get` or `completion/complete` request (a missing argument, a
 * project that matches nothing). Sent back as an invalid-params error with
 * this message, which says how to fix it.
 */
export class PromptArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptArgumentError";
  }
}

/** The most completion values one answer carries (the protocol's limit). */
export const MAX_COMPLETIONS = 100;

export interface McpServerHooks {
  serverInfo: { name: string; title?: string; version: string };
  /** Shown to the model once, at the start of a session. */
  instructions?: string;
  /** The tools this client may see right now (settings can hide some). */
  listTools(): ToolDefinition[];
  /**
   * A tool that exists but is not listed right now (a write tool while
   * writes are off). Its calls still reach `callTool`, which explains why it
   * can't run, instead of a bare "Unknown tool".
   */
  isKnownTool?(name: string): boolean;
  /**
   * Run one tool. Only called for a name `listTools` returned. Throwing
   * becomes an error result the model can read.
   */
  callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult>;
  /** The prompts on offer. Without it, no `prompts` capability. */
  listPrompts?(): PromptDefinition[];
  /**
   * Build one prompt. Only called for a listed name, with string arguments.
   * Throwing {@link PromptArgumentError} becomes an invalid-params error.
   */
  getPrompt?(
    name: string,
    args: Record<string, string>,
  ): GetPromptResult | Promise<GetPromptResult>;
  /**
   * Suggestions for a prompt argument's value (`completion/complete`).
   * Without it, no `completions` capability.
   */
  completePromptArgument?(
    prompt: string,
    argument: string,
    value: string,
  ): string[];
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function fail(
  id: JsonRpcId | null,
  code: number,
  message: string,
): JsonRpcFailure {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function ok(id: JsonRpcId, result: unknown): JsonRpcSuccess {
  return { jsonrpc: "2.0", id, result };
}

/** The protocol version to answer an `initialize` with. */
export function negotiateVersion(requested: unknown): string {
  return typeof requested === "string" &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
    ? requested
    : LATEST_PROTOCOL_VERSION;
}

/** The public part of a tool definition, as `tools/list` sends it. */
function describeTool(tool: ToolDefinition) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: { title: tool.title, ...tool.annotations },
  };
}

/**
 * Handle one decoded JSON-RPC message. Returns the reply, or null when the
 * message was a notification (or a response, which a server never asked for).
 */
export async function handleMcpMessage(
  message: unknown,
  hooks: McpServerHooks,
): Promise<JsonRpcResponse | null> {
  if (Array.isArray(message)) {
    // Batching was dropped from MCP in 2025-06-18; nobody sends it now.
    return fail(null, RPC_ERRORS.invalidRequest, "Batches are not supported.");
  }
  if (!isObject(message) || message.jsonrpc !== "2.0") {
    return fail(null, RPC_ERRORS.invalidRequest, "Not a JSON-RPC 2.0 message.");
  }

  const hasId =
    typeof message.id === "string" || typeof message.id === "number";
  const method = message.method;

  if (typeof method !== "string") {
    // A response needs no reply; anything else without a method is malformed.
    if ("result" in message || "error" in message) return null;
    return fail(
      hasId ? (message.id as JsonRpcId) : null,
      RPC_ERRORS.invalidRequest,
      "Missing method.",
    );
  }
  if (!hasId) return null; // notifications/initialized, notifications/cancelled…

  const id = message.id as JsonRpcId;
  const params = isObject(message.params) ? message.params : {};

  switch (method) {
    case "initialize":
      return ok(id, {
        protocolVersion: negotiateVersion(params.protocolVersion),
        capabilities: {
          tools: { listChanged: false },
          ...(hooks.listPrompts ? { prompts: { listChanged: false } } : {}),
          ...(hooks.completePromptArgument ? { completions: {} } : {}),
        },
        serverInfo: hooks.serverInfo,
        ...(hooks.instructions ? { instructions: hooks.instructions } : {}),
      });
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: hooks.listTools().map(describeTool) });
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string") {
        return fail(id, RPC_ERRORS.invalidParams, "tools/call needs a name.");
      }
      const tool =
        hooks.listTools().some((t) => t.name === name) ||
        (hooks.isKnownTool?.(name) ?? false);
      if (!tool) {
        return fail(id, RPC_ERRORS.invalidParams, `Unknown tool: ${name}`);
      }
      const args = params.arguments === undefined ? {} : params.arguments;
      if (!isObject(args)) {
        return fail(
          id,
          RPC_ERRORS.invalidParams,
          "arguments must be an object.",
        );
      }
      try {
        return ok(id, await hooks.callTool(name, args));
      } catch (err) {
        return ok(
          id,
          toolError(err instanceof Error ? err.message : String(err)),
        );
      }
    }
    case "prompts/list":
      if (!hooks.listPrompts) break;
      return ok(id, { prompts: hooks.listPrompts() });
    case "prompts/get": {
      if (!hooks.listPrompts || !hooks.getPrompt) break;
      const name = params.name;
      if (typeof name !== "string") {
        return fail(id, RPC_ERRORS.invalidParams, "prompts/get needs a name.");
      }
      if (!hooks.listPrompts().some((p) => p.name === name)) {
        return fail(id, RPC_ERRORS.invalidParams, `Unknown prompt: ${name}`);
      }
      const args = params.arguments === undefined ? {} : params.arguments;
      if (
        !isObject(args) ||
        !Object.values(args).every((v) => typeof v === "string")
      ) {
        return fail(
          id,
          RPC_ERRORS.invalidParams,
          "arguments must be an object of strings.",
        );
      }
      try {
        return ok(
          id,
          await hooks.getPrompt(name, args as Record<string, string>),
        );
      } catch (err) {
        if (err instanceof PromptArgumentError) {
          return fail(id, RPC_ERRORS.invalidParams, err.message);
        }
        return fail(
          id,
          RPC_ERRORS.internal,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
    case "completion/complete": {
      if (!hooks.completePromptArgument) break;
      const ref = isObject(params.ref) ? params.ref : {};
      const argument = isObject(params.argument) ? params.argument : {};
      if (
        typeof argument.name !== "string" ||
        typeof argument.value !== "string"
      ) {
        return fail(
          id,
          RPC_ERRORS.invalidParams,
          "completion/complete needs argument.name and argument.value.",
        );
      }
      if (ref.type === "ref/prompt") {
        const prompts = hooks.listPrompts?.() ?? [];
        if (
          typeof ref.name !== "string" ||
          !prompts.some((p) => p.name === ref.name)
        ) {
          return fail(
            id,
            RPC_ERRORS.invalidParams,
            `Unknown prompt: ${String(ref.name)}`,
          );
        }
      } else if (ref.type !== "ref/resource") {
        return fail(
          id,
          RPC_ERRORS.invalidParams,
          "completion/complete needs ref of type ref/prompt or ref/resource.",
        );
      }
      // Only prompt arguments complete; Taskbook has no resources.
      const values =
        ref.type === "ref/prompt"
          ? hooks.completePromptArgument(
              ref.name as string,
              argument.name,
              argument.value,
            )
          : [];
      return ok(id, {
        completion: {
          values: values.slice(0, MAX_COMPLETIONS),
          total: values.length,
          hasMore: values.length > MAX_COMPLETIONS,
        },
      });
    }
  }
  return fail(id, RPC_ERRORS.methodNotFound, `Method not found: ${method}`);
}
