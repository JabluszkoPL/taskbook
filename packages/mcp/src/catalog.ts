/**
 * The tool catalogue: every tool's name, description, schema and access
 * level, and the function behind it. Definitions and implementations come
 * from this one table, so a tool cannot be listed without an implementation
 * or run without a schema.
 */
import { StoreError } from "@taskbook/store";
import { ToolError, type ToolContext } from "./context";
import * as read from "./read";
import {
  checkArgs,
  type JsonSchema,
  type ObjectSchema,
  type ToolAccess,
  type ToolDefinition,
} from "./schema";
import * as write from "./write";

/* ------------------------------ schema bits ------------------------------ */

const str = (description: string): JsonSchema => ({
  type: "string",
  description,
  minLength: 1,
});
const text = (description: string): JsonSchema => ({
  type: "string",
  description,
});
const date = (description: string): JsonSchema => ({
  type: "string",
  format: "date",
  description: `${description} (YYYY-MM-DD, Europe/Warsaw).`,
});
const time = (description: string): JsonSchema => ({
  type: "string",
  format: "time",
  description: `${description} (HH:MM).`,
});
const bool = (description: string): JsonSchema => ({
  type: "boolean",
  description,
});
const int = (
  description: string,
  minimum: number,
  maximum: number,
): JsonSchema => ({
  type: "integer",
  description,
  minimum,
  maximum,
});
const list = (
  description: string,
  items: JsonSchema = { type: "string", minLength: 1 },
  maxItems = 100,
): JsonSchema => ({
  type: "array",
  description,
  items,
  maxItems,
});
const obj = (
  properties: Record<string, JsonSchema>,
  required: string[] = [],
): ObjectSchema => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

const TASK = str(
  "The task's id, or its exact title (case-insensitive; ids are safest).",
);
const IN_PROJECT = str(
  "Only look for the task in this project (id or exact name), when its title is ambiguous.",
);
const PROJECT = str("The project's id or exact name (case-insensitive).");
const STAGE = str("A stage of that project: id or exact name.");
const DRAFT =
  "Text prepared ahead for the user to copy and paste elsewhere (a message, a reply, a comment): shown on the task's row with a copy button. Write it ready to send. @mentions in it link nobody.";
const STARRED =
  "The priority star: starred tasks come first within each day of the agenda and each stage of a project's list. Use it for what the user should do first.";
const STATUS: JsonSchema = {
  type: "string",
  enum: ["todo", "doing", "waiting", "done", "cancelled"],
  description: "Task status.",
};
const PROJECT_STATUS: JsonSchema = {
  type: "string",
  enum: ["active", "paused", "archived"],
  description: "Project status.",
};
const REPEAT: ObjectSchema = {
  type: "object",
  description:
    'How the task repeats; completing it creates the next one. {"kind":"daily"}, {"kind":"weekly","weekdays":[1,4]} (1 = Monday), {"kind":"monthly","day":15}, {"kind":"monthly","day":8,"months":3} (every 3 months: quarterly, counted from the due date), {"kind":"monthly_weekday","weekday":2,"nth":2} (every 2nd Tuesday; nth -1 = last, so {"weekday":5,"nth":-1} is every last Friday; months as for monthly), {"kind":"monthly_last_day"} (the last day of each month; months as for monthly), {"kind":"every_n_days","n":3}, {"kind":"after_done","n":2,"unit":"week"} (2 weeks after the day it is completed, not after its due date; unit day, week or month). Or give repeat_text instead.',
  properties: {
    kind: {
      type: "string",
      enum: [
        "daily",
        "weekly",
        "monthly",
        "monthly_weekday",
        "monthly_last_day",
        "every_n_days",
        "after_done",
      ],
    },
    weekdays: {
      type: "array",
      items: { type: "integer", minimum: 1, maximum: 7 },
      maxItems: 7,
    },
    day: { type: "integer", minimum: 1, maximum: 31 },
    months: { type: "integer", minimum: 1, maximum: 12 },
    weekday: { type: "integer", minimum: 1, maximum: 7 },
    nth: { type: "integer", minimum: -1, maximum: 4 },
    n: { type: "integer", minimum: 1, maximum: 366 },
    unit: { type: "string", enum: ["day", "week", "month"] },
  },
  required: ["kind"],
  additionalProperties: false,
};
const REPEAT_TEXT = str(
  'The repeat rule in words, as quick add reads it, instead of repeat: "every monday", "every 2 weeks", "monthly on the 1st", "every 2nd tuesday", "every last friday", "every 3 months on the last friday", "end of every month", "every 2 weeks after done", "co ostatni piątek miesiąca", "co 3 dni po wykonaniu". What it leaves out (the weekday of "weekly", the day of "monthly") comes from the due date.',
);

