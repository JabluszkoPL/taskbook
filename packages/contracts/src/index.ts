/**
 * @taskbook/contracts - the REST + SSE contract between the host and the web
 * app. Types only (plus two tiny helpers); docs/API.md lists the endpoints.
 */
export * from "./views";
export * from "./requests";
export * from "./events";
export * from "./backup";
export * from "./focus";

/** The host listens here (API, built web app, `/mcp`). */
export const DEFAULT_HOST_PORT = 5291;
/** Vite dev server; proxies `/api` and `/mcp` to the host. */
export const DEV_WEB_PORT = 5290;
export const API_PREFIX = "/api";
export const EVENTS_PATH = "/api/events";
export const MCP_PATH = "/mcp";
/**
 * Response header on a write the page can take back: an opaque token for
 * `POST /api/undo` (docs/API.md "Undo").
 */
export const UNDO_HEADER = "taskbook-undo";
