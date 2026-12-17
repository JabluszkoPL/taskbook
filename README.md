# Taskbook

A personal, local-first to-do app for a producer: projects with stages and
links, tasks with due dates, reminders, people, Slack / Jira links, subtasks,
repeat rules, comments and full history, templates, notifications, an import
from the old Google Doc, JSON backups, and an MCP endpoint for Claude Code and
Codex. See [SPEC.md](SPEC.md).

Status: the backend (packages) and the web UI (`apps/web`) are built; the Mac
app (`apps/desktop`) wraps them.

## Run

Needs Node 22.13+ (for `node:sqlite` without a flag; developed on Node 26) and
pnpm 11.

```bash
pnpm install
pnpm dev             # host on :5291 + web app (Vite) on http://127.0.0.1:5290
```

Or one at a time:

```bash
pnpm dev:host        # http://127.0.0.1:5291, data in ./.dev-data
pnpm dev:web         # http://127.0.0.1:5290, proxies /api and /mcp to :5291
curl http://127.0.0.1:5291/api/health
```

Without Vite, build the web app once and the host serves it:

```bash
pnpm build:web       # -> apps/web/dist
pnpm start:host      # open http://127.0.0.1:5291
```

In a browser tab (no Mac app), allow notifications in Settings ->
Notifications to get them while the tab is open.

Environment overrides for the standalone host: `TASKBOOK_DATA_DIR`,
`TASKBOOK_PORT`, `TASKBOOK_WEB_DIR` (defaults to `apps/web/dist` when built).

```bash
pnpm test            # all packages and the web app
pnpm typecheck
pnpm lint
pnpm format          # format:check in CI
pnpm build:web
```

## Using it

- **Quick add**: `N` anywhere (or the field atop every list). One line:
  `Send deck @jess #alpha /beta tomorrow 15:00 https://...` - the preview
  shows what was understood before Enter saves it.
- **Today** starts with "Overdue - status unknown": Confirm done, Reschedule
  or Close each one. Then today, the next 7 days and what is waiting.
- **Task panel**: click a row (Enter on a focused row). Every field saves on
  change; paste a Slack / Jira / any link to attach it; `@` autocompletes
  people in the People field and in notes and comments.
- **Projects**: List (drag rows to reorder or move between stages; the row
  menu has Move up / down / to stage), Board (by stage or status), Calendar
  (drag to re-date), History, Settings (stages, links, templates, archive).
- **Keyboard**: `?` lists every shortcut. `N` new, `Cmd+K` or `/` palette,
  `J` / `K` or arrows move between rows, `Enter` open, `X` done, `T` due
  today, `S` snooze a day (skips weekends), `Shift+S` postpone menu, `G`
  then `T` / `U` / `A` / `P` / `H` go to a view, `Space` / `Cmd`-click /
  `Shift`-click select for bulk actions, `F2` rename, `Esc` clears the
  selection, then closes the panel.

## Mac app

```bash
pnpm dev:desktop     # Electron against the dev servers (data in ./.dev-data)
pnpm build:mac       # builds apps/web (if present), then the unsigned app:
                     # apps/desktop/release/Taskbook-<version>-arm64.dmg
                     # and -x64.dmg (Apple Silicon, Intel), with a .zip each
```

The app runs the host in its main process on `127.0.0.1:5291` with data in
`~/Library/Application Support/Taskbook`, stays in the menu bar when the window
closes, shows native notifications and applies the Open at login setting.

**Background mode.** Opened at login (Settings -> Open at login), or with
`open -g -a Taskbook --args --hidden`, the app starts the host (so `/mcp` is
up) and the menu-bar item, but no window. The Dock icon follows the window:
it is there while the window is open and goes when you close it; the app
keeps running in the menu bar until Quit. Opening Taskbook again (Dock,
Spotlight, the menu-bar item, a notification) shows the window; a second
`--hidden` start does nothing. An update installed while no window is open
relaunches in the background too. The main process never shows a
free-standing modal dialog (that stops Node's event loop, so the host stops
answering): dialogs are sheets on the window, and a failed start - say port
5291 taken - posts a notification and exits instead of waiting on a box. A
port held by another Taskbook makes the new copy leave quietly.

Installing an unsigned build: [apps/desktop/FOR-TESTERS.md](apps/desktop/FOR-TESTERS.md).

Releases: bump `version` in the root `package.json` and push to `main`; CI
builds and publishes the GitHub release. See [docs/RELEASING.md](docs/RELEASING.md).
Icons are drawn by `pnpm --filter @taskbook/desktop icons`.
Under Node 26 Electron's own install step does not unpack its binary;
apps/desktop's postinstall (`scripts/ensure-electron.mjs`) unpacks it from
Electron's download cache.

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
| `@taskbook/web`      | React 18 + Vite UI (`apps/web`): Today, Upcoming, All tasks, projects (list, board, calendar), task side panel, people, templates, history, notifications, Cmd+K, settings |

MIT.