/* ------------------------------- the table ------------------------------- */

interface ToolEntry extends ToolDefinition {
  run(ctx: ToolContext, args: never): unknown;
}

function readTool(
  name: string,
  title: string,
  description: string,
  inputSchema: ObjectSchema,
  run: (ctx: ToolContext, args: never) => unknown,
): ToolEntry {
  return {
    name,
    title,
    description,
    access: "read",
    inputSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run,
  };
}

function writeTool(
  name: string,
  title: string,
  description: string,
  inputSchema: ObjectSchema,
  run: (ctx: ToolContext, args: never) => unknown,
  hints: { destructive?: boolean; idempotent?: boolean } = {},
): ToolEntry {
  return {
    name,
    title,
    description,
    access: "write" satisfies ToolAccess,
    inputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: hints.destructive ?? false,
      ...(hints.idempotent !== undefined
        ? { idempotentHint: hints.idempotent }
        : {}),
      openWorldHint: false,
    },
    run,
  };
}

const ENTRIES: ToolEntry[] = [
  /* --------------------------------- read --------------------------------- */
  readTool(
    "get_agenda",
    "Get the agenda",
    "Today's agenda: overdue open tasks (status unknown until confirmed), tasks due today, tasks due in the next N days grouped by day, and waiting tasks (with waitingOn, the person, and waitingSince; their due date is the follow-up date). Starred tasks come first within overdue, today and each day. Tasks parked in Someday are left out (list_tasks someday: true lists them). Each task: id, title, status, due, project, stage, people, links, starred: true when starred.",
    obj({
      days: int("How many days after today to include (default 7).", 0, 60),
    }),
    (ctx, args) => read.getAgenda(ctx, args),
  ),
  readTool(
    "list_projects",
    "List projects",
    'Projects with id, status, stages (with their set dates, if any), the current stage (the one running today), health (active projects: On track / At risk / Off track with the reasons, and a quiet note after 14 quiet days), stageReadiness (per stage with tasks: percent of top-level tasks done and warnings such as "Ends in 2 days, 3 open"), counts (open, overdue, due today, parked in Someday, done), the next deadline and links. Archived projects only with include_archived.',
    obj({
      include_archived: bool("Include archived projects (default false)."),
    }),
    (ctx, args) => read.listProjects(ctx, args),
  ),
  readTool(
    "get_project",
    "Get a project",
    "One project: description, links, health (active projects: On track / At risk / Off track, each reason with its tasks, and a quiet note), the current stage, stages in order with their set dates, their span (own dates, or derived from their tasks' due dates), readiness (top-level tasks done / open, percent done, and warnings - ending soon, ended, slipping - each with its open tasks) and open tasks, open tasks without a stage, and recent history.",
    obj(
      {
        project: PROJECT,
        history_limit: int("History events to include (default 15).", 0, 200),
      },
      ["project"],
    ),
    (ctx, args) => read.getProject(ctx, args),
  ),
  readTool(
    "get_timeline",
    "Get the timeline",
    'Stages of active projects (paused too with include_paused) that run in a date range, as spans: start, end, and from "dates" (the stage\'s own dates), "tasks" (derived from its tasks\' due dates) or both, and readiness (percent of top-level tasks done, warnings); plus each project\'s current stage and health. Default range: three months from the start of last month.',
    obj({
      from: date("Range start (default: first day of last month)"),
      to: date("Range end, inclusive (default: three months after from)"),
      include_paused: bool("Include paused projects (default false)."),
    }),
    (ctx, args) => read.getTimeline(ctx, args),
  ),
  readTool(
    "list_tasks",
    "List tasks",
    "Tasks matching filters, by due date (undated last), or starred first with sort: starred. Open tasks only unless include_done or status says otherwise. Returns total and the tasks (id, title, status, due, project, stage, people, links; starred: true when starred; blocked tasks with their openBlockers; jiraDoneSuggested when Taskbook suggests completing a task because its Jira is all done; someday: true on tasks parked in Someday).",
    obj({
      project: PROJECT,
      stage: STAGE,
      status: list("Only these statuses.", STATUS, 5),
      person: str("Only tasks with this person: id, @handle or exact name."),
      waiting_on: str(
        "Only tasks waiting on this person: id, @handle or exact name.",
      ),
      due_before: date("Due on or before"),
      due_after: date("Due on or after"),
      overdue: bool("true = only overdue, false = no overdue."),
      text: str("Case-insensitive text in title or notes."),
      include_done: bool("Include done and cancelled tasks (default false)."),
      blocked: bool(
        "true = only tasks blocked by an open task, false = only tasks that are not.",
      ),
      starred: bool("true = only starred tasks, false = only unstarred ones."),
      sort: {
        type: "string",
        enum: ["due", "starred"],
        description:
          "due (default): by due date. starred: starred first, then by due date.",
      },
      jira_done: bool(
        "true = only tasks with Jira links that all read done (Done, Closed, Resolved...): likely ready to complete; false = only other tasks.",
      ),
      someday: bool(
        "true = only tasks parked in Someday, false = only tasks that are not (default: both).",
      ),
      limit: int("Most tasks to return (default 50).", 1, 500),
    }),
    (ctx, args) => read.listTasks(ctx, args),
  ),
  readTool(
    "get_task",
    "Get a task",
    "One task in full: notes, draft, parent, subtasks, people, links (with attachment ids), blockedBy and blocking (id, title, status), comments, its history, focusedMinutes (focus sessions logged) and focus (the running session, when it is on this task).",
    obj({ task: TASK, in_project: IN_PROJECT }, ["task"]),
    (ctx, args) => read.getTask(ctx, args),
  ),
  readTool(
    "list_jira_links",
    "List linked Jira tickets",
    "Every Jira ticket linked from an open task or a live project, once per ticket: key, url, the stored jiraStatus (null = never set) with when it was set, and each task / project that links it (with attachment ids). Its note says whether Taskbook refreshes them from Jira by itself; if not, look the tickets up in Jira yourself, then call set_jira_status for each.",
    obj({
      include_done: bool(
        "Also tickets linked only from done / cancelled tasks or archived projects (default false).",
      ),
    }),
    (ctx, args) => read.listJiraLinks(ctx, args),
  ),
  readTool(
    "list_people",
    "List people",
    "People with id, name, @handle, Slack handle, email, note and their open task count.",
    obj({}),
    (ctx) => read.listPeople(ctx),
  ),
  readTool(
    "list_talking_points",
    "List 1:1 talking points",
    'A person\'s 1:1 list ("Talk about"): open talking points in the order to raise them (id, text, linked task), plus what is worth raising: tasks waiting on them, their blocked tasks and their tasks due within 7 days or overdue. include_discussed adds points checked off in the last 30 days.',
    obj(
      {
        person: str("The person: id, @handle or exact name."),
        include_discussed: bool(
          "Also list points discussed (checked off) in the last 30 days.",
        ),
      },
      ["person"],
    ),
    (ctx, args) => read.listTalkingPoints(ctx, args),
  ),
  readTool(
    "list_templates",
    "List templates",
    "Templates with id, name, kind (project = several stages, stage = one list), description and size.",
    obj({}),
    (ctx) => read.listTemplates(ctx),
  ),
  readTool(
    "get_template",
    "Get a template",
    "One template: its stages and task blueprints with day offsets from the anchor date, weekend rule, time, people, star and subtasks.",
    obj({ template: str("The template's id or exact name.") }, ["template"]),
    (ctx, args) => read.getTemplate(ctx, args),
  ),
  readTool(
    "list_checklists",
    "List checklists",
    "Checklists (reusable lists of subtasks) with id, name and their items (title, notes). apply_checklist adds one's items as subtasks of a task.",
    obj({}),
    (ctx) => read.listChecklists(ctx),
  ),
  readTool(
    "get_history",
    "Get history",
    "The activity log, newest first: who (user, mcp, import) changed what and when, with a one-line summary. Scope one task, one project or everything.",
    obj({
      scope: {
        type: "string",
        enum: ["task", "project", "all"],
        description:
          "Default: task if task is given, else project if project is given, else all.",
      },
      task: TASK,
      project: PROJECT,
      since: {
        type: "string",
        format: "date-or-instant",
        description:
          "Only events from this date (YYYY-MM-DD, Warsaw) or ISO instant on.",
      },
      limit: int("Most events (default 50).", 1, 500),
    }),
    (ctx, args) => read.getHistory(ctx, args),
  ),
  readTool(
    "list_notifications",
    "List notifications",
    "Notifications that fired (due, reminder, daily digest, the monthly Someday review), newest first, with the unread count.",
    obj({
      unread_only: bool("Only unread ones (default false)."),
      limit: int("Most to return (default 30).", 1, 200),
    }),
    (ctx, args) => read.listNotifications(ctx, args),
  ),

  readTool(
    "list_trash",
    "List the trash",
    "Tasks deleted in the last 30 days, newest first, with when each was trashed and the days left before it is deleted for good. restore_task brings one back.",
    obj({ limit: int("Most to return (default 50).", 1, 500) }),
    (ctx, args) => read.listTrash(ctx, args),
  ),

  /* --------------------------------- write -------------------------------- */
  writeTool(
    "create_task",
    "Create a task",
    'Create a task from a title and fields, or from a quick-add line such as "Send deck to @jess #alpha /beta tomorrow 15:00" (@person, #project, /stage, dates like today, tomorrow, mon, +3d, in 2 weeks, 2026-12-18, 18.12, times, repeats like every monday, every mon and thu, every 2 weeks, monthly on the 1st, every last friday, end of every month, every 2 weeks after done, co tydzień, URLs). Defaults to the Inbox. Returns the created task; a warning and similar open tasks if it may be a duplicate.',
    obj({
      title: str("The title. Give this or line."),
      line: str("A quick-add line to parse. Give this or title."),
      project: PROJECT,
      stage: STAGE,
      parent: str(
        "Make it a subtask of this task (id or exact title). One level only.",
      ),
      notes: text(
        "Notes (plain text / light markdown). @mentions link people.",
      ),
      draft: text(DRAFT),
      starred: bool(
        `${STARRED} Default false; a standalone ! in line stars it too.`,
      ),
      status: STATUS,
      due: date("Due date; default today (every task has one)"),
      time: time("Due time"),
      reminder: {
        type: "string",
        format: "datetime",
        description: "Reminder moment, YYYY-MM-DDTHH:MM in Warsaw time.",
      },
      people: list(
        "People to add: @handles or names. Unknown handles create people.",
      ),
      links: list(
        "URLs, Jira keys (ABC-123) or #slack-channels to attach; the kind is detected.",
      ),
      repeat: REPEAT,
      repeat_text: REPEAT_TEXT,
      someday: bool(
        'Park it in Someday: kept with its due date but out of the agenda, overdue and notifications. A line ending in "someday" (or "kiedyś") does the same.',
      ),
    }),
    (ctx, args) => write.createTask(ctx, args),
  ),
  writeTool(
    "create_tasks",
    "Create many tasks",
    "Create up to 100 tasks at once, one per quick-add line (same syntax as create_task's line), in one transaction: all or nothing. List markers (- , * , 1. , [ ] ) are stripped and a checked box ([x]) makes the task done (a repeating one starts open). project / stage apply to lines without #project. dry_run previews. Returns the created tasks; a warning lists rows that may be duplicates.",
    obj({
      lines: list(
        "Quick-add lines, one task each; blank ones are skipped.",
        { type: "string" },
        100,
      ),
      text: text(
        "Multi-line text, one task per non-empty line. Give this or lines.",
      ),
      project: str(
        "Project for lines without #project: id or exact name. Default the Inbox.",
      ),
      stage: STAGE,
      parent: str(
        "Make them subtasks of this task (id or exact title); #project and /stage are then not read.",
      ),
      dry_run: bool(
        "Only show how each line is read; create nothing (default false).",
      ),
    }),
    (ctx, args) => write.createTasks(ctx, args),
  ),
  writeTool(
    "update_task",
    "Update a task",
    "Change a task's title, notes, draft, star, status, who it waits on, whether it is parked in Someday, due date and time, reminder or repeat rule; clear lists fields to remove (the due date can be moved, never removed). Use move_task to change project or stage. Returns the updated task.",
    obj(
      {
        task: TASK,
        in_project: IN_PROJECT,
        title: str("New title."),
        notes: text("New notes (replaces the old ones)."),
        draft: text(`${DRAFT} Replaces the old one.`),
        starred: bool(`${STARRED} true stars it, false removes the star.`),
        status: STATUS,
        waiting_on: {
          type: "string",
          nullable: true,
          description:
            'The person the task waits on: id, @handle or exact name. Makes the task waiting (since now, unless it already was) and adds the person; the due date is the follow-up date. null or "" clears it (the status stays). Leaving status waiting clears it too.',
        },
        someday: bool(
          "true parks it (and its open subtasks) in Someday, keeping its due date; false brings it back (schedule it: give due too). A new due date alone also brings it back.",
        ),
        due: date("New due date"),
        time: time("New due time"),
        reminder: {
          type: "string",
          format: "datetime",
          description: "Reminder moment, YYYY-MM-DDTHH:MM in Warsaw time.",
        },
        repeat: REPEAT,
        repeat_text: REPEAT_TEXT,
        clear: list(
          "Fields to remove.",
          {
            type: "string",
            enum: [
              "time",
              "reminder",
              "repeat",
              "notes",
              "draft",
              "waiting_on",
            ],
          },
          6,
        ),
      },
      ["task"],
    ),
    (ctx, args) => write.updateTask(ctx, args),
  ),
  writeTool(
    "complete_task",
    "Complete a task",
    "Mark a task done. A repeating task gets its next occurrence, which is returned too.",
    obj({ task: TASK, in_project: IN_PROJECT }, ["task"]),
    (ctx, args) => write.completeTask(ctx, args),
    { idempotent: true },
  ),
  writeTool(
    "dismiss_jira_done",
    "Dismiss a Jira done suggestion",
    'Hide a task\'s "Jira done - Complete" suggestion (shown when every Jira ticket linked from an open task turned done; jiraDoneSuggested in task results) without completing it, until one of its Jira statuses changes again. To accept it, call complete_task instead. Returns the task.',
    obj({ task: TASK, in_project: IN_PROJECT }, ["task"]),
    (ctx, args) => write.dismissJiraDone(ctx, args),
  ),
  writeTool(
    "reopen_task",
    "Reopen a task",
    "Set a done or cancelled task back to todo.",
    obj({ task: TASK, in_project: IN_PROJECT }, ["task"]),
    (ctx, args) => write.reopenTask(ctx, args),
    { idempotent: true },
  ),
  writeTool(
    "postpone_task",
    "Postpone a task",
    "Move a task's due date: by days or weeks (counted from the due date, or from today if it is overdue), to next Monday, or to a date. Weekend-aware by default: a Saturday/Sunday result moves to Monday. Returns the old and new date.",
    obj(
      {
        task: TASK,
        in_project: IN_PROJECT,
        days: int("Postpone by this many days.", 1, 3650),
        weeks: int("Postpone by this many weeks.", 1, 520),
        next_monday: bool("Postpone to next Monday."),
        to: date("Postpone to this date (kept even on a weekend)"),
        weekend_aware: bool("Shift a weekend result to Monday (default true)."),
      },
      ["task"],
    ),
    (ctx, args) => write.postponeTask(ctx, args),
  ),
  writeTool(
    "move_task",
    "Move a task",
    "Move a task to another project and/or stage, or to a position in its list. Moving to another project clears the stage unless one is given; subtasks follow their parent.",
    obj(
      {
        task: TASK,
        in_project: IN_PROJECT,
        project: PROJECT,
        stage: STAGE,
        no_stage: bool("Take the task out of its stage."),
        position: int("0-based position among its siblings.", 0, 10000),
      },
      ["task"],
    ),
    (ctx, args) => write.moveTask(ctx, args),
  ),
  writeTool(
    "delete_task",
    "Delete a task",
    "Move a task and its subtasks to the trash. restore_task brings it back within 30 days; then it is deleted for good. Prefer complete_task or status cancelled unless the user asked to delete.",
    obj({ task: TASK, in_project: IN_PROJECT }, ["task"]),
    (ctx, args) => write.deleteTask(ctx, args),
    { destructive: true },
  ),
  writeTool(
    "restore_task",
    "Restore a task from the trash",
    "Bring a deleted task back from the trash, with the subtasks deleted with it, where it was. Returns the task.",
    obj(
      {
        task: str(
          "The trashed task's id or exact title (see list_trash; ids are safest).",
        ),
      },
      ["task"],
    ),
    (ctx, args) => write.restoreTask(ctx, args),
  ),
  writeTool(
    "add_people",
    "Add people to a task",
    "Link people to a task by @handle or name. Unknown handles create new people.",
    obj(
      {
        task: TASK,
        in_project: IN_PROJECT,
        people: list("@handles or names.", undefined, 20),
      },
      ["task", "people"],
    ),
    (ctx, args) => write.addPeople(ctx, args),
    { idempotent: true },
  ),
  writeTool(
    "remove_people",
    "Remove people from a task",
    "Unlink people from a task (the people themselves stay).",
    obj(
      {
        task: TASK,
        in_project: IN_PROJECT,
        people: list("Ids, @handles or names.", undefined, 20),
      },
      ["task", "people"],
    ),
    (ctx, args) => write.removePeople(ctx, args),
  ),
  writeTool(
    "add_attachment",
    "Add a link",
    "Attach a link to a task or a project: a URL (Slack message or channel, Jira, any page), a Jira key (ABC-123) or a #slack-channel. The kind is detected. Returns the attachment with its id.",
    obj(
      {
        task: TASK,
        in_project: IN_PROJECT,
        project: str(
          "Attach to this project instead of a task (id or exact name).",
        ),
        link: str("The URL, Jira key or #channel."),
        title: str("Optional label."),
      },
      ["link"],
    ),
    (ctx, args) => write.addAttachment(ctx, args),
  ),
  writeTool(
    "remove_attachment",
    "Remove a link",
    "Remove an attachment from a task or project by its id (from get_task or get_project links).",
    obj({ attachment: str("The attachment's id.") }, ["attachment"]),
    (ctx, args) => write.removeAttachment(ctx, args),
    { destructive: true },
  ),
  writeTool(
    "add_blocker",
    "Mark a task blocked by another",
    "Record that task waits for blocked_by: it shows as Blocked while blocked_by is open, and is unblocked when blocked_by is done or cancelled. Tasks may be in any projects, subtasks too. A task can't block itself and loops are refused; adding an existing link changes nothing. Returns the task with its blockedBy and blocking lists.",
    obj(
      {
        task: str(
          "The task that waits: id, short id (#3f9c2a71) or exact title.",
        ),
        in_project: IN_PROJECT,
        blocked_by: str("The task it waits for: id, short id or exact title."),
        blocked_by_project: str(
          "Only look for blocked_by in this project (id or exact name).",
        ),
      },
      ["task", "blocked_by"],
    ),
    (ctx, args) => write.addBlocker(ctx, args),
    { idempotent: true },
  ),
  writeTool(
    "remove_blocker",
    "Remove a blocker",
    "Take away a blocked-by link (both tasks stay). Returns the task with its blockedBy and blocking lists.",
    obj(
      {
        task: str("The blocked task: id, short id or exact title."),
        in_project: IN_PROJECT,
        blocked_by: str("The blocker to remove: id, short id or exact title."),
        blocked_by_project: str(
          "Only look for blocked_by in this project (id or exact name).",
        ),
      },
      ["task", "blocked_by"],
    ),
    (ctx, args) => write.removeBlocker(ctx, args),
  ),
  writeTool(
    "set_jira_status",
    "Set a Jira ticket's status",
    'Store a Jira ticket\'s current status (as Jira names it: "In Progress", "Code Review", "Done"...) on the links to it, shown as a badge on the task. Without task or project it updates every task and project that links the ticket. An empty status clears it. Take the status from Jira first; Taskbook\'s own Jira refresh (when set up) overwrites it at its next run. Setting the same status again only refreshes when it was checked.',
    obj(
      {
        key: str("The Jira key (ABC-123) or browse URL."),
        status: text('The status as shown in Jira; "" clears it.'),
        task: str(
          "Only the link on this task (id or exact title). Default: every task and project linking the ticket.",
        ),
        in_project: IN_PROJECT,
        project: str("Only the link on this project (id or exact name)."),
      },
      ["key", "status"],
    ),
    (ctx, args) => write.setJiraStatus(ctx, args),
  ),
  writeTool(
    "add_comment",
    "Comment on a task",
    "Add a timestamped comment to a task's history.",
    obj({ task: TASK, in_project: IN_PROJECT, text: str("The comment.") }, [
      "task",
      "text",
    ]),
    (ctx, args) => write.addComment(ctx, args),
  ),
  writeTool(
    "start_focus",
    "Start a focus session",
    "Start a focus timer on a task (one at a time: a running session is stopped and logged first). The user sees it in the window and the menu bar; when the time is up they get a notification. Returns the session with its end time.",
    obj(
      {
        task: TASK,
        in_project: IN_PROJECT,
        minutes: int(
          "Length in minutes (default the user's setting, 25 or 50).",
          1,
          240,
        ),
      },
      ["task"],
    ),
    (ctx, args) => write.startFocus(ctx, args),
  ),
  writeTool(
    "stop_focus",
    "Stop the focus session",
    "Stop the running or paused focus session early and log its time on the task (under a minute is dropped). Returns what was logged, or that nothing was running.",
    obj({}),
    (ctx) => write.stopFocus(ctx),
    { idempotent: true },
  ),
  writeTool(
    "create_project",
    "Create a project",
    "Create a project, optionally with ordered stages. Returns it with its id.",
    obj(
      {
        name: str("The project's name."),
        stages: list(
          "Stage names in order, e.g. Pre-production, Beta, Release.",
          undefined,
          50,
        ),
        color: str("A CSS color such as #3b82f6."),
        emoji: str("One emoji."),
        description: text("Description."),
        status: PROJECT_STATUS,
      },
      ["name"],
    ),
    (ctx, args) => write.createProject(ctx, args),
  ),
  writeTool(
    "update_project",
    "Update a project",
    "Rename a project, change its status (active, paused, archived), color, emoji or description, add stages, or set when stages run (stage_dates; applied after add_stages, so new stages can be dated in the same call).",
    obj(
      {
        project: PROJECT,
        name: str("New name."),
        status: PROJECT_STATUS,
        color: text("A CSS color, or empty for none."),
        emoji: text("One emoji, or empty for none."),
        description: text("New description."),
        add_stages: list("Stage names to append.", undefined, 50),
        stage_dates: list(
          'Planned dates of stages. Each: the stage and a start_date and/or end_date (YYYY-MM-DD, inclusive; "" clears one). End must not be before start. A date left out keeps its value.',
          obj(
            {
              stage: STAGE,
              start_date: text('YYYY-MM-DD, or "" to clear.'),
              end_date: text('YYYY-MM-DD, or "" to clear.'),
            },
            ["stage"],
          ),
          50,
        ),
      },
      ["project"],
    ),
    (ctx, args) => write.updateProject(ctx, args),
  ),
  writeTool(
    "apply_template",
    "Apply a template",
    "Add a template's tasks to an existing project, dated from an anchor date. With stage, every task goes into that stage; otherwise template stages are matched by name or created.",
    obj(
      {
        template: str("The template's id or exact name."),
        project: PROJECT,
        stage: STAGE,
        anchor_date: date("The date offsets count from"),
      },
      ["template", "project", "anchor_date"],
    ),
    (ctx, args) => write.applyTemplate(ctx, args),
  ),
  writeTool(
    "create_project_from_template",
    "Create a project from a template",
    'Create a new project with the template\'s stages and tasks, dated from an anchor date (for the example "Feature release", the release day).',
    obj(
      {
        template: str("The template's id or exact name."),
        anchor_date: date("The date offsets count from"),
        name: str("Project name (default: the template's name)."),
        emoji: str("One emoji."),
        color: str("A CSS color."),
      },
      ["template", "anchor_date"],
    ),
    (ctx, args) => write.createProjectFromTemplate(ctx, args),
  ),
  writeTool(
    "save_template_from_project",
    "Save a project as a template",
    "Save a project (or one of its stages) as a reusable template: due dates become day offsets from the anchor date. Cancelled tasks are left out.",
    obj(
      {
        project: PROJECT,
        name: str("The template's name."),
        anchor_date: date("The date offsets are counted from"),
        stage: STAGE,
        description: text("Description."),
        include_done: bool("Include done tasks (default true)."),
      },
      ["project", "name", "anchor_date"],
    ),
    (ctx, args) => write.saveTemplateFromProject(ctx, args),
  ),
  writeTool(
    "create_checklist",
    "Create a checklist",
    "Create a reusable checklist (a list of subtasks): from items, or from_task to save that task's subtasks (done ones too, cancelled ones not) as one.",
    obj(
      {
        name: str("The checklist's name."),
        items: list(
          "The items, in order. Each: a title and optional notes.",
          obj({ title: str("Item title."), notes: text("Notes.") }, ["title"]),
          200,
        ),
        from_task: TASK,
        in_project: IN_PROJECT,
      },
      ["name"],
    ),
    (ctx, args) => write.createChecklist(ctx, args),
  ),
  writeTool(
    "apply_checklist",
    "Apply a checklist to a task",
    "Add a checklist's items as subtasks of a task (a top-level one), due with it. Items whose title the task already has as a subtask are skipped and listed.",
    obj(
      {
        checklist: str("The checklist's id or exact name."),
        task: TASK,
        in_project: IN_PROJECT,
      },
      ["checklist", "task"],
    ),
    (ctx, args) => write.applyChecklist(ctx, args),
  ),
  writeTool(
    "add_talking_point",
    "Add a 1:1 talking point",
    "Add something to raise at the next 1:1 with a person, last on their list. Optionally link a task (its title is the text when none is given); a task already on their open list is refused.",
    obj(
      {
        person: str("The person: id, @handle or exact name."),
        text: text("What to talk about."),
        task: TASK,
        in_project: IN_PROJECT,
      },
      ["person"],
    ),
    (ctx, args) => write.addTalkingPoint(ctx, args),
  ),
  writeTool(
    "complete_talking_point",
    "Check off a 1:1 talking point",
    "Mark a talking point discussed (it leaves the open list and shows under Discussed for 30 days), or done: false to put it back on the list.",
    obj(
      {
        point: str(
          "The point's id (from list_talking_points), or its exact text together with person.",
        ),
        person: str(
          "The person whose point it is: id, @handle or exact name. Needed when point is text.",
        ),
        done: bool("false puts the point back on the open list. Default true."),
      },
      ["point"],
    ),
    (ctx, args) => write.completeTalkingPoint(ctx, args),
  ),
  writeTool(
    "upsert_person",
    "Create or update a person",
    "Update the person given by person (id, @handle or name), or create a new one when person is omitted.",
    obj({
      person: str("Existing person to update: id, @handle or exact name."),
      name: str("Display name."),
      handle: str("Handle without @ (unique)."),
      slack_handle: text("Slack handle."),
      email: text("Email."),
      note: text("Note."),
    }),
    (ctx, args) => write.upsertPerson(ctx, args),
  ),
  writeTool(
    "import_markdown",
    "Import the Google Doc",
    "Import the old Google Doc to-do list from its Markdown export: # headings become projects, ## stages, ☐/☑ lines tasks with 📅 dates. Idempotent per (project, title, due). dry_run (default true) only reports what would be created.",
    obj(
      {
        markdown: str("The document's Markdown export."),
        dry_run: bool("Report only, write nothing (default true)."),
      },
      ["markdown"],
    ),
    (ctx, args) => write.importMarkdown(ctx, args),
  ),
];

