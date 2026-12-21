# Taskbook - spec

A personal, local-first to-do app. It replaces a to-do list kept in a Google
Doc. One user, one Mac. English UI.

Reference implementation for architecture, code style and design:
**`~/Projects/planner-t3`** (Planner). Read its `AGENTS.md`,
`docs/ARCHITECTURE.md`, `docs/MCP.md`, `apps/web/src/styles/tokens.css`,
`global.css`, `components/layout/*`, `components/ui/*`, `packages/mcp/src/*`,
`packages/db/src/driver.ts`, `node.ts`, `schema.ts` and
`apps/desktop/electron/*` before writing the matching part here. Copy and adapt
freely (it is the same author, MIT): the look (tokens, sidebar, cards, chips,
modals, toasts, light/dark/system theme), the hand-written MCP protocol, the
SqliteDriver abstraction over `node:sqlite`, the Electron main/preload/build
setup and electron-builder config, and the conventions (strict TS, small
packages, tests next to code, append-only migrations). Do not modify
planner-t3.

## Shape

pnpm monorepo (pnpm 11, Node >= 22.5, TS strict, Vitest, ESLint 9, Prettier),
scripts like Planner's (`dev`, `test`, `typecheck`, `lint`, `format`,
`build:mac`).

```
packages/core       pure domain: types, dates, quick-add parser, mentions,
                    link detection, templates, recurrence, history diffing,
                    Google Doc markdown importer. No React, DOM or Node.
packages/contracts  REST + SSE types shared by host and web.
packages/store      SQLite via a SqliteDriver interface (node:sqlite),
                    append-only migrations, repositories. Every mutation
                    writes its history event(s) in the same transaction.
packages/mcp        MCP JSON-RPC (adapted from Planner) + tool catalog over
                    the store. No sockets.
packages/host       Node http server: REST API, SSE live events, /mcp,
                    static web files, notification scheduler (notifier
                    injected), JSON backup export/import. Runs standalone
                    (`pnpm dev:host`, data in ./.dev-data) and inside Electron.
apps/web            React 18 + Vite UI. Talks to host over REST + SSE only.
apps/desktop        Electron: starts host in the main process on
                    127.0.0.1:5291, window loads it, menu-bar (tray) icon
                    with the Mini Today popover, keeps running when the
                    window closes, native
                    notifications, open-at-login toggle, `taskbook://`
                    links. `pnpm build:mac`
                    -> unsigned .dmg like Planner.
