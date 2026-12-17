# Taskbook host API

The host (`packages/host`) serves everything on one loopback port,
`http://127.0.0.1:5291`: this REST API under `/api`, live events at
`/api/events`, the MCP endpoint at `/mcp` (see [MCP.md](MCP.md)) and the built
web app at `/`. In development the Vite server on `:5290` proxies `/api` and
`/mcp` to it.

Every type named below is exported by **`@taskbook/contracts`**
(`packages/contracts/src`: `views.ts`, `requests.ts`, `events.ts`,
`backup.ts`) or **`@taskbook/core`** (`packages/core/src/types.ts`). Use those;
this page only says what each endpoint does.

## Conventions

- JSON in and out (`content-type: application/json`). Optional fields are left
  out to keep a value; `null` clears a nullable one.
- Calendar dates `YYYY-MM-DD` and times `HH:MM` are Europe/Warsaw; reminders
  are `YYYY-MM-DDTHH:MM` (Warsaw wall time). `createdAt`, history `at`,
  notification `fireAt` are ISO instants (UTC).
- `200` with a body, `201` for a created thing, `204` with no body.
- Errors: `{ "error": { "code", "message" } }` (`ApiError`) with `400`
  `bad_request` (invalid value, broken rule), `404` `not_found`, `409`
  `conflict` (e.g. handle taken), `403` `forbidden`, `405`, `413` (body
  over 25 MB; sent with `connection: close`), `500` `internal`. `message` is
  a sentence fit to show the user. A path with broken `%` encoding is a
  `400`.
- All writes made through this API are recorded in history with actor `user`
  (imports with actor `import`).