const BY_NAME = new Map(ENTRIES.map((e) => [e.name, e]));

/** Every tool's public definition, in catalogue order. */
export const TOOL_DEFINITIONS: readonly ToolDefinition[] = ENTRIES.map(
  ({ run: _run, ...def }) => def,
);

/** The tools a client may see with the given settings. */
export function availableTools(options: {
  allowWrites: boolean;
}): ToolDefinition[] {
  return TOOL_DEFINITIONS.filter(
    (t) => t.access !== "write" || options.allowWrites,
  );
}

export function toolAccess(name: string): ToolAccess | null {
  return BY_NAME.get(name)?.access ?? null;
}

export const WRITES_OFF_MESSAGE =
  "Changes are turned off. The user can allow them in Taskbook: Settings -> MCP -> Allow writes.";

/**
 * Run one tool. Throws {@link ToolError} for a request that cannot be
 * carried out, with a message meant for the model (store errors included).
 */
export function runTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
  options: { allowWrites: boolean },
): unknown {
  const entry = BY_NAME.get(name);
  if (!entry) throw new ToolError(`Unknown tool: ${name}`);
  if (entry.access === "write" && !options.allowWrites)
    throw new ToolError(WRITES_OFF_MESSAGE);
  const problem = checkArgs(entry.inputSchema, args);
  if (problem) throw new ToolError(problem);
  try {
    return entry.run(ctx, args as never);
  } catch (err) {
    if (err instanceof StoreError) throw new ToolError(err.message);
    throw err;
  }
}

