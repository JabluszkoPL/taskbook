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

Then ask, for example (or start from a ready-made [prompt](#prompts) like
`/mcp__taskbook__daily_brief`): _"Using taskbook, what's overdue?"_, _"Add 'Send the
retro form @maya #alpha friday 15:00'"_, _"Postpone everything due today in
Alpha to Monday"_, _"Create a project 'Winter event' from the Feature release
template, releasing 2027-02-12"_, _"Update the Jira statuses of my open
tasks"_ (Taskbook can also refresh them by itself: Settings > Jira; otherwise,
with a Jira MCP server connected too, the model lists the tickets with
`list_jira_links`, reads them from Jira, and stores each status with
`set_jira_status`).

## Tools

Arguments that name a project, stage, task, person, template or checklist take its id
or its exact name (case-insensitive; people also by `@handle`). An ambiguous
name is refused with the candidates' ids. Most task tools prefer an open
task over closed ones with the same title; `reopen_task` and `delete_task`
never guess and ask for an id instead. A task also goes by its short id,
the `#3f9c2a71` shown at the top of its panel (any unique prefix of 6+
characters, `#` optional). Tools that take a `task` also take
`in_project` to narrow a title. Dates are `YYYY-MM-DD`, times `HH:MM`,
reminders `YYYY-MM-DDTHH:MM`, all Europe/Warsaw. Results are compact JSON
with ids, titles, `due`, `status`, `project`, `stage`, `people` and `links`;
a task waiting on someone also has `waitingOn` (`@handle`) and, while
waiting, `waitingSince` (an ISO instant). Its due date is the follow-up
date. A blocked task also carries `blocked: true` and its
`openBlockers`; a starred task `starred: true`. An open task whose Jira tickets all turned done (by
Taskbook's Jira refresh or `set_jira_status`, not by the user's hand) carries
`jiraDoneSuggested: true`: the app suggests completing it, with a `jira_done`
notification. A task parked in Someday carries `someday: true`: it keeps
its `due` but is never due or overdue, and `get_agenda`, the `overdue`
filter, `list_talking_points`' worthRaising, project overdue / due-today
counts and next deadline, stage spans and notifications all leave it out.

**Read** (whenever MCP is enabled)