- Security (keeps web pages out, not local programs; there is no API token,
  see [MCP.md](MCP.md#security)): the `Host` header must be loopback; a
  browser `Origin`, when present, must be loopback **on the host's own port
  or 5290** (the Vite dev server); and on `/api` a request marked
  `Sec-Fetch-Site: cross-site` is refused even without an Origin. Other
  requests get `403`.
- Validation the web app can rely on: due and reminder dates must be in the
  years 2000-2100; attachment URLs must be `http`, `https`, `mailto` or
  `slack` (`javascript:`, `file:` and others get a `400` naming the scheme).

## Live events: `GET /api/events`

Server-Sent Events. Use `EventSource("/api/events")`. Events (`LiveEvent`):

| `event:`       | data                                                                                                    | when                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hello`        | `{ type, version, at }`                                                                                 | on connect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `change`       | `ChangeEvent { actor, entities[], taskIds[], projectIds[], completed?, achievements?, unblocked?, at }` | after every committed change (UI, MCP, import, restore). `entities` from `projects, tasks, people, templates, checklists, talkingPoints, history, notifications, settings, achievements`; refetch those. `completed`: the `TaskView`s the change marked done (left out when none); the page shows an MCP completion like a click. `achievements`: `AchievementUnlock { id, unlockedAt, taskId }` for badges the change unlocked (left out when none); the page announces them. `unblocked`: `UnblockedTask { id, title, by }` for each open task the change left with no open blocker because `by` closed (left out when none); the window that closed `by` (every window, for an MCP change) says "Unblocked: <title>". |
| `notification` | `{ type, notification: Notification }`                                                                  | a notification just fired; show it (browser Notification API) and bump the bell                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `open_task`    | `{ type, taskId }`                                                                                      | open this task's panel (a desktop notification was clicked, or `POST /api/tasks/:id/open`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `open_view`    | `{ type, path }`                                                                                        | show this view of the web app, like `/someday` (the monthly Someday review notification was clicked)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `settings`     | `{ type, settings: Settings }`                                                                          | settings changed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

A `: ping` comment comes every 25 s. Events are not replayed: after a
reconnect, refetch what is on screen. At most 16 streams are kept: a new one
closes the oldest, and a stream that stops reading is dropped (EventSource
reconnects by itself).

## General

| Method | Path                    | Returns         | Notes                                                                                                                              |
| ------ | ----------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/health`           | `Health`        | `{ ok, version, schemaVersion }`                                                                                                   |
| GET    | `/api/bootstrap`        | `Bootstrap`     | version, today, `doneToday`, all projects (archived included) as `ProjectView`, people, template summaries, settings, unread count |
| GET    | `/api/agenda?days=7`    | `AgendaView`    | `overdue` ("Overdue - status unknown"), `dueToday`, `upcoming[{date,tasks}]` for the next `days` (0-60), `waiting`; tasks parked in Someday are left out                 |
| GET    | `/api/search?q=&limit=` | `SearchResults` | for Cmd+K: tasks (open first, title hits first), projects, people                                                                  |

`doneToday` is how many tasks the user marked done on `today` (the host's
Europe/Warsaw day, in the same answer), each task once, subtasks included.
It is counted from history (`task_completed` events with actor `user`), so
within a day it only grows: reopening, cancelling or deleting a task does not
lower it and completing it again does not add. Tasks created already done
(an import included) and MCP completions do not count. A backup restore
replaces history, so afterwards the count is what the backup's history gives
for today: it can go up or down. The web app celebrates every 5th one.

## Projects and stages

| Method | Path                                 | Body                    | Returns             | Notes                                                                                                 |
| ------ | ------------------------------------ | ----------------------- | ------------------- | ----------------------------------------------------------------------------------------------------- |
| GET    | `/api/projects?includeArchived=true` |                         | `ProjectView[]`     | Inbox first, then sort order. Each has `stages`, `links`, `counts`, `nextDue`, `currentStageId`       |
| POST   | `/api/projects`                      | `CreateProjectRequest`  | `ProjectView` (201) | `stages: string[]` creates them in order                                                              |
| POST   | `/api/projects/reorder`              | `ReorderRequest {ids}`  | `ProjectView[]`     | listed ids first in that order; Inbox stays first                                                     |
| GET    | `/api/projects/:id`                  |                         | `ProjectView`       |                                                                                                       |
| PATCH  | `/api/projects/:id`                  | `UpdateProjectRequest`  | `ProjectView`       | name, color, emoji, description, status (`active` / `paused` / `archived`; not for Inbox)             |
| DELETE | `/api/projects/:id`                  |                         | 204                 | deletes its tasks too (history stays); Inbox refused. The UI should prefer archiving                  |
| GET    | `/api/projects/:id/history`          | query as `/api/history` | `HistoryPage`       | the project's activity                                                                                |
| POST   | `/api/projects/:id/stages`           | `CreateStageRequest`    | `Stage` (201)       | `index` to insert at a position; optional `startDate` / `endDate`                                     |
| POST   | `/api/projects/:id/stages/reorder`   | `ReorderRequest`        | `Stage[]`           |                                                                                                       |
| PATCH  | `/api/stages/:id`                    | `UpdateStageRequest`    | `Stage`             | name, note, `startDate`, `endDate` (`null` clears; end before start is a `400`)                       |
| DELETE | `/api/stages/:id`                    |                         | 204                 | its tasks stay in the project without a stage                                                         |
| POST   | `/api/projects/:id/links`            | `AttachmentInput`       | `Attachment` (201)  | a project link (Confluence, Jira epic, Slack channel, URL). Remove with `DELETE /api/attachments/:id` |
| POST   | `/api/projects/:id/save-as-template` | `SaveTemplateRequest`   | `Template` (201)    | whole project (`kind: project`) or one `stageId` (`kind: stage`); offsets from `anchorDate`           |
| GET    | `/api/timeline?from=&to=`            | query `TimelineQuery`   | `TimelineView`      | active and paused projects (no Inbox, nothing archived) with each stage's `span`; see below           |

A stage may have its own `startDate` / `endDate` (inclusive `YYYY-MM-DD`,
either may be absent, end on or after start). A change is logged in the
project's history (`stage_changed`, undoable). Its **span** (`StageSpan
{ start, end, startDerived, endDerived }`, core `timeline.ts`) uses its own
dates where set and fills the rest from its tasks' due dates (earliest and
latest, open and done; cancelled ones do not count); `null` when it has
neither. `currentStageId` is the stage whose span holds today (when several
do, the one that started last, then the later stage). `/api/timeline` lists
every stage without `from` / `to`; with them (either may be left out) only
stages whose span overlaps that range. Templates never carry stage dates:
saving one leaves them out, creating a project from one leaves them empty.

## Tasks

| Method | Path                                 | Body                              | Returns              | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------ | ------------------------------------ | --------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/tasks?...`                     |                                   | `TaskView[]`         | query `TaskListQuery`: `project`, `stage` (id or `none`), `parent` (id or `none` = top level), `status` (comma list), `person`, `waitingOn` (a person id), `dueBefore`, `dueAfter`, `overdue`, `hasDue`, `text`, `includeDone` (default false), `blocked` (`true` = only tasks with an open blocker, `false` = only without), `someday` (`true` = only tasks parked in Someday, `false` = only others; absent = both), `sort` (`due` default, `manual`, `created`, `updated`, `title`), `limit`                                                                                  |
| POST   | `/api/tasks`                         | `CreateTaskRequest`               | `TaskView` (201)     | default project Inbox, default `dueDate` today (absent or null). `waitingOn` (a person id) makes it `waiting` on them. `someday: true` parks it (a subtask of a parked task is parked unless `someday: false`). `handles` create unknown people; `@mentions` in title/notes link (and create) people                                                                                                                                                                                                                                                                             |
| POST   | `/api/tasks/quick-add`               | `QuickAddRequest`                 | `QuickAddResponse`   | parses the line on the server; `dryRun: true` returns only `parsed` (200) for a preview, else 201 with `task`. The list's `projectId`/`stageId` apply when the line names none. The web app can also preview locally with `parseQuickAdd` from core                                                                                                                                                                                                                                     |
| POST   | `/api/tasks/bulk`                    | `BulkRequest`                     | `BulkResponse {ids}` | `postpone` / `move` / `status` / `someday` (park the open ones; returns those parked) / `schedule` (`dueDate`: bring back from Someday, or just re-date) / `delete`, one transaction                                                                                                                                                                                                                                                                                                                                                                                                                              |
| GET    | `/api/tasks/:id`                     |                                   | `TaskDetail`         | task, project, stage, parent, subtasks, people, comments (oldest first), history (newest first), `blockedBy` (every blocker, open or closed) and `blocking` (every task this one blocks), each a `TaskRef {id, title, status}`, oldest link first                                                                                                                                                                                                                                       |
| PATCH  | `/api/tasks/:id`                     | `UpdateTaskRequest`               | `TaskView`           | title, notes, draft (`""` clears it), status, waitingOn (a person id, or null), someday (`true` parks it with its open subtasks; `false` brings it back; a new `dueDate` brings it back too unless `someday: true` comes with it), projectId (clears stage unless `stageId` given), stageId, parentId, dueDate (can be moved, never removed: `null` is a `400`), dueTime, reminderAt, recurrence. Completing a repeating task creates the next occurrence; `TaskView.previous` is the done occurrence before it. The scheduler moves an open repeating task past missed dates to the latest (history `occurrences_missed`, actor `system`) |
| DELETE | `/api/tasks/:id`                     |                                   | 204                  | subtasks too; history stays                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| GET    | `/api/tasks/:id/history`             | query as `/api/history`           | `HistoryPage`        |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| POST   | `/api/tasks/:id/complete`            |                                   | `TaskView`           | status `done`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| POST   | `/api/tasks/:id/reopen`              |                                   | `TaskView`           | back to `todo`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST   | `/api/tasks/:id/postpone`            | `PostponeRequest`                 | `TaskView`           | one of `{days}`, `{weeks}`, `{nextMonday: true}`, `{to}`; relative moves count from the due date or today if overdue; `weekendAware` (default true) moves Sat/Sun to Monday                                                                                                                                                                                                                                                                                                             |
| POST   | `/api/tasks/:id/nudge`               |                                   | `TaskView`           | a `waiting` task (else `400`): adds the comment "Nudged" and moves the due (follow-up) date 2 working days on from the later of the due date and today. The web app copies the task's draft first                                                                                                                                                                                                                                                                                       |
| POST   | `/api/tasks/:id/move`                | `MoveTaskRequest`                 | `TaskView`           | `projectId`, `stageId` (null = none), `index` among the new siblings (drag and drop)                                                                                                                                                                                                                                                                                                                                                                                                    |
| POST   | `/api/tasks/:id/people`              | `AddPeopleRequest`                | `TaskView`           | `personIds` and/or `handles` (new handles create people)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| DELETE | `/api/tasks/:id/people/:personId`    |                                   | `TaskView`           |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| POST   | `/api/tasks/:id/attachments`         | `AttachmentInput`                 | `Attachment` (201)   | `{text}` auto-detects a pasted URL, Jira key or `#channel`; or give the fields                                                                                                                                                                                                                                                                                                                                                                                                          |
| PATCH  | `/api/attachments/:id`               | `UpdateAttachmentRequest`         | `Attachment`         | `{status}`: a Jira attachment's ticket status, free text copied from Jira (`"In Progress"`); `""` or `null` clears. Trimmed, at most 60 characters; `statusUpdatedAt` is stamped on every set (the same status again only refreshes it); a change is logged as `attachment_changed`. 400 for other kinds. The Jira refresh, when set up, overwrites it                                                                                                                                  |
| DELETE | `/api/attachments/:id`               |                                   | 204                  | task or project attachment                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| POST   | `/api/tasks/:id/blockers`            | `AddBlockerRequest {blockedById}` | `TaskView`           | the task is blocked by `blockedById`. An existing link is a no-op; a link to itself or one that closes a loop is a `400` naming the loop; an unknown task a `404`. Logged on the task as `blocker_added`                                                                                                                                                                                                                                                                                |
| DELETE | `/api/tasks/:id/blockers/:blockerId` |                                   | `TaskView`           | takes the link away (`blocker_removed`); `404` when there is none                                                                                                                                                                                                                                                                                                                                                                                                                       |
| POST   | `/api/tasks/:id/comments`            | `AddCommentRequest {text}`        | `Comment` (201)      |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| POST   | `/api/tasks/:id/open`                |                                   | 204                  | broadcasts `open_task` (and tells the desktop app to show its window)                                                                                                                                                                                                                                                                                                                                                                                                                   |

Rules the server enforces: subtasks are one level deep and live in their
parent's project and stage - changing a subtask's project or stage (PATCH,
move, bulk move) is a `400` unless `parentId: null` detaches it in the same
request; moving the parent carries its subtasks. A stage must belong to the
task's project; every task has a due date (today when none is given; a
task created closed gets the day it was completed); `@mentions` link people
(`@here`, `@channel`, `@everyone` never do). Quick add reads a time without
a date as today, or tomorrow once that time has passed, and a line with no
date as today. It also reads a repeat rule (`every monday`, `monthly on the
1st`, `co 2 tygodnie`; SPEC "Quick add") into `parsed.recurrence` and the
task; with no date typed the task is due on the rule's first day from then.

Waiting on someone (`Task.waitingOn`, `waitingSince`; rules in core's
`waiting.ts`): setting `waitingOn` makes the task `waiting` (a different
status in the same request is a `400`), stamps `waitingSince` unless it was
already waiting (changing the person keeps it) and links the person to the
task. Leaving `waiting` (any other status, done included) clears both;
`waiting` without a person is allowed. Removing the person from the task or
deleting them clears `waitingOn` (the task stays waiting). The due date is
the follow-up date. History kind `waiting_on_changed` (`before` / `after`:
person ids), undoable.

Someday (`Task.someday`; rules in core's `someday.ts`): a parked task keeps
its due date but is never due: it is left out of `/api/agenda` (so Today,
Upcoming and the menu-bar count), `overdue` filters, project
`counts.overdue` / `counts.dueToday` and `nextDue` (`counts.someday` counts
the parked open tasks), stage spans and `/api/timeline`, the 1:1 "worth
raising" lists and every notification and digest. Parking a task parks its
open subtasks; bringing it back (`someday: false`, or any change of its due
date) brings back its parked subtasks, a subtask due before the task moving
to the task's date. A new subtask of a parked task (or an open task made
one) is parked. A parked
repeating task is not caught up; its next occurrence is not parked. History
kinds `moved_to_someday` and `task_scheduled` (`before` / `after`: the
flag), undoable. Quick add parks a line whose last word is `someday`,
`kiedyś` or `kiedys` (`QuickAddResult.someday`, token kind `someday`).

Blocked by: any two tasks may be linked (other projects, subtasks), never a
task to itself or in a loop. `TaskView.openBlockers` lists the blockers that
are still open; a task with any is blocked. When a task is marked done or
cancelled, every open task it was the last open blocker of gets a
`task_unblocked` event (with the actor of that change). Reopening the
blocker blocks them again, silently. A repeating task's next occurrence
starts without links; a link to a repeating blocker stays on the occurrence
it was made with, so completing that one resolves it. Deleting a task drops
its links (`blocker_removed` on each task it blocked).

## People

| Method | Path              | Body                  | Returns        | Notes                                                                        |
| ------ | ----------------- | --------------------- | -------------- | ---------------------------------------------------------------------------- |
| GET    | `/api/people`     |                       | `PersonView[]` | by name, with `openTaskCount` and `openPointCount` (open 1:1 talking points) |
| POST   | `/api/people`     | `CreatePersonRequest` | `Person` (201) | handle made from the name if omitted; 409 when taken                         |
| GET    | `/api/people/:id` |                       | `PersonDetail` | the person, their open tasks and `waitingOn` (tasks waiting on them)         |
| PATCH  | `/api/people/:id` | `UpdatePersonRequest` | `Person`       |                                                                              |
| DELETE | `/api/people/:id` |                       | 204            | unlinks from tasks; deletes their talking points                             |

### 1:1 talking points

A person's "Talk about" list. `TalkingPointView` is a `TalkingPoint { id,
personId, text, taskId, done, doneAt, sortOrder, createdAt, updatedAt }`
with `task: TaskRef | null` (the linked task while it exists). Text is
single-spaced, 1-1000 characters; at most 200 open points per person.
Every change is a history event on the person (`talking_point_added`,
`_changed`, `_discussed`, `_reopened`, `_deleted`,
`talking_points_reordered`), with the linked task's id when there is one,
and a `talkingPoints` change.

| Method | Path                                           | Body                                                  | Returns                                          | Notes                                                                                                                                                                              |
| ------ | ---------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/people/:id/talking-points?discussed=all` |                                                       | `TalkingPointList { personId, open, discussed }` | `open` in order; `discussed` newest first, those checked in the last 30 days (Warsaw dates), or every one with `discussed=all`                                                     |
| POST   | `/api/people/:id/talking-points`               | `AddTalkingPointRequest { text?, taskId? }`           | `TalkingPoint` (201)                             | last of the open ones. With `taskId` the text defaults to the task's title; 409 when that task is already on the person's open list                                                |
| POST   | `/api/people/:id/talking-points/reorder`       | `ReorderTalkingPointsRequest { ids }`                 | `TalkingPointList`                               | `ids`: every open point of the person, once, in the new order                                                                                                                      |
| PATCH  | `/api/talking-points/:id`                      | `UpdateTalkingPointRequest { text?, done?, taskId? }` | `TalkingPoint`                                   | `done: true` checks it off (sets `doneAt`); `false` puts it back, last of the open ones. `taskId: null` unlinks; 409 when an open point would link a task already on the open list |
| DELETE | `/api/talking-points/:id`                      |                                                       | 204                                              |                                                                                                                                                                                    |

