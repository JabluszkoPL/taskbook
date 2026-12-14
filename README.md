# Taskbook

A personal, local-first to-do app for a producer: projects with stages and
links, tasks with due dates, reminders, people, Slack / Jira links, subtasks,
repeat rules, comments and full history, templates, notifications, an import
from the old Google Doc, JSON backups, and an MCP endpoint for Claude Code and
Codex. See [SPEC.md](SPEC.md).

Status: the backend (packages) is built; the web UI (`apps/web`) and the Mac
app (`apps/desktop`) are next.

## Run

Needs Node 22.13+ (for `node:sqlite` without a flag; developed on Node 26) and
pnpm 11.

```bash
pnpm install
pnpm dev:host        # http://127.0.0.1:5291, data in ./.dev-data
curl http://127.0.0.1:5291/api/health
```

Environment overrides for the standalone host: `TASKBOOK_DATA_DIR`,
`TASKBOOK_PORT`, `TASKBOOK_WEB_DIR` (defaults to `apps/web/dist` when built).

```bash
pnpm test            # all packages
pnpm typecheck
pnpm lint
pnpm format
```

## Docs

- [docs/API.md](docs/API.md) - REST endpoints and live events (SSE)
- [docs/MCP.md](docs/MCP.md) - MCP tools and client setup
- [AGENTS.md](AGENTS.md) - layout and rules for contributors

## Packages

| Package              | What                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `@taskbook/core`     | pure domain: types, Warsaw dates, quick-add parser, mentions, links, postpone, recurrence, templates, history diff, Google Doc importer |
| `@taskbook/contracts`| REST, SSE and backup types shared by host and web                                              |
| `@taskbook/store`    | SQLite (`node:sqlite`) store; every mutation writes history in the same transaction             |
| `@taskbook/mcp`      | MCP JSON-RPC protocol and tool catalogue                                                        |
| `@taskbook/host`     | HTTP server: REST, SSE, `/mcp`, static web, notification scheduler, backups (`startHost`)       |

MIT.
