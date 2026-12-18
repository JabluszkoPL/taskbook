# AGENTS.md

Taskbook: a personal, local-first to-do app (projects, stages, tasks,
people, templates, reminders, MCP). `SPEC.md` is the source of truth. The
reference for architecture and style is `~/Projects/planner-t3` (read-only).

## Commands

```bash
pnpm install
pnpm dev           # host on :5291 + web on :5290
pnpm dev:host      # host on :5291, data in ./.dev-data
pnpm dev:web       # Vite on 127.0.0.1:5290, proxies /api and /mcp to :5291
pnpm build:web     # apps/web/dist, served by the host
pnpm dev:desktop   # Electron (its own host on :5291) + Vite on :5290 when apps/web exists
pnpm build:mac     # web build, then apps/desktop/release/Taskbook-<v>-universal.dmg
pnpm test          # every package
pnpm typecheck
pnpm lint
pnpm format
pnpm --filter @taskbook/store test -- -t "recurrence"
```

CI (`.github/workflows/ci.yml`) runs typecheck, lint, format check, tests
and the web build: main pushes on the Mikrus runner, PRs on GitHub's Ubuntu.
A release is a root `package.json` version bump on main, then `pnpm
build:mac` and `gh release create` on a Mac (docs/RELEASING.md);
`release.yml` does the same only when started by hand.

## Layout and rules

```
packages/core       pure domain (no React, DOM or Node built-ins; a test checks)
packages/contracts  REST + SSE + backup types (docs/API.md)
packages/store      SQLite behind SqliteDriver; append-only migrations
packages/mcp        MCP protocol + tools + prompts over the store (docs/MCP.md)
packages/host       HTTP: /api, /api/events, /mcp, static web, scheduler, backups
apps/web            React 18 + Vite UI over REST + SSE (below)
apps/desktop        Electron: startHost in the main process, window, menu-bar
                    item, notifications, login item (electron/main.ts)
```

- Dependencies point downward only: core, contracts <- store <- mcp <- host.
  apps/web may use core + contracts only.
- Never edit a shipped migration in `packages/store/src/schema.ts`; append.
- Every store mutation goes through `Store.mutate`: the change and its
  history events in one transaction, listeners told after commit. New
  mutations must call `tx.record(...)` and `tx.touch(...)`.
- Dates are Europe/Warsaw `YYYY-MM-DD`; use core's `dates.ts`, never local
  `Date` arithmetic.
- Tests sit next to code. Fixtures are synthetic; never real doc content or
  personal data.
- apps/desktop bundles main + preload with esbuild (`build.mjs`); its
  decisions are pure functions in `electron/logic.ts`, tested. The page only
  gets `window.taskbook = { isDesktop, version, setOpenAtLogin, update,
mini }` (`mini`: hide / showMenu / openApp, honoured only from the
  menu-bar popover).
- The MCP token lives only in `<dataDir>/mcp-token`, never in the database.

## Web app (apps/web)

- Talks to the host only through `src/lib/api.ts` (typed with
  `@taskbook/contracts`). Reuse core for parsing and dates (`parseQuickAdd`,
  `detectAttachment`, `dates.ts`); never duplicate domain rules.
- Data stays fresh without polling: `useQuery(key, fetcher, entities)`
  refetches when those entities are invalidated, by a write from this page
  (api.ts) or a host SSE `change` (`lib/live.ts`). `lib/appData.tsx` holds
  bootstrap data (projects, people, templates, settings, today).
- The task panel is `?task=<id>` in the URL (`lib/panel.ts`); SSE
  `open_task` sets it, and SSE `open_view` (a path such as `/someday`)
  navigates to a view. `/mini` (routes/MiniPage.tsx) is the menu-bar
  popover's page, outside AppShell: it opens tasks in the main window via
  `POST /api/tasks/:id/open`. Desktop hooks live in `lib/hostBridge.ts`
  (`window.taskbook`, the `taskbook:quick-add` / `taskbook:search` /
  `taskbook:navigate` events, `/?quickadd=1&text=`, `/?search=`); the
  `taskbook://` URL scheme is parsed in desktop `logic.ts`
  (docs/URL-SCHEME.md).
- Look: tokens, `ui/` kit and layout come from Planner; style against the
  CSS variables in `styles/tokens.css`, no raw colours in feature CSS.
- Every drag has a keyboard alternative (row menus, date fields).
- Undo (toast + Cmd+Z, `lib/undo.ts`): a task change the user may want back
  goes through `act.undoable(send, say)` (`lib/taskActions.ts`); its host
  route is wrapped in `undoable(...)` (`Taskbook-Undo` header, `POST
/api/undo`), and its history event must be undoable (core `undoPlan`).
- Keyboard shortcuts live in one table, `src/lib/shortcuts.ts` (the `?`
  cheat sheet lists it); add an entry there and its handler in AppShell.
  Row keys act through `useTaskActions`, like the row menus.
- Tests use a fake host (`src/test/server.ts`) and render the whole app at a
  route (`src/test/render.tsx`); the clock is fixed to 2026-12-14.