## Templates

| Method | Path                                | Body                               | Returns                       | Notes                                                                                                                                                                       |
| ------ | ----------------------------------- | ---------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/templates`                    |                                    | `TemplateSummary[]`           | the seeded "Feature release" example can be deleted                                                                                                                         |
| POST   | `/api/templates`                    | `CreateTemplateRequest`            | `Template` (201)              | `stages: TemplateStage[]` (blueprints with `offsetDays`, `weekend: keep/friday/monday`, `time`, `people` handles, `attachments`, `subtasks`). A stage named `""` = no stage |
| GET    | `/api/templates/:id`                |                                    | `Template`                    |                                                                                                                                                                             |
| PATCH  | `/api/templates/:id`                | `UpdateTemplateRequest`            | `Template`                    | any of name, description, kind, stages (replaced whole)                                                                                                                     |
| DELETE | `/api/templates/:id`                |                                    | 204                           |                                                                                                                                                                             |
| POST   | `/api/templates/:id/apply`          | `ApplyTemplateRequest`             | `ApplyTemplateResponse` (201) | into `projectId`; with `stageId` all tasks go there, else stages matched by name or created; dates from `anchorDate`                                                        |
| POST   | `/api/templates/:id/create-project` | `CreateProjectFromTemplateRequest` | `ApplyTemplateResponse` (201) | new project (name defaults to the template's)                                                                                                                               |

## Checklists

Reusable lists of subtasks (`Checklist { id, name, items: { title, notes? }[], createdAt, updatedAt }`).

| Method | Path                               | Body                                          | Returns                                                     | Notes                                                                                                                                                                     |
| ------ | ---------------------------------- | --------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/checklists`                  |                                               | `Checklist[]`                                               | by name; the seeded "Release checklist" example can be deleted                                                                                                            |
| POST   | `/api/checklists`                  | `CreateChecklistRequest`                      | `Checklist` (201)                                           | `name`, `items` (default none; a title may not be empty, empty notes are dropped; at most 200)                                                                            |
| GET    | `/api/checklists/:id`              |                                               | `Checklist`                                                 |                                                                                                                                                                           |
| PATCH  | `/api/checklists/:id`              | `UpdateChecklistRequest`                      | `Checklist`                                                 | any of name, items (replaced whole)                                                                                                                                       |
| DELETE | `/api/checklists/:id`              |                                               | 204                                                         | subtasks added from it stay                                                                                                                                               |
| POST   | `/api/checklists/:id/apply`        | `ApplyChecklistRequest { taskId }`            | `ApplyChecklistResponse { taskId, taskIds, skipped }` (201) | items become subtasks of a top-level task, due with it; items already a subtask (ignoring case and spacing), or repeated in the list, are skipped and listed in `skipped` |
| POST   | `/api/tasks/:id/save-as-checklist` | `SaveChecklistRequest { name, includeDone? }` | `Checklist` (201)                                           | the task's subtasks in order (done ones unless `includeDone: false`, never cancelled ones); 400 when it has none                                                          |

