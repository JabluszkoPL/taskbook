/**
 * @taskbook/mcp - Taskbook's Model Context Protocol server, minus the socket.
 *
 * The protocol (JSON-RPC: initialize, ping, tools/list, tools/call,
 * prompts/list, prompts/get, completion/complete; adapted from Planner), the
 * tool catalogue with JSON schemas that double as argument validators, every
 * tool and the prompts (with their store snapshots), over @taskbook/store. The
 * host (packages/host) frames it over HTTP at `/mcp`. See docs/MCP.md.
 */
export * from "./protocol";
export * from "./schema";
export * from "./context";
export * from "./catalog";
export * from "./prompts";
export * from "./snapshots";

import { runTool } from "./catalog";
import type { ToolContext } from "./context";
import { toolError, toolResult, type CallToolResult } from "./protocol";
import { ToolError } from "./context";

/** Run a tool and wrap the outcome as an MCP result (errors included). */
export function callTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
  options: { allowWrites: boolean },
): CallToolResult {
  try {
    return toolResult(runTool(name, args, ctx, options));
  } catch (err) {
    if (err instanceof ToolError) return toolError(err.message);
    throw err;
  }
}