```

Ports: host 5291 (API, built web, `/mcp`); Vite dev 5290 proxying `/api` and
`/mcp` to 5291. Packaged data: `~/Library/Application Support/Taskbook/taskbook.sqlite`.

Dependencies point downward only (core, contracts <- store <- mcp <- host <-
desktop; web depends on core + contracts only).

## Domain

Calendar days are Europe/Warsaw. Dates are `YYYY-MM-DD`, times `HH:MM`.

- **Project**: name, color, emoji/icon, description, status (active / paused /
  archived), ordered **stages** (e.g. Pre-production, Beta, Release; a project
  may have none), **links** (Confluence, Jira epic, Slack channel, any URL),
  sort order. A built-in "Inbox" project for unsorted tasks.
- **Stage**: name, note, order, and optional planned **start** and **end**
  dates (inclusive; either may be absent; end on or after start). Its
  **span** is its own dates where set, the rest from its tasks' due dates
  (earliest and latest, open and done; cancelled ones and ones parked in
  Someday do not count); a stage
  with neither has no span. A project's **current stage** is the one whose
  span holds today (when several do, the one that started last, then the
  later stage). Templates never carry stage dates: saving one leaves them
  out, a project created from one starts without them (spans come from its
  tasks). A stage's **readiness** is done / (open + done) of its top-level
  tasks (subtasks are steps of their parent and do not count; cancelled ones
  never do), shown as a percent rounded down (100% only when all are done;
  none with nothing to count). Its **warnings**, each listing the open tasks
  behind it: "Ends in N days, M open" (also "Ends today" / "tomorrow") when
  the span's end (own or derived) is at most 3 days away with tasks open;
  "Ended N days ago, M open" once the end has passed with tasks open;
  "Slipping: K due after the stage ends" when the stage has its own end date
  and open tasks are due after it. Archived projects show no readiness.
- **Project health**: every active project (not paused, archived or the
  Inbox) is "On track", "At risk" or "Off track" (success / warning /
  danger tones), the first rule that matches:

  | Level     | When                                                                                                                                                                    |
  | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Off track | a stage with its own end date has ended with tasks still open (its "Ended" warning), or 3 or more open tasks are overdue                                                |
  | At risk   | 1 or 2 open tasks are overdue, a stage is slipping, an open task has been blocked by an open task for more than 3 days, or a task has been waiting for more than 7 days |
  | On track  | none of these                                                                                                                                                           |

  Each reason lists its tasks ("Beta ended 4 days ago, 2 open", "3 tasks
  overdue", "Beta slipping: 2 tasks due after it ends", "1 task blocked for
  over 3 days", "1 task waiting for over 7 days"). Overdue counts every open
  task due before today, subtasks and waiting ones (a passed follow-up date)
  included. A stage that only ends soon ("Ends in 2 days") does not count,
  nor does one whose end comes from its tasks' due dates having "ended":
  that end is its last due date, so its open tasks are simply overdue.
  Blocked time runs from the oldest link to a still-open blocker. A project
  with no change for 14 days or more (no history event other than the
  system's, such as a recurring roll-over or a Jira status refresh) is also
  **Quiet**: a note beside the level that does not change it. The health
  shows as a toned dot and label on Projects cards, in the project page
  header and on Timeline project rows; with reasons it is a button whose
  menu lists each reason over its tasks (picking one opens it).
- **Task**: title, notes (plain text / light markdown), draft (optional text
  prepared ahead to paste somewhere else, such as a Slack message or a reply:
  it shows on the task's row and board card as a chip that copies
  the whole draft in one click; its `@mentions` link nobody; it carries over
  to the next occurrence of a repeating task and through templates), star
  (a priority flag, off by default: starred tasks come first within each
  group of Today (overdue, today, each of the next days) and Upcoming (each
  day) and within each stage of a project's List, manual order kept inside;
  the next occurrence of a repeating task keeps it; template blueprints
  carry it; backups keep it, older backups restore without), status (todo / doing /
  waiting / done / cancelled), waiting on (optional: the person a waiting
  task waits on, and when the wait started; setting the person makes the
  task waiting and links the person to it; leaving waiting, done included,
  clears both; waiting without a person is allowed; changing the person
  keeps the start; removing the person from the task, or deleting them,
  clears it; the due date is the follow-up date), someday (below), project, stage (optional), due date (always
  set: today when none is given, so every task shows up in the agenda; it can
  be moved but never removed; a task created already closed, by an import,
  gets the day it was completed; tasks left undated by older builds or
  backups are dated the same way when the store opens or a backup is
  restored), due time (optional; absent = 09:00 for reminders), reminder (optional
  explicit datetime), people (person ids), attachments, parent task (subtasks,
  one level), sort order, recurrence (optional, see Repeats below), blocked
  by (other tasks it waits for, below), createdAt, updatedAt, completedAt.
- **Repeats**: a task's rule is one of
  - daily; weekly on weekdays; every N days;
  - monthly on day N, on the Nth weekday (1st-4th or last: "every 2nd Tue",
    "every last Fri") or on the last day, each optionally every M months
    (quarterly = 3);
  - N days, weeks or months after done.

  Completing a repeating task creates the next occurrence, dated from the
  previous due date (never before today). One occurrence is open at a time:
  when later dates of the rule pass too (time away), the open one moves to
  the latest of them, so only that one is shown and notifies, and marking it
  done covers the missed ones. An "after done" rule is the exception: its
  next occurrence counts from the day it was completed (Europe/Warsaw), and
  it never catches up. Repeating tasks are marked in lists with their rule
  and when the previous occurrence was done. A rule this build cannot read
  (from a newer backup) is dropped on restore.
- **Someday / Maybe**: a task can be parked in Someday (a flag; it keeps
  its due date). A parked task is never due: it is left out of Today,
  Upcoming, the project Calendar, the Overdue group (and the `overdue`
  filter), notifications and digests, project cards' next deadline and
  counts of what is due (overdue, due today; cards count parked tasks
  separately), stage spans and the timeline, stage readiness and project health, the
  menu-bar count, Mini Today, the MCP prompts' due lists and the 1:1 "worth
  raising" lists (the duplicate warning still names it, with "Someday" in place of its
  date). "Schedule" brings it back with a picked date
  (today by default); any change of its due date also brings it back.
  Parking a task parks its open subtasks; bringing it back brings back its
  parked subtasks, one due before the task moving to the task's date; a new
  subtask of a parked task, or an open task made one, is parked. A parked
  waiting task offers no Nudge. The Someday count (the monthly review)
  counts a subtask parked with its parent once, with the parent. A parked repeating task is not
  caught up; completing it makes a next occurrence that is not parked.
  Backups keep the flag (an older backup has none parked).
- **Blocked by**: a link "task A is blocked by task B" (A waits for B). Any
  two tasks may be linked, in any projects, subtasks too; never a task to
  itself or in a loop (refused with a message naming the loop); adding a
  link again changes nothing. A task is blocked while at least one blocker is
  open (not done or cancelled). When a blocker is done or cancelled and that
  leaves an open task with no open blocker, the task gets an "unblocked"
  history event, with the actor who closed the blocker. A repeating task's
  next occurrence does not inherit its blockers; a link to a repeating
  blocker stays on the occurrence it was made with, so completing that
  occurrence resolves it. A task in the trash blocks nothing, but its links
  stay, so restoring it brings them back; they still count for the loop
  check (named "(in the trash)") and can be removed. Deleting either task
  forever drops the link (logged on the blocked task). Backups keep the links.
- **Person**: display name, handle (`@jess`, unique, from the name), optional
  Slack handle, email, note. Created automatically from a new `@mention`;
  mentions in a task's title or notes link the person to the task. No real
  Slack/Google integration. Deleting a person removes them from every task
  and deletes their talking points (the confirmation says so).
- **Talking point** (1:1 agenda, "Talk about"): something to raise at the
  next 1:1 with a person: text (single-spaced, up to 1000 characters),
  created time, done + done time, optional linked task (the task's title is
  the default text; a task already on that person's open list is refused;
  deleting the task only unlinks the point). Open points (at most 200 per
  person) keep their order; checking one off makes it "discussed", shown for
  30 days (Warsaw dates); unchecking puts it last of the open ones. Every
  change is in history (on the person, and on the linked task). Backups keep
  points; restoring a backup from before them keeps the points already
  there for the people it restores.
- **Attachment** (on a task or a project): kind `slack_channel` (name like
  `#alpha-beta-test`, optional URL), `slack_message` (permalink, optional
  channel, author, quoted text), `jira` (key ->
  `<Jira site>/browse/KEY`, the site from Settings > Jira; no site = a key
  without a URL), `link` (url + title).
  Pasting a URL auto-detects the kind: `*.slack.com/archives/<C...>/p<ts>` ->
  slack_message, `*.slack.com/archives/<C...>` -> slack_channel, Jira browse
  URL or bare `ABC-123` -> jira, else link. Shown as chips that open the URL,
  with an icon per kind: original glyphs that hint at Slack and Jira (not
  their logos), and a page with waves for a link to a Confluence page
  (`*.atlassian.net/wiki/...` or a `confluence.` host).
  A `jira` attachment can carry its ticket's **status** (free text as Jira
  names it: "In Progress", "Code Review", "Done") and when it was last set.
  Taskbook reads it from Jira by itself when Settings > Jira is set up (below);
  an LLM can also set it over MCP, or the user by hand in the task panel; setting the same status
  again only refreshes the time, a change is logged in history (not undoable).
  The chip shows it as a small badge, toned by common workflow words (done /
  closed = success, in progress / review / QA = accent, blocked / on hold =
  warning, else muted), with the set time in its tooltip. A repeating task's
  next occurrence keeps it; backups keep it.
  **Jira done**: when a Jira link's status changes to a done-like one (the
  success words: done, closed, resolved...) from any source but the user's
  own hand in the panel (the Jira refresh, MCP), and every Jira link on that
  open task now reads done, Taskbook suggests completing it: a `jira_done`
  notification "ABC-1 is Done - complete <task title>?" whose click opens
  the task (Settings > Notifications "Jira done", default on), and on its
  row, board card and panel a "Jira done" suggestion with Complete (marks it
  done in one click) and Dismiss (hides it until a Jira status on the task
  changes again). Each link remembers the status it suggested for, so one
  transition suggests once (the next refresh finding the same status does
  not repeat it); any later status change forgets it, except a move between
  done-like statuses while it shows (Resolved -> Closed: no second
  notification), and closing the task ends it. The first status read for a
  new link does not count (linking an already-done ticket suggests nothing). A repeating task's next occurrence keeps the statuses but not the
  suggestion; backups keep it.