## History

`GET /api/history?project=&task=&since=&until=&before=&limit=` ->
`HistoryPage { events, nextBefore }`. Newest first. `since` / `until` take a
date (whole Warsaw day, midnight to midnight, DST included) or an ISO
instant. Page with `before=<nextBefore>`.
Each `HistoryEvent`: `seq`, `at`, `actor` (`user` / `mcp` / `import`), `kind`
(`HistoryKind`), `entity`, `entityId`, `projectId`, `taskId`, `summary` (a
sentence such as "Due date changed from 2026-12-11 to 2026-12-14"), `before`,
`after`.

History is kept for 14 days and at most the newest 2000 events
(`HISTORY_RETENTION` in core); the host prunes the rest at start and on each
scheduler tick.

`POST /api/history/:id/undo` -> 204. Puts the fields the event changed back
(task title, notes, draft, status, waiting on, due, reminder, repeat, project, stage,
parent; project, stage and person fields), recorded as a new change. `400`
when the kind cannot be undone (core's `undoPlan` returns null), `409` when
the entity changed since or is gone. Undoing a completion of a repeating
task reopens it; the next occurrence it created stays.

## Achievements

`GET /api/achievements` -> `AchievementList { achievements, stats }`. Every
badge of core's `ACHIEVEMENTS` catalog in order, as `AchievementView { id,
title, description, emoji, category, secret, unlockedAt, progress }`; a
locked secret one says `???`. `progress` is `{ value, target }` for a locked
counted badge, else null. `stats` (`AchievementStats`): total, today,
projectsToday, currentStreak, bestStreak, bestDay, recurring, byAssistant.

Badges are judged in the transaction that marks tasks done (actor `user` or
`mcp`), from the completion log: each task's first completion, kept forever
(history keeps 14 days). Times of day are Europe/Warsaw. Unlocks are never
taken back; a backup carries them and a restore adds them to what is there.

## Notifications

| Method | Path                                | Returns            | Notes                                                  |
| ------ | ----------------------------------- | ------------------ | ------------------------------------------------------ |
| GET    | `/api/notifications?unread=&limit=` | `NotificationList` | fired notifications, newest first, plus `unread` count |
| POST   | `/api/notifications/:id/read`       | 204                |                                                        |
| POST   | `/api/notifications/read-all`       | `{ marked }`       |                                                        |

Kinds: `due` (due date at due time, 09:00 when none), `reminder`,
`daily_digest` / `overdue_digest` (weekdays at the digest time; `overdue_`
when anything is overdue; not sent when nothing is due or overdue),
`someday_review` (no task: on the first Monday of each month at the digest
time, "N tasks in Someday - worth a look?"; one per Warsaw month; not sent
when Someday is empty; clicking it opens `/someday`, via `open_view`).
Tasks parked in Someday never notify and are not in the digest. The
scheduler ticks every 30 s; each notification is stored with a unique key so
it fires once, across restarts too; the digest is one per Warsaw day, even
if its time is moved later that day. Only the last 24 h are caught up after
the app was closed. A due or reminder moment that had already passed when it
was set does not fire; other edits (notes, title) don't affect it. Quiet weekends silences `due` on Sat/Sun.

## Settings and MCP

| Method | Path                | Body                          | Returns          | Notes                                                                                                                                                                                                                                                                                                                                                                       |
| ------ | ------------------- | ----------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/settings`     |                               | `Settings`       | `appearance`, `taskRows: compact \| twoLine`, `notifications {due, reminder, digest, digestTime, quietWeekends, somedayReview}`, `openAtLogin`, `mcp {enabled, allowWrites}`, `doneTasks {mode: countdown \| untilTomorrow, seconds: 1-60, highlight: subtle \| medium \| strong}`, `celebrations {enabled, sound, volume}`, `jira {enabled, site, email, refreshMinutes: 15 \| 30 \| 60}` |
| PATCH  | `/api/settings`     | `SettingsPatch`               | `Settings`       | partial, nested objects merged; unknown keys refused                                                                                                                                                                                                                                                                                                                        |
| GET    | `/api/mcp`          |                               | `McpInfo`        | `enabled`, `allowWrites`, `url`, `token`, and `setup.{claudeCode, codex, json}` ready to copy                                                                                                                                                                                                                                                                               |
| POST   | `/api/mcp/token`    |                               | `McpInfo`        | New token: clients with the old one are locked out                                                                                                                                                                                                                                                                                                                          |
| GET    | `/api/jira`         |                               | `JiraInfo`       | the `jira` settings plus `hasToken`, `active` (enabled, email and token), `syncing`, `lastSync: JiraSyncResult \| null` (`at`, `ok`, `message`, `checked`, `changed`, `missing` keys) and `nextSyncAt`. Never the token                                                                                                                                                     |
| POST   | `/api/jira/token`   | `SetJiraTokenRequest {token}` | `JiraInfo`       | saves the Atlassian API token to `<dataDir>/jira-token` (0600); refreshes at once when active                                                                                                                                                                                                                                                                               |
| DELETE | `/api/jira/token`   |                               | `JiraInfo`       | forgets the token; refreshes stop                                                                                                                                                                                                                                                                                                                                           |
| POST   | `/api/jira/refresh` |                               | `JiraInfo`       | refresh now and wait for it; `lastSync` is this run (a failure is `ok: false` with a message, not an error status)                                                                                                                                                                                                                                                          |
| POST   | `/api/jira/test`    | `TestJiraRequest {token?}`    | `JiraTestResult` | signs in once (`GET /rest/api/3/myself`) with the saved site and email and `token`, or the saved token: `ok`, `message`, `displayName`, `emailAddress`. Stores nothing; a failure is `ok: false`, not an error status                                                                                                                                                       |

