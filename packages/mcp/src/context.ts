/**
 * What a tool runs against. Unlike Planner's (pure tools returning store
 * actions for a window to dispatch), Taskbook's tools call the store
 * directly: the host owns the database, and every write the store makes
 * records history with actor `mcp` and is broadcast to the window over SSE.
 */
import type { Store } from "@taskbook/store";

export interface ToolContext {
  store: Store;
}

/**
 * A mistake in the request (a name that matches nothing, a date in the wrong
 * place). Its message goes back to the model verbatim, so it says how to fix
 * the call, not just that it failed.
 */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}