/** Shown to the model once per session. */
export const SERVER_INSTRUCTIONS = `Taskbook is the user's personal to-do app: projects (with ordered stages and links), tasks (status todo / doing / waiting / done / cancelled, due date and time, reminders, people, links to Slack / Jira / pages, subtasks, repeat rules, comments), templates, checklists (reusable lists of subtasks: apply_checklist) and per-person 1:1 lists of talking points (list_talking_points).

- Arguments that name a project, stage, task, person, template or checklist take its id or its exact name (case-insensitive; people also by @handle). An ambiguous name is refused with the candidates' ids. Ids are safest; the list and get tools return them.
- Dates are YYYY-MM-DD and times HH:MM, Europe/Warsaw. Every task has a due date (today when none is given); it can be moved, never removed. "Overdue" tasks are open tasks due before today: their real status is unknown, so ask the user before assuming one is done.
- Every change is recorded in the task's history as made by "mcp" and shows in the open window at once. There is no undo; prefer completing or cancelling over delete_task.
- Jira links carry the ticket's status. Taskbook can refresh them from Jira by itself (Settings > Jira); list_jira_links says whether it does. If not, look the keys up in Jira, then set_jira_status for each. When every Jira ticket of an open task turns done (not by the user's hand), Taskbook suggests completing it (jiraDoneSuggested; list_tasks jira_done finds them): complete_task accepts, dismiss_jira_done hides it.
- A waiting task can name who it waits on (update_task waiting_on); its due date is the follow-up date.
- A task can be blocked by others (add_blocker / remove_blocker): it is blocked while one of them is open. complete_task says which tasks it unblocked.
- A task can be parked in Someday (update_task someday: true): it keeps its due date but is never due or overdue, and stays out of get_agenda and notifications. list_tasks someday: true lists them; update_task with a new due (or someday: false) schedules one back.
- Stages can have planned start and end dates (update_project stage_dates). Where they are missing, a stage's span comes from its tasks' due dates; get_timeline shows every active project's stages in a date range, and list_projects / get_project name the current stage (the one running today). Each stage's readiness is the share of its top-level tasks done (cancelled ones left out); its warnings say when a stage ends within 3 days or has ended with tasks still open, or has open tasks due after its own end date (slipping).
- Active projects have a health: Off track when a stage with its own end date has ended with tasks open or 3+ tasks are overdue; At risk when a task is overdue, a stage is slipping, a task has been blocked for over 3 days or waiting for over 7; else On track. "Quiet" means no change in 14 days or more. Each reason lists its tasks in get_project.
- Focus sessions: start_focus puts a timer on a task (one at a time), stop_focus ends it early; time focused is logged on the task (get_task focusedMinutes).
- create_task accepts a quick-add line (@person #project /stage tomorrow 15:00 every monday URLs) when that is easier than fields; create_tasks takes many such lines at once (a list the user pasted). When their result has a warning (create_task: similar open tasks; create_tasks: possible_duplicates, rows like open tasks or repeating earlier rows), tell the user it may be a duplicate and ask before deleting either.`;