`jira`: the host reads ticket statuses from `site` with `email` and the saved
API token every `refreshMinutes` (default 30), for Jira links on open tasks
and live projects; see SPEC.md "Jira status refresh". Saving `jira` refreshes
at once when active. `site` is `""` until set (`""` clears it); a bare Jira
key added as a link gets the URL `<site>/browse/<key>`, or none without a
site. A database that never set a site takes the one most of its Jira links
point at when it opens.

`openAtLogin` is only stored here; the desktop app applies it.
`celebrations` is only stored here too; the web app plays them. `volume` is
`low`, `medium` or `high`; the defaults are `enabled` true, `sound` false,
`volume` `medium`. A database or backup from before the group reads the
defaults.

## Import and backup

| Method | Path                    | Body                    | Returns              | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------ | ----------------------- | ----------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST   | `/api/import/markdown`  | `ImportMarkdownRequest` | `ImportReport`       | the Google Doc's Markdown export. `dryRun` defaults to **true** (preview: same counts, nothing written). Idempotent per (project, stage, title, due). Report: `parsed` counts, `created`, `existingTasks`, per-project rows, `skipped` lines with reasons (duplicates within the document, links with a refused scheme, and tasks that could not be created, e.g. a date before 2000; the rest still imports). Links on project/stage-level lines become project links. Only title `@mentions` create people |
| GET    | `/api/backup`           |                         | `BackupFile`         | download (`content-disposition: attachment`). Never contains the MCP token                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| POST   | `/api/backup/restore`   | `BackupFile`            | `RestoreResponse`    | replaces all data in one transaction (a bad file changes nothing); today's snapshot is refreshed first                                                                                                                                                                                                                                                                                                                                                                                                       |
| GET    | `/api/backup/snapshots` |                         | `SnapshotInfo[]`     | daily snapshots in `<dataDir>/backups`, newest first, 14 kept                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | `/api/backup/snapshots` |                         | `SnapshotInfo` (201) | take (or refresh) today's snapshot now                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

A restore takes the backup's settings through the PATCH validation one value
at a time, groups key by key: a value that does not pass, or a key this
version does not know, reads its default, and the other values of its group
are still restored. `mcp` is never taken from a backup; it stays this Mac's.
History is replaced too, so `doneToday` then follows the backup's. A
backup from before stage dates restores with none (a pair with the end before
the start is dropped).
`taskBlockers` (the blocked-by links) may be missing from an older backup;
links to a task the backup lacks, self-links, repeats and loops are dropped.
`talkingPoints` may be missing from an older backup: the restore then keeps
the talking points already here for the people it restores (and reports no
`talkingPoints` count). A point whose person the backup lacks, without text,
or with a repeated id is dropped; a link to a task it lacks is cleared.

## Data dir

`<dataDir>/taskbook.sqlite` (database), `<dataDir>/mcp-token` (0600),
`<dataDir>/backups/taskbook-YYYY-MM-DD.json`. Standalone: `./.dev-data`.
Packaged app: `~/Library/Application Support/Taskbook/`.
