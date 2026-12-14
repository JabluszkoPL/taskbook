# AI assistants (MCP)

Taskbook is a [Model Context Protocol](https://modelcontextprotocol.io)
server, so Claude Code, Codex and other MCP clients on the same Mac can read
your agenda, projects and tasks and - when writes are allowed - add, update,
postpone and complete them. It runs inside the host, so it works whenever
Taskbook (or `pnpm dev:host`) is running.

- Endpoint: `http://127.0.0.1:5291/mcp`
- Transport: Streamable HTTP, stateless subset: one JSON-RPC message per
  `POST`, one JSON reply (`202` for a notification). No sessions, no
  server-sent events on this endpoint. Protocol versions 2024-11-05 to
  2025-11-25.
- Auth: `Authorization: Bearer <token>`.

## Setup

Settings -> MCP shows the switches, the token and copy buttons
(`GET /api/mcp` returns the same, see [API.md](API.md)):

- **Enabled** (default on): the endpoint answers at all.
- **Allow writes** (default on): write tools are listed and run. Off = read
  only; write tools are not even listed, and are refused if called.
- **New token**: replaces the token; clients set up with the old one get
  `401` until set up again.

The token lives in `<dataDir>/mcp-token` (owner-only, 0600), never in the
database, a backup or an export. Standalone (`pnpm dev:host`) that is
`./.dev-data/mcp-token`.

**Claude Code**

```bash
claude mcp add --transport http --scope local taskbook http://127.0.0.1:5291/mcp --header "Authorization: Bearer <token>"
```

**Codex**

```bash
export TASKBOOK_MCP_TOKEN="<token>"   # put this in your shell profile
codex mcp add taskbook --url http://127.0.0.1:5291/mcp --bearer-token-env-var TASKBOOK_MCP_TOKEN
```

**JSON** (Cursor, VS Code, a project's `.mcp.json`)

```json
{
  "mcpServers": {
    "taskbook": {
      "type": "http",
      "url": "http://127.0.0.1:5291/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Then ask, for example: _"Using taskbook, what's overdue?"_, _"Add 'Send the
retro form @maya #alpha friday 15:00'"_, _"Postpone everything due today in
Alpha to Monday"_, _"Create a project 'Winter event' from the Feature release
template, releasing 2027-02-12"_.

## Tools

Arguments that name a project, stage, task, person or template take its id
or its exact name (case-insensitive; people also by `@handle`). An ambiguous
name is refused with the candidates' ids. Tools that take a `task` also take
`in_project` to narrow a title. Dates are `YYYY-MM-DD`, times `HH:MM`,
reminders `YYYY-MM-DDTHH:MM`, all Europe/Warsaw. Results are compact JSON
with ids, titles, `due`, `status`, `project`, `stage`, `people` and `links`.

**Read** (whenever MCP is enabled)

| Tool                 | Returns                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| `get_agenda`         | overdue (status unknown), due today, the next `days` (default 7) by day, waiting                  |
| `list_projects`      | projects with stages, open / overdue / due-today / done counts, next deadline, links (`include_archived`) |
| `get_project`        | one project: description, links, stages with their open tasks, unstaged open tasks, recent history |
| `list_tasks`         | filters `project`, `stage`, `status[]`, `person`, `due_before`, `due_after`, `overdue`, `text`, `include_done`, `limit`; returns `total` and tasks by due date |
| `get_task`           | one task: notes, parent, subtasks, people, links with attachment ids, comments, history           |
| `list_people`        | people with handles, Slack handle, email, note, open task count                                    |
| `list_templates`     | templates with kind and size                                                                       |
| `get_template`       | stages and blueprints (offsets, weekend rule, time, people, subtasks)                              |
| `get_history`        | activity, newest first; `scope` task / project / all, `since`, `limit`                             |
| `list_notifications` | fired notifications and the unread count                                                           |

**Write** (only with Allow writes; every change is recorded in history with
actor `mcp` and shows in the window at once)

| Tool                           | What it does                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `create_task`                  | from `title` and fields (`project`, `stage`, `parent`, `notes`, `status`, `due`, `time`, `reminder`, `people`, `links`, `repeat`) or from a quick-add `line` (`@person #project /stage tomorrow 15:00 URLs`) |
| `update_task`                  | title, notes, status, due, time, reminder, repeat; `clear` removes fields                        |
| `complete_task`                | marks done; a repeating task's next occurrence is returned too                                   |
| `reopen_task`                  | back to todo                                                                                     |
| `postpone_task`                | `days`, `weeks`, `next_monday` or `to`; weekend-aware by default                                 |
| `move_task`                    | `project`, `stage` / `no_stage`, `position`                                                      |
| `delete_task`                  | deletes with subtasks (history stays); destructive                                               |
| `add_people` / `remove_people` | by `@handle` or name; unknown handles create people                                              |
| `add_attachment` / `remove_attachment` | a URL, Jira key or `#channel` on a task or project (kind detected) / by attachment id    |
| `add_comment`                  | a timestamped comment                                                                            |
| `create_project` / `update_project` | name, stages (`add_stages`), status, color, emoji, description                              |
| `apply_template`               | a template's tasks into a project (optionally one stage) from an anchor date                    |
| `create_project_from_template` | a new project from a template and an anchor date                                                 |
| `save_template_from_project`   | a project or one stage as a template, offsets from an anchor date                                |
| `upsert_person`                | update `person`, or create one when omitted                                                      |
| `import_markdown`              | the Google Doc's Markdown export; `dry_run` defaults to true; idempotent per (project, title, due) |

## Security

| Rule                         | Why                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Listens on 127.0.0.1 only    | Not reachable from the network.                                                           |
| `Host` must be loopback      | Defeats DNS rebinding.                                                                    |
| Any `Origin` -> 403          | Browsers send one on every POST; MCP clients don't. No web page can drive the endpoint.   |
| Bearer token, constant-time  | Keeps out other programs and accounts on the Mac, which can open a loopback socket too.   |
| Token file 0600, not in data | Never in the database, a backup or an export.                                             |
| POST only                    | `GET /mcp` gets 405.                                                                      |
| Two switches                 | Enabled and Allow writes are separate; with writes off the write tools are not listed.    |

## How it works

`packages/mcp` holds the protocol (`initialize`, `ping`, `tools/list`,
`tools/call`; hand-written, adapted from Planner, no SDK), the tool catalogue
whose JSON schemas double as the argument validator, and the tools, which
call `@taskbook/store` directly with actor `mcp`. `packages/host/src/host.ts`
frames it over HTTP and checks the guard (`guard.ts`). Because the store
broadcasts every committed change, the window's SSE stream picks up MCP edits
immediately.