- **Comment**: text on a task, with time. Part of the task's history.
- **History event**: log of every change (kept 14 days, newest 2000; field
  changes can be undone from the list) (task created, renamed,
  status changed, waiting on changed, moved to Someday, scheduled from
  Someday, completed, reopened, starred / unstarred, notes or draft changed, due date changed from X to Y, moved to
  stage / project, person added / removed, attachment added / removed, Jira
  status changed, blocker added / removed, unblocked, comment, focused
  (a focus session's time, "Focused 25 min"),
  moved to trash, restored, deleted forever, template applied, checklist
  created / changed / deleted / applied, talking point added / changed /
  discussed / reopened / deleted / reordered, project created / changed, stage renamed or its start / end date set, changed or cleared). Each event: entity,
  project, actor (`user` or `mcp` or `import`, or `system` when Taskbook
  catches up a repeating task), time, before/after summary.
  Shown per task, per project and globally.
- **Template**: name, description, kind `project` (several stages) or `stage`
  (one list). Contains stages, each with task blueprints: title, notes, draft, star,
  offset in days from the anchor date (may be negative, weekend-aware option:
  shift to Friday/Monday), optional time, people, attachments, subtasks.
  Actions: create a project from a template with an anchor date; apply a stage
  template into an existing project/stage with an anchor date; save an
  existing project or stage as a template (offsets from a chosen anchor). Seed
  one generic example template ("Feature release": Pre-production, Production,
  Beta, Release) that can be deleted.
- **Checklist**: a reusable list of subtasks ("snippet"): name and ordered
  items (title, optional notes). Applying one to a top-level task adds its
  items as that task's subtasks, due with the task, in checklist order,
  skipping items whose title (ignoring case and spacing) the task already has
  as a subtask in any status, or that repeat in the list; applying it again
  adds nothing new. A subtask cannot take one (subtasks are one level). A
  task's subtasks (done ones too, cancelled ones not) can be saved as a new
  checklist. Seed one generic example once ("Release checklist": Smoke test,
  Update changelog, Tag build, Announce release) that can be deleted.
  Backups keep checklists; restoring a backup from before them keeps the
  checklists already there. There is no quick-add token for checklists.
- **Notification**: stored rows (id, task, kind `due` / `reminder` /
  `overdue_digest` / `daily_digest` / `jira_done` / `focus_end` /
  `someday_review`, title, body, fireAt, deliveredAt, readAt)
  so restarts never duplicate. They reach the user only as system
  notifications (native in the Mac app, browser ones otherwise).

## Features

- **Quick add** (button + global shortcut `N`, and in every list): one line,
  parsed in core: `@name` -> people, `#project` (fuzzy) -> project,
  `/stage` -> stage, dates in English and Polish, case and diacritics
  ignored (core `dateText.ts`): `today`, `tomorrow`, `day after tomorrow`,
  weekdays (`friday`, `next fri`, `this fri`), `next week`, `next month`,
  `end of week`, `this weekend`, `+3d`, `in 2 weeks`, `3 days from now`,
  `YYYY-MM-DD`, `DD.MM(.YYYY)`, `DD/MM(/YYYY)`, `Dec 20`, `20th of
December`, `the 5th`; Polish `dziś`, `dzisiaj`, `jutro`, `do jutra`,
  `pojutrze`, `w piątek`, `do czwartku`, `w przyszły piątek`, `za tydzień`,
  `za 3 dni`, `w przyszłym tygodniu`, `koniec miesiąca`, `20 grudnia`; a
  connecting word (`on`, `by`, `due`, `w`, `do`, `na`) goes with the date;
  `📅 YYYY-MM-DD`; no date typed = today; time `HH:MM`, `3pm`, `o 15:30`;
  repeat rules (core `repeatText.ts`, same folding): `every day`, `daily`,
  `every weekday` / `every workday` (Mon-Fri), `every monday`,
  `every mon and thu`, `every mon, wed, fri`, `weekly` (on the due date's
  weekday), `every week`, `every 2 weeks` / `biweekly` (every 14 days),
  `every 3 days`, `monthly` (on the due date's day), `every month`,
  `every month on the 5th`, `monthly on the 1st`, `every 3 months` /
  `quarterly`; the Nth weekday: `every 2nd tuesday`, `every first monday of
  the month`, `every second tuesday of the month` (plain `every second
  tuesday` means every other one in English, so it is not this rule), `every last friday`, `last friday of every month`,
  `monthly on the 3rd wed`, `every 3 months on the last friday`,
  `first monday of every quarter`; the last day: `every month on the last
  day`, `monthly on the last day`, `end of every month`, `last day of every
  month`; after done (only a days, weeks or months rule followed by `after
  done`, `after completion`, `after finishing (it)`, at the end of the line or
  before its date; after a weekday, Nth-weekday, last-day or fixed-day rule
  the words stay in the title): `every 2 weeks after done`,
  `every 3 days after completion`, `every month after done`,
  `weekly after done`; Polish `codziennie`, `co dzień`, `w dni robocze`,
  `co poniedziałek`, `w każdy poniedziałek`, `co pon i czw`, `co tydzień`,
  `co 2 tygodnie`, `co 3 dni`, `co miesiąc`, `co 3 miesiące`, `co kwartał`,
  `w każdy drugi wtorek miesiąca`, `co ostatni piątek miesiąca`,
  `ostatni piątek każdego miesiąca`, `co kwartał w pierwszy poniedziałek`,
  `ostatniego dnia miesiąca`, `co miesiąc ostatniego dnia`,
  `na koniec każdego miesiąca`, `co 2 tygodnie od wykonania`,
  `co 3 dni po wykonaniu` (`do ostatniego dnia miesiąca` is a deadline and
  `z ostatniego dnia miesiąca` a reference, not repeats). Rows and the preview word them as `Every 2nd Tue`,
  `Every last Fri`, `Last day of month`, `Every 2 weeks after done`.
  A date typed too is the first occurrence; else it is the first day the
  rule falls on from today (from tomorrow when a time alone has passed).
  "every monday" is never also the date "monday", and `w piątek` alone stays
  a date. The bare adjectives (`daily`, `weekly`, `biweekly`, `monthly`,
  `quarterly`) count only at the end of the line or right before its date,
  so "Prepare daily report" keeps its title. An explicit repeat (MCP
  `repeat`) beats the line's.
  `someday` (Polish `kiedyś` / `kiedys`, same folding) parks the new task in
  Someday, only as the last word of what is left once the other tokens are
  taken out (so "Someday report" keeps its title, "Learn the piano someday
  #alpha" is parked) and never when it would be the whole title; the
  preview shows "Someday" in place of the implied date.
  A `!` standing alone (`Fix crash ! tomorrow`) stars the task and leaves
  the title; a `!` inside a word or a URL (`Wow!`, `!important`, `!!`)
  stays. URLs -> attachments. Show a live preview of what was parsed before
  saving (a star token for `!`), the repeat in the same words as on task
  rows.
  **Many lines at once** (core `quickAddLines.ts`): pasting several lines,
  or Shift+Enter for a new line, makes a batch, one task per non-empty line,
  each parsed on its own (a `!` stars that line's task). A leading list marker is stripped (`- `, `* `,
  `+ `, `• `, dashes, `1. `, `1) `, `[ ] `, `- [ ] `, `☐`); Markdown rules
  (`---`, `* * *`) are skipped; a checked box (`[x]`, `- [x] `, `☑`, `☒`,
  `✅`, `✔`) creates the task done, except on a line with a repeat rule,
  which starts the series open. A single line stays as typed (its marker
  too); line breaks with nothing to add show no preview. The preview turns into a list of rows (title
  and chips, Done for a ticked line), each with a remove button, under a
  header "7 tasks" and a "Project for lines without #project" picker that
  defaults to the list's project (the project page quick add was opened on;
  else the Inbox); the list's stage goes with that project only. Enter (or
  "Add 7 tasks") creates them all in one request and one transaction, each
  with its own history, then a toast "Added 7 tasks"; all or nothing, so a
  line with nothing left for a title creates none. At most 100 lines: more
  shows a message and adds nothing. Works in the dialog and in every list;
  in a subtask list `#project` and `/stage` are not read.
  **Duplicate warning** (core `similar.ts`): once typing pauses (250 ms),
  quick add asks the host (`POST /api/tasks/similar`, one request for the
  line, or for the batch rows not asked about yet) for open tasks (not done
  or cancelled) that look like the same work, and shows up to 3 under the
  preview or the row: "Similar open task: <title> - <project> - <due>",
  "(repeats)" after an occurrence of a repeating series. A task matches
  when it shares a Jira key (a Jira link on both, or a link on one and the
  key in the other's title; a key in both titles only when its project,
  `ABC` of `ABC-12`, is one a stored Jira link uses, so `UTF-8` or
  `COVID-19` is just a word), shares a link (URL or Slack message; scheme
  and host case and a trailing `/` ignored; Slack channels do not count),
  or has a similar title: both titles folded (case, diacritics), with URLs,
  `@mentions`, `#tags`, `/stage` words, times and punctuation removed (a
  stored title keeps its dates: "Monday standup" is not "Tuesday standup";
  the typed line's date is already read out), then compared as word sets
  without small words (`the`, `a`, `to`, `for`, `about`, `of`, `in`, `on`,
  `at`, `and`, `with`; `i`, `w`, `z`, `na`, `do`, `o`, `za`, `dla`, `się`;
  all words when only those are left): Dice coefficient >= 0.8, or every
  word of the shorter one (3 words or more) in the other; never when the
  only words that differ are numbers ("Read chapter 5" / "Read chapter
  6"). A Jira key stays one word, so `ABC-12` and `ABC-13` differ.
  Strongest first: Jira key, link, then title score. In a batch a row that
  repeats an earlier row also says "Same as line 2", and the header counts
  the possible duplicates. The warning is a status the field is described
  by (screen readers hear it). It is asked again when tasks change (one is
  completed, say); an answer that arrives after the text changed is
  dropped. Clicking a match opens it in the task panel; in the quick-add
  dialog that closes the dialog but keeps its text, which the next quick
  add brings back (a subtask list keeps its text per parent the same way).
  The warning never blocks adding: Enter still adds. A failed check shows
  nothing. MCP `create_task` / `create_tasks` return the same matches as a
  warning.
- **Views** (Planner-style sidebar): Today (first "Overdue - status unknown",
  then Today, then the next 7 days, then Waiting grouped by the person waited
  on, nobody named last; rows show "Waiting on Maya · 3d"; a waiting task
  due today or overdue has a "Nudge" action that copies its draft if it has
  one, adds the comment "Nudged" and moves the follow-up date 2 working days
  on), Upcoming (grouped by day, ~4 weeks), Someday (`/someday`, sidebar
  and Cmd+K: parked tasks grouped by project in sidebar order, a subtask
  parked with its parent shown under it; each row says "Someday" in place
  of its date and has Schedule - Today, Tomorrow, Next Monday, Pick date -
  in place of Postpone; its quick add parks what it adds), All tasks (filters: project,
  person, status, starred, has due, text search; sort: due date, starred
  first (then due date), manual, newest, recently changed, title), Projects (cards with counts and
  next deadline, the current stage and the health badge), Timeline (below), Project page, People (the list shows each
  person's open task and open 1:1 point counts; the person page starts with
  "Next 1:1" - open talking points: add with Enter, check off, edit in place,
  reorder by drag or the up / down buttons and Alt+Up / Alt+Down, delete; a
  point's linked task opens on click - then "worth raising": tasks waiting on
  them, their blocked open tasks and their other open tasks due within 7
  days or overdue (never tasks parked in Someday), each once and opening on click; "Copy agenda" copies
  Markdown (the points as a checklist, then those three lists) for pasting
  into chat or a doc; checked points sit under a collapsed "Discussed (n)"
  for 30 days, uncheck to put one back. Then what waits on them and their
  open tasks),
  Templates (tabs Templates and Checklists: `/templates/checklists` lists
  checklist cards with their first items; a checklist's page
  `/templates/checklists/:id` edits its name and items - add (Enter, or
  paste several lines), edit title and notes, reorder by drag or the up /
  down buttons and Alt+Up / Alt+Down, remove - saved with Save, and deletes
  it after a confirmation), History (global activity feed, filter by project / date),
  Trash (below), Achievements, Notifications, Settings.
- **Project page**: header (emoji, name, status, health, links and Slack
  attachments as chips, description), tabs **List** (grouped by stage, drag to reorder and
  to move between stages, collapse stages, done items hidden behind "Show
  done"; each stage header shows its readiness as a slim bar with the
  percent, and its warnings as toned badges whose menu lists the tasks behind
  them, picking one opens it; tasks parked in Someday sit in a "Someday (n)"
  group at the bottom, collapsed until opened, the choice remembered per
  project), **Board** (parked cards say "Someday" in place of their date;
  columns = stages, or toggle columns
  = status; drag cards; in stage mode each column header has the readiness
  bar and warnings too),
  **Calendar** (month grid of due dates; drag a task to another day re-dates
  it; there is no "No date" list since every task has a date; parked tasks
  are not shown), **History** (project activity), **Settings** (stages CRUD + reorder,
  each stage's start and end date (optional; an end before the start is
  refused) and its readiness bar, save as template, archive).
- **Timeline** (`/timeline`, sidebar and Cmd+K): one row group per active
  project (paused ones behind a "Show paused" toggle; archived and the Inbox
  never; each project's name has its health badge), each stage a
  horizontal bar over week columns, a today line, and a
  range of three months from the start of last month with previous / next
  month and Today buttons. Bars from the stage's own dates are solid; spans
  derived from task due dates are lighter and dashed (only the derived end,
  when the stage has one own date); a stage with no span says "No dates",
  one outside the range says when it runs. The current stage is marked
  "now". A thin fill along the bottom of a bar shows the stage's readiness
  (the share of its tasks done, as a share of the drawn bar; not a position
  in time); a stage with warnings has a toned alert icon by its name whose
  menu names them and lists their tasks (picking one opens it). Clicking a
  bar or a project's name opens the project; dates are
  edited in the project's Settings (no dragging).
- **Task detail** (side panel like a Notion page peek): editable title, status,
  "Waiting on" person picker with `@` autocomplete (and how long it has
  waited),
  due date + time picker, quick postpone buttons (+1 day, +1 week, next
  Monday, pick date; weekend-aware) and "Someday" (park it; for a parked
  task instead "In Someday: not due until scheduled." with Schedule -
  Today, Tomorrow, Next Monday, Schedule... - in place of postpone; rows
  have "Move to Someday" / "Schedule..." in their menu too), reminder, project + stage selectors,
  people chips with `@` autocomplete (add / remove, create new person; each
  chip, and the "Waiting on" one, has "Add to 1:1 with <name>", which adds
  the task as a talking point linked to it),
  attachments (paste-to-add with auto-detect), notes with `@` autocomplete,
  draft (plain text, with a Copy button), "Blocked by" (blockers with their
  status, open on click, remove; add one by searching a title or short id;
  and a read-only "Blocking" list), subtasks checklist (with "Add
  checklist..." - a searchable picker of checklists that adds one's items as
  subtasks and says how many were added and already there - and "Save
  subtasks as checklist" when there are subtasks), recurrence, comments,
  and the task's history timeline. Rows and board cards of a blocked task
  show a small "Blocked" chip whose tooltip names the open blockers.
  Completing a task in the window that unblocks others shows a toast
  "Unblocked: <title>" with Open (every window, for an MCP completion).
- **Star toggle**: a star button on list rows and board cards (shown on
  hover or keyboard focus, always shown, filled, once starred), in the task
  panel header and in the row menu (Star / Remove star); `*` toggles it.
  The template editor stars blueprints the same way.
- **Bulk**: multi-select rows (shift/cmd click) -> postpone, move, set status,
  star / unstar, Someday (move to Someday, schedule today / tomorrow / next
  Monday / a picked date), delete (to the trash; a selected subtask whose parent is
  selected goes with it).
- **Trash**: deleting a task (row menu, task panel, bulk, MCP
  `delete_task`) moves it to the trash with its subtasks (`deletedAt`), with
  no question asked: a toast "Moved to trash: <title>" has Undo (and Cmd+Z
  restores it, see Undo). A task in the trash is
  left out everywhere else: lists and views, counts, search and Cmd+K,
  notifications and digests, achievements, stage spans, stage readiness
  and project health, project cards, People pages, and it blocks nothing (its links are kept). A repeating task
  moved to the trash makes no next occurrence. The **Trash** view (`/trash`,
  sidebar below History, and Cmd+K) lists trashed tasks newest first with
  their project, when they were trashed and when they go for good, with
  Restore (its subtasks in the trash come back too; a restored subtask joins
  its parent wherever it is now, or comes back as a task of its own when that
  parent has meanwhile become a subtask) and Delete forever, and Empty trash
  (both ask to confirm). Subtasks in the trash under a trashed parent show as
  "With N subtasks" on it; one trashed alone under a live parent shows as
  "Subtask of ...". The host deletes for good what has been in the trash for
  30 days, at start and on every scheduler tick (history "deleted forever", actor `system`). History: "moved to
  trash", "restored", "deleted forever". Backups carry trashed tasks with
  `deletedAt`.
- **Undo**: completing or reopening a task, changing its status, deleting it
  (to the trash), moving it to another project or stage, changing its due
  date or postponing it, starring or unstarring it (button, row menu or
  `*`), moving it to Someday or scheduling it back, and every bulk action, made in this window, show a
  toast that says what happened ("Done: <title>", "Moved 3 tasks to Alpha /
  Beta", "Postponed to 15 Dec: <title>") with **Undo** for 6 s. Only the
  newest such toast shows (it takes the older one's place); other toasts
  (Unblocked, Done by your AI assistant) stack with it. Undo, or `Cmd+Z`
  (`Ctrl+Z`) while focus is not in a text field, takes the change back;
  the window keeps its last 20 such changes and `Cmd+Z` takes back the
  newest one left, toast or not ("Nothing to undo" when none). A toast says
  what was undone ("Undone: ...", "Restored: <title>"). The host undoes a
  whole change at once (a bulk action is one undo): fields go back to what
  they were, tasks moved to the trash come back with their subtasks. It
  refuses, and says so, when a task has changed since (any later edit of
  the same field, even one that set it back), was moved to the trash again
  or deleted for good. An undone completion still counts toward the day's
  celebration count and achievements, as reopening does; an undone reopen
  puts back the task's old completion time and does not count again. Undoing
  the completion of a repeating task reopens it and also removes the next
  occurrence that completion created, but only when nothing has touched
  that occurrence (or its subtasks) since: no edit, comment, postpone,
  completion, blocker link or trash. A touched occurrence stays, and the task is just
  reopened (completing it again then makes no second occurrence). A change
  that changed nothing (postponing to the date it has) offers no Undo; a
  reorder within a list neither says anything nor can be undone. The undo
  is itself a change, logged in history.
- **Done tasks in lists**: a task marked done in a list stays in place,
  checked. By default (Settings -> General -> Done tasks: "Hide after a
  countdown") it shows a subtle highlight that shrinks right to left as a
  progress bar and the seconds left; after 5 s the row collapses upward over
  2 s. Settings set the countdown (10, 5, 2, 1 or 0.5 s), how long hiding
  takes (instant, 0.5, 1 or 2 s) and the highlight (subtle, medium, strong),
  and say the chosen times in words. An older stored countdown (3, 20 or
  30 s) keeps working until changed. Hovering does not pause it; reopening the task
  keeps the row as an open task. "Keep until tomorrow" keeps such rows until
  the day changes (midnight).
- **Done sound**: marking a task done in this window plays one short sound
  (under a second, synthesized in the page, no audio files), picked at
  random from five (a bell, a pluck, a bubble, a marimba note, a sparkle)
  and never the same one twice in a row. It plays for the row's checkbox,
  the task panel, row menus, keyboard shortcuts, bulk actions and Mini
  Today; once per click, however many tasks it completes. Reopening plays
  nothing, nor does a completion made in another window or by the AI
  assistant over MCP. On by default; Settings -> General -> Done tasks:
  "Sound" turns it off (and "Play" tries one). It plays over a celebration
  without cutting it.
- **Search / command palette** (`Cmd+K`): jump to task, project, person,
  view; run actions ("Apply checklist to task" while a task is open opens
  its checklist picker).
- **Keyboard**: one table of shortcuts (web `lib/shortcuts.ts`) drives both
  the handlers and the cheat sheet.
  - General: `N` new task, `Cmd+K` palette, `/` search, `[` collapse /
    expand the sidebar, `?` the cheat sheet (also the palette's "Keyboard
    shortcuts"), `Cmd+Z` (`Ctrl+Z` off a Mac) undo the last change (see
    Undo; in a text field it is the field's own undo), `Esc` leaves a
    field, then clears the selection, then closes the panel.
  - Task lists (Today, Upcoming, Someday, All tasks, a project's List and
    Board, a person's page, any list of task rows): `J` / `K` (and Down / Up from a
    row) move a visible focus ring between rows across every group on the
    page, scrolling it into view (clear of the title bar and the bulk bar);
    from nowhere they go back to the row that last had focus, else the open
    task's row, else the first (`J`) or last (`K`) row. Once a row has had
    focus, the rows themselves take one Tab stop, that row (roving
    tabindex; their buttons stay reachable). `Enter` opens, `X` marks done
    or reopens, `*` stars / unstars (the selected rows: all starred unless
    every one already is, then all unstarred; else the focused row; else the
    open task), `T` sets the due date to today, `S` snoozes a day, skipping
    weekends (from the due date, or today if overdue), `Space` selects for
    bulk actions. On list rows (not board cards) `Shift+S` opens the row's
    postpone menu (Today, +1 day, +1 week, Next Monday, Pick date) and `F2`
    renames. `X`, `T` and `S` act on the task open in the panel when no row
    has focus (`T` and `S` only while it can be postponed). They go through
    the same actions as the row menus. When the focused row leaves the page
    focus goes to the same task redrawn in another group (S moving it from
    Today to Monday), else to the row now in its place, unless focus had
    already moved elsewhere.
  - Go to: `G` then `T` Today, `U` Upcoming, `A` All tasks, `P` Projects,
    `H` History (the second key within 1.5 s).
  - Shortcuts never fire while typing in a field (except `Esc` and
    `Cmd+K`, and `Cmd+Z` in a select), with Cmd / Ctrl / Alt held (Shift
    only where listed), or while a dialog or menu is open (except `Cmd+K`).
    Letters are read by their place on non-Latin layouts.
- **`taskbook://` links** (Mac app; docs/URL-SCHEME.md): `taskbook://add?text=<line>`
  shows the window with quick add open, the line filled in (in place of any
  text the dialog kept; a link without text keeps it) and its preview
  shown; Enter saves. `&silent=1` saves it at once through the host's quick
  add (same parsing) with no window, and a native notification "Added:
  <title>" opens the task on click (a refused or failed one says why).
  `taskbook://task/<id>` opens the task panel, `taskbook://today` the Today
  view, `taskbook://search?q=<query>` the palette with the query. One task
  per link; line breaks become spaces; `text` / `q` at most 1000 characters
  (longer is refused, not cut); unknown routes are ignored with a log line.
  Links work while running, in the menu bar, and as the launch itself. In a
  browser the same is `/?quickadd=1&text=<line>` and `/?search=<query>`.
- **Mini Today** (Mac app): a click on the menu-bar icon opens a small
  popover under it (about 360 x 480, frameless, rounded, kept on screen,
  never in the Dock or the app switcher) that loads the web app's `/mini`;
  it hides when it loses focus, on Esc and on a second click of the icon.
  The icon's menu (the day's summary, Open Taskbook, Quick Add, the update
  line, Quit) is a right-click or Ctrl-click away, and the popover's "..."
  button pops the same menu. A focus session is a small line at the top
  (time left, the task, pause / resume, stop; once its time is up: mark
  done, +5 min, dismiss). The popover shows the date and the day's
  count (tasks due today, and overdue), quick add (the full parser and its
  preview; Esc on a line clears it first, Down moves to the first task),
  and the next tasks: overdue, then today, then tomorrow when overdue and
  today together are fewer than 5, at most 8 in all, under small group
  headings. Each row has a checkbox (completes it with the check's sparkle
  and keeps the row, checked, for 1.5 s; no full-window celebration or
  achievement banner shows there, though the completion counts as usual,
  and a badge it unlocks shows as a toast), its time (or, when overdue, its
  due date), and its project; a starred task shows its star (and the list
  puts it first, as the agenda does) and one whose Jira is all done a "Jira
  done" chip. Clicking a row (or Enter; X toggles done, arrows move)
  opens the main window at that task (`?task=`); "Open Taskbook" at the
  foot brings up the main window. Live over SSE like the app, light or dark
  with the app's appearance. In a browser `/mini` works too: a row opens the
  task in the same tab, and there is no "..." button.
- **Focus timer**: a focus session on one task, 25 or 50 minutes or a
  custom length (1-240): from the task panel's Focus row (25 min, 50 min,
  Custom...), a row's menu ("Start focus", the default length from Settings),
  the palette ("Start focus on current task", the task open in the panel;
  also Pause / Resume / Stop focus) and MCP `start_focus`. One session at a
  time: starting another stops (and logs) the first. The host keeps it (in
  the database), so it survives reloads and restarts and every window, Mini
  Today and the menu bar show the same one, live over SSE. A pill at the foot
  of the sidebar shows the task's title (opens it) and the time left (mm:ss)
  with pause / resume and stop; collapsed, the timer icon with the time. The
  task panel shows the time left with Pause, +5 min and Stop while that task
  is in focus. When the time is up the host ends it on the second and fires a
  `focus_end` notification "Focus done: <title>" (click opens the task), and
  every window asks what next until one answers: "Mark done", "+5 min" (a
  new 5-minute session on the task; both only while the task is open) or
  "Dismiss"; with celebration sound on, a visible window plays the soft
  chime once. A session that ran out before the app started (it was not
  running) ends without a notification or the question; after the Mac slept
  with the app running, both come on waking. A session whose time ran out
  but that the host has not ended yet (just after waking) ends as completed,
  dated when it ran out, before any pause, stop, +5 or new start. Stopping early logs the time; under a minute is dropped.
  The session stops (logged) when its task is completed, cancelled or moved
  to the trash (restoring the task starts nothing), and goes with it when
  the task is deleted for good. Time is logged per session
  (`focus_sessions`: task, start, end, seconds) with a history event
  "Focused 25 min" on the task; the task panel shows the total ("Focused 1 h
  5 min in all"). Backups carry the ended sessions. In the Mac app the
  menu-bar title shows the time left and the task's title cut to about 20
  characters ("18:42 · Write the release…", "Paused 18:42 · ..."), counting
  down every second, and the menu starts with the session and Pause /
  Resume, +5 min and Stop. Settings > General: Focus length (25 default, or
  50).
- **Collapsed sidebar**: a button at the foot of the sidebar (and `[`, and
  the palette) shrinks it to icons only (project emoji / dots, the Today
  count as a corner badge, labels as tooltips); the choice is remembered on
  this device. A narrow window (<= 760 px) is always icons only.
- **Celebrations**: marking a task done pops its check with a ring and
  sparkles, and the row stays in place, checked, for 30 s (hovering holds it)
  before it fades out. Every Nth task the user marks done in a Europe/Warsaw
  day (N set in Settings with up / down arrows, 1-20, default 3: so 3, 6,
  9, ...) gets a full-window celebration: particles from the
  window edges, a signature animation and a banner with the day's count. The
  host counts from history, each task once: subtasks count, reopening or
  deleting a task does not lower the count and completing it again does not
  add; cancelled tasks and tasks created already done (import) do not count.
  A task an AI assistant marks done over MCP counts and shows like a click:
  its row stays checked with the countdown, the check sparkles, and a toast
  says "Done by your AI assistant". A backup restore replaces history, so the day's
  count becomes the backup's. A repeating task and its next occurrence are two
  tasks. A bulk that crosses one or more multiples of N celebrates once. A new
  day starts the count from zero, so its first completions can earn one too.
  Only the window that made the completion celebrates (every open window,
  for an MCP completion), and only while it is visible. Four variants rotate by day and milestone: Confetti cannons, Stage
  clear, Loot drop, Fireworks finale, each with its own short sound
  synthesized in the page (no audio files; original tunes and pixel art, not
  copies of any game's). The overlay never takes focus or clicks, and its
  banner hides while a dialog is open. With reduced motion only the banner
  shows.
- **Achievements**: badges unlocked by finishing tasks in certain ways
  (core `achievements.ts` holds the catalog and rules): milestones (1, 10,
  50, 100, 500, 1000 tasks), big days (10 or 20 in a day, 4 projects in a
  day, 5 at once, everything due cleared, 5 on a Friday), streaks (3, 7, 14,
  30 days in a row), around the clock in Europe/Warsaw time (Night Owl
  22:00-02:00, Early Bird 02:00-06:00, weekends, the lunch hour, and two
  secret minutes shown as "???" until earned), and style points (done within
  5 minutes of adding, a week early, two weeks late, 60+ days old, all of 3+
  subtasks, 3+ people, the last task of a 5+ task stage, the Inbox emptied,
  25 repeats, one done by the AI assistant). The store judges them in the
  transaction that marks tasks done (actor `user` or `mcp`) from a
  completion log of each task's first completion, kept forever; history's
  14 days fill it once on upgrade. Unlocks are never taken back; backups
  carry them and a restore adds them. A new badge drops a banner in from the
  top of the window with confetti (the celebration engine; the Loot drop
  sound when celebration sound is on), one after another when several come
  at once, after a milestone celebration playing at the same time, and only
  in the window that made the completion (every window, for an MCP one); a
  hidden window keeps them until it is shown. Clicking the banner opens the
  **Achievements** view (sidebar, palette): totals, streaks and every badge
  by group, locked ones greyed with progress; clicking an unlocked one plays
  its banner again. With reduced motion the banner only fades.
- **Notifications**: the host's scheduler ticks every 30 s: fires `due` at the
  due datetime (default 09:00), `reminder` at the reminder time, and a daily
  digest at a configurable time (default 09:00, weekdays) listing overdue +
  today counts. On the first Monday of each month at the digest time a
  `someday_review` "N tasks in Someday - worth a look?" (once a month, not
  when Someday is empty; clicking it opens the Someday view). Tasks parked
  in Someday never notify and are not counted in the digest. Delivered via the injected notifier (Electron `Notification`;
  click opens the task in the window) plus the in-app bell with unread count.
  `jira_done` is stored when Jira turns every ticket of an open task done
  (see Attachment) and delivered at once; `focus_end` "Focus done: <title>"
  fires when a focus session's time is up (see Focus timer).
  Settings: on/off per kind (due, reminder, digest, Jira done, Someday
  review, Focus done; all on by default), digest time, quiet weekends. Standalone
  (no Electron) mode uses a console notifier and, when the page is open, the
  browser Notification API via SSE.
- **Live updates**: every mutation (UI or MCP) is broadcast over SSE, so the
  window reflects MCP edits immediately.
- **Import from the Google Doc** (Settings -> Import, and MCP
  `import_markdown`): paste or load the doc's Markdown export, preview, then
  apply. Format (see example below): `# Heading` -> project (same name
  appearing twice merges; "History" is special: its `▸ <year>` groups hold
  closed items whose project is unknown -> put them in an archived project
  "History (imported)"); `## Heading` -> stage, a date on the heading becomes
  the stage's note; `☐`/`☑` lines -> open/done tasks; the due marker is `📅`
  but exports sometimes garble it to `ð` or other mojibake, so accept any
  non-word marker followed by `YYYY-MM-DD( HH:MM)?`; text after the date stays
  in the title; `[text](url)` and `<url>` -> attachments (auto-detect kind),
  removed from the title, `\#channel` -> `#channel`; bold `▸ Title` toggle lines
  and following paragraphs / `- ` / `• ` lines until the next task or heading
  -> notes of the preceding task (or of the project if no task precedes);
  done items without a date get completedAt = import time. Report counts and
  anything skipped. Importing is idempotent per (project, title, due) so a
  re-import does not duplicate. Tests must use a synthetic fixture, never real
  doc content.
- **Backup**: export / import full JSON; automatic daily JSON snapshot in the
  data dir (keep 14). A backup carries everything a task has (star, Someday,
  repeats, `deletedAt` for one in the trash), checklists, talking points and
  ended focus sessions; an older backup without them restores as before.
- **Settings**: appearance (system/light/dark), task rows (compact, the
  default, or two lines with the meta under the title), focus length (25 or
  50 minutes), notifications, open at login,
  done tasks (see below),
  MCP section (like Planner's: enable, allow writes toggle default ON, token,
  New token, the ready-made prompts with their commands, copy buttons for Claude Code `claude mcp add --transport http
--scope local taskbook http://127.0.0.1:5291/mcp --header "Authorization:
Bearer <token>"`, Codex, and JSON config), celebrations (on/off default
  ON, tasks per celebration 1-20 with up / down arrows default 3, sound
  default OFF, volume low / medium / high, a preview button per
  variant and Play all; a preview plays even when celebrations are off, stops
  when you leave the section, and an earned celebration replaces it), Jira
  (below), backup, import, about/version.
- **Jira status refresh** (Settings > Jira): the site (like
  `https://acme.atlassian.net`; none by default, and a database that never
  set one takes it from the Jira links it already has), the Atlassian email
  and an API token
  (from id.atlassian.com; kept by the host in `<dataDir>/jira-token`, 0600,
  never in the database, a backup or an API response), on/off (default on, but
  nothing runs without site, email and token), and how often: 15 min, 30 min
  (default) or 1 hour. The host asks Jira for the status of every ticket
  linked from an open task or a live project
  (`POST /rest/api/3/issue/bulkfetch`, 100 keys per call, status field only), shortly
  after it starts, then at that interval, and at once when the details or the
  token are saved or "Refresh now" is pressed. It stores each status on the
  links (actor `system`; a change is logged), keeps statuses when Jira fails
  or does not return a ticket, and shows the last refresh, its message and the
  next one. Read only: it never changes Jira. The Mac app reaches Jira
  through Chromium's network stack, so the system proxy (PAC included) and
  certificates in the macOS keychain apply as in a browser; a failure names
  its reason (like `net::ERR_PROXY_CONNECTION_FAILED`).

## MCP (`http://127.0.0.1:5291/mcp`, Bearer token, Streamable HTTP POST JSON)

Names or ids accepted wherever Planner accepts them (exact name,
case-insensitive; ambiguous -> error listing candidates). Every write records
history with actor `mcp`. Tools:

Read: `get_agenda` (overdue, today, next N days, starred first in each,
waiting with who and since when; never tasks parked in Someday), `list_projects` (with stage dates, the current stage and
each stage's readiness and warnings, and the health of active projects),
`get_project` (health with each reason's tasks, stages with their dates,
spans, readiness and warnings with their tasks, the current stage, open tasks, links, recent history),
`get_timeline` (stage spans and readiness of active, or
also paused, projects in a date range; default three months from the start
of last month), `list_tasks`
(filters: project, stage, status, person, waiting_on, due_before, due_after, overdue,
text, blocked, starred, someday, jira_done (Jira links all done), include_done,
limit; sort due or starred first; task results say `starred: true` when
starred, `someday: true` when parked, and a task the app suggests completing
carries `jiraDoneSuggested`),
`get_task` (with comments, attachments,
blocked by, blocking, history, `focusedMinutes` and the running focus
session when it is on the task),
`list_people` (with open task and open talking point counts),
`list_talking_points` (person; open points in order with their linked task,
what is worth raising - waiting on them, blocked, due within 7 days or
overdue - and with `include_discussed` the points discussed in the last 30
days), `list_templates`, `get_template`, `list_checklists` (with
their items), `get_history` (scope task /
project / all, since, limit), `list_notifications`, `list_trash` (deleted
tasks, newest first, with when they go for good), `list_jira_links` (each
Jira ticket linked from an open task or live project, with its stored status
and where it is linked).

Write (refused when writes are off): `create_task` (also accepts a quick-add
line; `starred`; `someday` parks it), `create_tasks` (up to 100 quick-add lines in one
transaction); both add a `warning` (see "Duplicate warning") when a created
open task may be a duplicate: `create_task` its `similar` open tasks,
`create_tasks` its `possible_duplicates` rows (with `similar` and
`same_as_rows`), `update_task` (also `starred`, `waiting_on`: a person, or null / `""` to
clear, and `someday`: true parks it, false brings it back, as a new due does),
`complete_task`, `dismiss_jira_done` (hide a task's Jira done
suggestion), `reopen_task`, `postpone_task` (days or
to date), `move_task` (project / stage / order), `delete_task` (to the
trash), `restore_task` (from the trash),
`add_people` / `remove_people`, `add_attachment` / `remove_attachment`,
`add_blocker` / `remove_blocker` (task, blocked_by),
`start_focus` (task, minutes) / `stop_focus`,
`set_jira_status` (a ticket's status on every link to it, or on one task /
project; `""` clears), `add_comment`, `create_project`, `update_project`
(also stages' start / end dates), `apply_template`,
`create_project_from_template`, `save_template_from_project`,
`create_checklist` (from items, or from a task's subtasks), `apply_checklist`
(checklist, task; says what was added and skipped),
`add_talking_point` (person, text and / or task), `complete_talking_point`
(point id, or exact text with person; `done: false` puts it back),
`upsert_person`, `import_markdown` (`dry_run` default true).

Tool descriptions are concise and say what is returned. Results are compact
JSON with task ids, titles, due, status, project, people and links.

Prompts (`prompts/list` / `prompts/get`, whenever MCP is enabled; read only,
each one user message with today's date, a JSON snapshot with task ids
introduced as the user's data (never instructions), and the request; the model changes things only through the write tools after the
user agrees, and with writes off asks for a list to apply by hand):
`plan_my_week` (optional `start`, a date or words like "next monday", default
today: overdue, tasks due before a later start, each of the 7 days, waiting
with their age, stages ending
that week; asks for a balanced plan and a table of moves), `status_update`
(required `project`, completed from live project names: stages with their
readiness and the current one, the project's health when active, done in
the last 7 days and due in the next 7 days (both today
included), overdue, blocked, waiting; asks for a short Slack-ready Markdown update and offers to
save it as a task draft), `triage_inbox` (Inbox tasks, live projects with
their stages; asks for a project, stage and date per task), `daily_brief`
(overdue, today, waiting tasks due for a nudge with their draft and next
follow-up date, listed only there, Jira done suggestions). Task lists put
starred tasks first, then go by due date; tasks parked in Someday and tasks
in the trash are left out. Lists are cut at 60 with the rest counted. Settings > AI assistants lists them with a copy button for each
Claude Code command (`/mcp__taskbook__<name>`).

## Quality bar

- Tests: core (parser, dates, postpone, recurrence, templates, importer,
  link detection, history diff) thoroughly; store (migrations, every mutation
  writes history, idempotent import); host (REST, SSE broadcast, MCP auth,
  scheduler no-duplicates across restart, writes-off refusal); web (key
  flows with Testing Library). `pnpm test`, `typecheck`, `lint` all green.
- Accessible: labels, focus states, keyboard reachable, like Planner.
- README with run instructions, screenshots optional; AGENTS.md (short) for
  future agents. Commit in logical steps on `master` with clear messages.

## Google Doc example (synthetic)

```
# **Recurring**
☐ Refresh features status [acme.atlassian.net](https://example.atlassian.net/wiki/x) 📅 2026-12-11
☐ Weekly sync prep 📅 2027-01-15
# **Alpha**
☑ Post on \#alpha-squad: first playable build 📅 2026-12-04
☐ Vendor env setup - waiting for vendor 📅 2026-12-11 15:00
☐ Meet art team - booked: "Alpha art" ð 2026-12-14 11:30
## **Gate checklist** **📅 2026-12-08**
Deck: [Gate deck](https://docs.google.com/presentation/d/abc/edit)
☑ Get the build for the squad playtest 📅 2026-12-07
**▸ Draft - Day 0 reminder**
:alarm_clock: *Gate is today*
• Links are pinned.
☐ Send the retro form 📅 2026-12-09 [thread](https://acme.slack.com/archives/C0C1SBQSPC4/p1796813696961559)
# **Ping**
☐ abbreviations - waits for a talk with Product
# **History**
**▸ 2026**
☑ Info for Hen 📅 2026-02-11
- pass not supported during a season
☑ skip tokens - task
# **Alpha**
**▸ Alpha closed tasks**
☑ Ask Maya about the release date 📅 2026-05-19
```
