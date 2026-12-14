# AGENTS.md

Taskbook: a personal, local-first to-do app (projects, stages, tasks,
people, templates, reminders, MCP). `SPEC.md` is the source of truth. The
reference for architecture and style is `~/Projects/planner-t3` (read-only).

## Commands

```bash
pnpm install
pnpm dev:host      # host on :5291, data in ./.dev-data
pnpm test          # every package
pnpm typecheck
pnpm lint
pnpm format
pnpm --filter @taskbook/store test -- -t "recurrence"
```

## Layout and rules

```
packages/core       pure domain (no React, DOM or Node built-ins; a test checks)
packages/contracts  REST + SSE + backup types (docs/API.md)
packages/store      SQLite behind SqliteDriver; append-only migrations
packages/mcp        MCP protocol + tools over the store (docs/MCP.md)
packages/host       HTTP: /api, /api/events, /mcp, static web, scheduler, backups
apps/web, apps/desktop   not built yet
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
- The MCP token lives only in `<dataDir>/mcp-token`, never in the database.