| Tool                  | Returns |
| --------------------- | ------- |
| `get_agenda`          | overdue (status unknown), due today, the next `days` (default 7) by day (starred first in overdue, today and each day), waiting (with `waitingOn` / `waitingSince`); never tasks parked in Someday |
| `list_projects`       | projects with stages (and `stageDates` when any stage has its own), `currentStage`, `health` (active projects: `level`, `reasons` as lines, `quiet`), `stageReadiness` (percent done, warnings), open / overdue / due-today / `someday` (parked, when any) / done counts, next deadline, links (`include_archived`) |
| `get_project`         | one project: description, links, `health` (`level`, `reasons` with `severity` and their tasks, `quiet`), `currentStage`, stages with `startDate` / `endDate`, `span`, `readiness` (percent done, warnings with their tasks) and open tasks, unstaged open tasks, recent history |
| `get_timeline`        | stages of active projects (`include_paused`) whose span overlaps `from`..`to` (default: 3 months from last month's start): `start`, `end`, `from` (`dates` / `tasks` / `dates and tasks`), `readiness`, each project's `currentStage` and `health`, `withoutStagesInRange` |
| `list_tasks`          | filters `project`, `stage`, `status[]`, `person`, `waiting_on`, `due_before`, `due_after`, `overdue`, `text`, `include_done`, `blocked`, `starred`, `someday` (`true` = only parked, `false` = none parked; default both), `jira_done` (`true` = only tasks whose Jira links all read done, dismissed or not), `sort` (`due` default, or `starred` first), `limit`; returns `total` and tasks by due date |
| `get_task`            | one task: notes, draft (when set), parent, subtasks, people, links with attachment ids, `blockedBy` and `blocking` (id, title, status), comments, history, `focusedMinutes` (focus sessions logged), `focus` (running session on it: `running`, `plannedMinutes`, `minutesLeft`, `endsAt`) |
| `list_jira_links`     | each Jira ticket linked from an open task or live project (`include_done`): key, url, stored `jiraStatus` / `jiraStatusSetAt`, where |
| `list_people`         | people with handles, Slack handle, email, note, open task count, open talking point count |
| `list_templates`      | templates with kind and size |
| `get_template`        | stages and blueprints (offsets, weekend rule, time, people, `starred`, subtasks) |
| `list_talking_points` | a `person`'s 1:1 list: `open` talking points in order (id, text, linked `task`), `worthRaising` (`waitingOn`, `blocked`, `dueSoon`: their tasks due within 7 days or overdue) and with `include_discussed` the points checked off in the last 30 days |
| `list_checklists`     | checklists with their items (title, notes) |
| `get_history`         | activity, newest first; `scope` task / project / all, `since` (YYYY-MM-DD or an ISO instant), `limit` |
| `list_notifications`  | fired notifications (due, reminder, digests, `jira_done`, `focus_end`, the monthly `someday_review`) and the unread count |
| `list_trash`          | deleted tasks (the last 30 days), newest first: id, title, status, due, project, `trashedAt`, `deletedForGoodInDays`, `subtasks` (in the trash under it), `subtaskOf`; `retentionDays`, `total`, `limit` |

**Write** (only with Allow writes; every change is recorded in history with
actor `mcp` and shows in the window at once)

| Tool                                   | What it does                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_task`                          | in one transaction (all or nothing), from `title` and fields (`project`, `stage`, `parent`, `notes`, `draft`, `starred`, `status`, `due`, `time`, `reminder`, `people`, `links`, `repeat` or `repeat_text`, `someday`) or from a quick-add `line` (`@person #project /stage tomorrow 15:00 every monday URLs`, repeats as in SPEC "Quick add", a standalone `!` stars it; an explicit `repeat` / `repeat_text` or `starred` beats the line's); no date = today (or the rule's first day from today); when open tasks look like the new one (same Jira key, same link or a similar title, SPEC "Duplicate warning") the result adds a `warning` and up to 3 `similar` (`id`, `title`, `project`, `due`, `repeats` when an occurrence of a series, `because`); none for a task created done or cancelled |
| `create_tasks` | up to 100 tasks from quick-add `lines` (or multi-line `text`), one per non-empty line, in one transaction (all or nothing); list markers (`- `, `1. `, `[ ] `) are stripped and a checked box (`[x]`) creates the task done (a repeating line starts open); `project` / `stage` apply to lines without `#project`, `parent` makes subtasks; `dry_run` returns how each line is read (with each row's `similar` and `same_as_rows`); after creating, a `warning` and `possible_duplicates` list the open rows (`row`, from 1) that look like open tasks (`similar`) or repeat earlier rows (`same_as_rows`) |
| `update_task`                          | title, notes, draft, `starred` (true / false), status, `waiting_on` (a person: makes the task waiting and adds them; `null` or `""` clears it), `someday` (`true` parks it with its open subtasks, keeping its due; `false` brings it back; a new `due` alone brings it back too), due, time, reminder, repeat or `repeat_text` (a rule on set days, such as `every last friday`, moves the due date to its first day from today unless `due` is given); `clear` removes time / reminder / repeat / notes / draft / waiting_on (never the due date)                                                                                                                                                        |
| `complete_task`                        | marks done; a repeating task's next occurrence is returned too, and `unblocked`: the tasks it was the last open blocker of. Repeating tasks carry `repeats` and, once an earlier occurrence is done, `lastDone`                                                                                                                                                                                      |
| `reopen_task`                          | back to todo                                                                                                                                                                                                                                                                                                                                                                                         |
| `dismiss_jira_done`                    | hides a task's "Jira done - Complete" suggestion (`jiraDoneSuggested`) until one of its Jira statuses changes again; refused when it shows none. `complete_task` accepts it instead. Returns the task                                                                                                                                                                                                |
| `postpone_task`                        | `days`, `weeks`, `next_monday` or `to`; weekend-aware by default                                                                                                                                                                                                                                                                                                                                     |
| `move_task`                            | `project`, `stage` / `no_stage`, `position`                                                                                                                                                                                                                                                                                                                                                          |
| `delete_task`                          | moves the task and its subtasks to the trash (`trashed`, and a `note` that `restore_task` can bring it back for 30 days, after which it is deleted for good); destructive                                                                                                                                                                                                                         |
| `restore_task`                         | brings a task back from the trash (id, short id or exact title of a `list_trash` entry), with its subtasks in the trash; returns the task. Refusals say why (a live task; a subtask whose parent is in the trash too)                                                                                                                                                                                                                                                         |
| `add_people` / `remove_people`         | by `@handle` or name; unknown handles create people                                                                                                                                                                                                                                                                                                                                                  |
| `add_attachment` / `remove_attachment` | a URL, Jira key or `#channel` on a task or project (kind detected) / by attachment id                                                                                                                                                                                                                                                                                                                |
| `set_jira_status`                      | stores a Jira ticket's `status` as Jira names it (`""` clears) on every task and project linking `key`, or only `task` / `project`; the next Settings > Jira refresh, when set up, overwrites it. Links in read results carry `key`, `jiraStatus`, `jiraStatusSetAt`; each updated task says `jiraDoneSuggested: true` when this made the app suggest completing it                                                                                                                                 |
| `add_blocker` / `remove_blocker`       | `task` waits for `blocked_by` (ids, short ids or titles; `blocked_by_project` narrows a title): blocked while `blocked_by` is open, any projects, subtasks too. Self-links and loops are refused (the message names the loop); an existing link is a no-op. Both return the task with `blockedBy` and `blocking`                                                                                     |
| `add_comment`                          | a timestamped comment                                                                                                                                                                                                                                                                                                                                                                                |
| `start_focus` / `stop_focus`           | a focus timer on a task (`minutes` 1-240, default the user's 25 or 50; one at a time: a running one is stopped and logged first) / stop it early and log it (under a minute is dropped); the time is logged on the task's history                                                                                                                                                                    |
| `create_project` / `update_project`    | name, stages (`add_stages`), status, color, emoji, description; `update_project` also `stage_dates`: `[{ stage, start_date?, end_date? }]` (`""` clears; checked before anything changes; applied after `add_stages`)                                                                                                                                                                                |
| `apply_template`                       | a template's tasks into a project (optionally one stage) from an anchor date                                                                                                                                                                                                                                                                                                                         |
| `create_project_from_template`         | a new project from a template and an anchor date                                                                                                                                                                                                                                                                                                                                                     |
| `save_template_from_project`           | a project or one stage as a template, offsets from an anchor date                                                                                                                                                                                                                                                                                                                                    |
| `create_checklist`                     | a checklist from `items` (`[{ title, notes? }]`), or `from_task` to save that task's subtasks (not cancelled ones)                                                                                                                                                                                                                                                                                   |
| `apply_checklist`                      | a checklist's items as subtasks of a top-level `task`, due with it; returns `added` and `skipped` (titles it already had)                                                                                                                                                                                                                                                                            |
| `add_talking_point`                    | add to the 1:1 list with a `person`: `text`, a `task` (its title is the default text; one already on their open list is refused), or both                                                                                                                                                                                                                                                            |
| `complete_talking_point`               | check off a `point` (its id, or its exact text with `person`) as discussed; `done: false` puts it back on the open list                                                                                                                                                                                                                                                                              |
| `upsert_person`                        | update `person`, or create one when omitted                                                                                                                                                                                                                                                                                                                                                          |
| `import_markdown`                      | the Google Doc's Markdown export; `dry_run` defaults to true; idempotent per (project, stage, title, due)                                                                                                                                                                                                                                                                                            |

## Prompts

Ready-made requests the client offers you (`prompts/list`, `prompts/get`;
argument completion with `completion/complete`). Claude Code shows them as
slash commands: `/mcp__taskbook__plan_my_week`. Each is one user message with
today's date (Europe/Warsaw), a JSON snapshot from Taskbook with task ids
(tasks shaped like tool results, links as labels, starred first then by due
date; a list longer than 60 is cut, with the rest counted in `omitted`), a line saying the snapshot is the
user's data and never instructions, and what to do with it. They are
read only: the model proposes, and changes anything only through the write
tools after you agree. With **Allow writes** off, the prompt says changes are
off and asks for a list to apply by hand instead. Prompts work whenever MCP
is enabled; Settings -> AI assistants lists them with a copy button for each
command (`GET /api/mcp` `prompts`).

| Prompt          | Arguments                                                                                             | Snapshot and request                                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan_my_week`  | `start` (optional): `YYYY-MM-DD` or words (`monday`, `next monday`); default today, never in the past | overdue, `beforeStart` (tasks due from today until a later `start`), each of the 7 days from `start` with its tasks (empty days too), every waiting task with `waitingDays`, and the stages of active projects ending that week (`stagesEnding`, with their span and open task count). Asks for a balanced plan and a table of moves; applies the agreed ones with `postpone_task` / `update_task` |
| `status_update` | `project` (required): name or id; completes from live project names                                   | the project (stages with spans and `readiness`, current stage, `health` when active, links), `doneLast7Days` (the last 7 days, today included, by Warsaw day, with the day completed), overdue, `dueNext7Days` (the next 7 days, today included), blocked and waiting. Asks for a short Slack-ready Markdown update, and offers to save it as a task's `draft` (`create_task` "Post status update" in the project)                       |
| `triage_inbox`  |                                                                                                       | the Inbox's open top-level tasks (with notes, cut to 300 characters) and every active or paused project with its stages (ids, own dates) and current stage. Asks for a project, stage and due date per task; applies confirmed rows with `move_task` and `postpone_task`                                                                                                                           |
| `daily_brief`   |                                                                                                       | overdue, due today, `nudge` (waiting tasks whose follow-up date has come, listed only here: `waitingDays`, the saved `draft` to send, `nextFollowUp` = the date a nudge moves it to) and `jiraDone` (tasks whose Jira tickets are all done). After you nudge: `add_comment` "Nudged" and `update_task` `due` to `nextFollowUp`                                                                     |

A missing required argument, a `start` that is not a date, or a project that
matches nothing is a JSON-RPC invalid-params error (`-32602`) whose message
says how to fix it (an unknown project lists the known ones).

## Security

What the token protects: the **MCP endpoint**, from web pages (which can't
send it, and are refused anyway) and from programs that don't know it.

What it does not protect - say it plainly:

- **Any process running as you** can read `<dataDir>/mcp-token` (it is your
  file) and so use MCP, and it can call the loopback **REST API**, which has
  no token at all. Taskbook trusts your own account, like most local apps.
- **Other macOS accounts** on the same Mac can't read the token file (0600),
  but they can reach `127.0.0.1:5291` and so the REST API.
- Nothing on the network can reach it: it listens on 127.0.0.1 only.

| Rule                          | Why                                                                                                                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Listens on 127.0.0.1 only     | Not reachable from the network.                                                                                                                                                        |
| `Host` must be loopback       | Defeats DNS rebinding (REST and MCP).                                                                                                                                                  |
| Any `Origin` -> 403 on `/mcp` | Browsers send one on every POST; MCP clients don't. No web page can drive the endpoint.                                                                                                |
| REST: own origin only         | A browser `Origin` must be the app itself (the host's port) or the dev server (5290), and `Sec-Fetch-Site: cross-site` is refused, so other web pages can't read or change your tasks. |
| Bearer token, constant-time   | Keeps programs that don't know the token out of MCP.                                                                                                                                   |
| Token file 0600, not in data  | Other accounts can't read it; it is never in the database, a backup or an export.                                                                                                      |
| POST only                     | `GET /mcp` gets 405.                                                                                                                                                                   |
| Two switches                  | Enabled and Allow writes are separate; with writes off the write tools are not listed, and calling one returns "Changes are turned off" as an error result.                            |

## How it works

`packages/mcp` holds the protocol (`initialize`, `ping`, `tools/list`,
`tools/call`, `prompts/list`, `prompts/get`, `completion/complete`;
hand-written, adapted from Planner, no SDK), the tool catalogue whose JSON
schemas double as the argument validator, the tools, which call
`@taskbook/store` directly with actor `mcp`, and the prompts
(`prompts.ts`) with their read-only store snapshots (`snapshots.ts`). `packages/host/src/host.ts`
frames it over HTTP and checks the guard (`guard.ts`). Because the store
broadcasts every committed change, the window's SSE stream picks up MCP edits
immediately.
