/**
 * @taskbook/host - the Taskbook server: REST API, SSE live events, `/mcp`,
 * static web files, the notification scheduler and backups. Call
 * {@link startHost}; see docs/API.md and docs/MCP.md.
 */
export { startHost, DB_FILE, type HostOptions, type RunningHost } from "./host";
export {
  consoleNotifier,
  type Notifier,
  type NotifierActions,
} from "./notifier";
export { NotificationScheduler, TICK_MS } from "./scheduler";
export { mcpSetup } from "./mcpToken";
export {
  JiraSync,
  JiraTokenFile,
  fetchJiraStatuses,
  testJiraConnection,
  type FetchLike,
} from "./jira";
