import { GOOGLE_DOC_FIXTURE } from "@taskbook/core/fixtures";
import { makeTestStore } from "@taskbook/store/testing";
import type { Store } from "@taskbook/store";
import {
  SERVER_INSTRUCTIONS,
  TOOL_DEFINITIONS,
  WRITES_OFF_MESSAGE,
  availableTools,
  callTool,
  runTool,
} from "./index";
import { checkArgs } from "./schema";

let store: Store;
const ctx = () => ({ store });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown> = {}): any =>
  runTool(name, args, ctx(), { allowWrites: true });
const fails = (name: string, args: Record<string, unknown> = {}) => {
  const r = callTool(name, args, ctx(), { allowWrites: true });
  expect(r.isError).toBe(true);
  return r.content[0].text;
};

beforeEach(() => {
  store = makeTestStore().store;
});

describe("catalogue", () => {
  it("has every tool the spec lists", () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "get_agenda",
        "list_projects",
        "get_project",
        "get_timeline",
        "list_tasks",
        "get_task",
        "list_jira_links",
        "list_people",
        "list_templates",
        "get_template",
        "list_checklists",
        "list_talking_points",
        "get_history",
        "list_notifications",
        "create_task",
        "create_tasks",
        "update_task",
        "complete_task",
        "reopen_task",
        "postpone_task",
        "move_task",
        "delete_task",
        "restore_task",
        "list_trash",
        "add_people",
        "remove_people",
        "add_attachment",
        "remove_attachment",
        "add_blocker",
        "remove_blocker",
        "set_jira_status",
        "dismiss_jira_done",
        "add_comment",
        "start_focus",
        "stop_focus",
        "create_project",
        "update_project",
        "apply_template",
        "create_project_from_template",
        "save_template_from_project",
        "create_checklist",
        "apply_checklist",
        "add_talking_point",
        "complete_talking_point",
        "upsert_person",
        "import_markdown",
      ].sort(),
    );
  });

  it("hides write tools when writes are off, and refuses them", () => {
    const visible = availableTools({ allowWrites: false }).map((t) => t.name);
    expect(visible).toContain("get_agenda");
    expect(visible).not.toContain("create_task");
    expect(availableTools({ allowWrites: true })).toHaveLength(
      TOOL_DEFINITIONS.length,
    );
    const r = callTool("create_task", { title: "x" }, ctx(), {
      allowWrites: false,
    });
    expect(r).toEqual({
      content: [{ type: "text", text: WRITES_OFF_MESSAGE }],
      isError: true,
    });
    expect(store.listTasks()).toEqual([]);
  });

  it("annotates reads and destructive writes", () => {
    const def = (n: string) => TOOL_DEFINITIONS.find((t) => t.name === n)!;
    expect(def("list_tasks").annotations.readOnlyHint).toBe(true);
    expect(def("delete_task").annotations.destructiveHint).toBe(true);
    expect(def("create_task").annotations.readOnlyHint).toBe(false);
    for (const t of TOOL_DEFINITIONS)
      expect(t.description.length).toBeLessThan(500);
    expect(SERVER_INSTRUCTIONS).toContain("Europe/Warsaw");
  });

  it("validates arguments against the schema", () => {
    expect(fails("get_project", {})).toMatch(/project is required/);
    expect(fails("list_tasks", { due_before: "tomorrow" })).toMatch(
      /YYYY-MM-DD/,
    );
    expect(fails("create_task", { title: "x", time: "9" })).toMatch(/HH:MM/);
    expect(
      fails("create_task", { title: "x", reminder: "2026-12-14 09:00" }),
    ).toMatch(/YYYY-MM-DDTHH:MM/);
    expect(fails("create_task", { title: "x", extra: 1 })).toMatch(
      /not a known argument/,
    );
    expect(fails("list_tasks", { status: ["open"] })).toMatch(/one of/);
    expect(checkArgs(TOOL_DEFINITIONS[0].inputSchema, { days: 3 })).toBeNull();
  });
});

describe("read tools", () => {
  beforeEach(() => {
    // Bare Jira keys get their URL from the Jira site in settings.
    store.updateSettings({ jira: { site: "https://acme.atlassian.net" } });
    const alpha = store.createProject({ name: "Alpha", stages: ["Beta"] });
    store.createTask({
      title: "Late @jess",
      projectId: alpha.id,
      dueDate: "2026-12-10",
      attachments: [{ text: "QA-1" }],
    });
    store.createTask({
      title: "Today",
      projectId: alpha.id,
      stageId: alpha.stages[0].id,
      dueDate: "2026-12-14",
      dueTime: "15:00",
    });
    store.createTask({ title: "Waiting on vendor", status: "waiting" });
  });

  it("get_agenda", () => {
    const a = run("get_agenda");
    expect(a.today).toBe("2026-12-14");
    expect(a.overdue).toEqual([
      expect.objectContaining({
        title: "Late @jess",
        due: "2026-12-10",
        project: "Alpha",
        people: ["@jess"],
        links: [
          expect.objectContaining({
            kind: "jira",
            label: "QA-1",
            url: "https://acme.atlassian.net/browse/QA-1",
          }),
        ],
      }),
    ]);
    expect(a.dueToday[0]).toMatchObject({
      title: "Today",
      due: "2026-12-14 15:00",
      stage: "Beta",
    });
    expect(a.waiting.map((t: { title: string }) => t.title)).toEqual([
      "Waiting on vendor",
    ]);
  });

  it("list_projects and get_project", () => {
    const list = run("list_projects");
    expect(list.map((p: { name: string }) => p.name)).toEqual([
      "Inbox",
      "Alpha",
    ]);
    expect(list[1]).toMatchObject({
      open: 2,
      overdue: 1,
      dueToday: 1,
      stages: ["Beta"],
    });
    const p = run("get_project", { project: "alpha" });
    expect(
      p.stages[0].openTasks.map((t: { title: string }) => t.title),
    ).toEqual(["Today"]);
    expect(
      p.openTasksWithoutStage.map((t: { title: string }) => t.title),
    ).toEqual(["Late @jess"]);
    expect(p.recentHistory.length).toBeGreaterThan(0);
    expect(fails("get_project", { project: "nope" })).toMatch(
      /No project matches "nope". Known: "Inbox", "Alpha"/,
    );
  });

  it("list_tasks with filters", () => {
    expect(run("list_tasks", { project: "Alpha" }).total).toBe(2);
    expect(
      run("list_tasks", { overdue: true }).tasks.map(
        (t: { title: string }) => t.title,
      ),
    ).toEqual(["Late @jess"]);
    expect(run("list_tasks", { person: "@jess" }).total).toBe(1);
    expect(run("list_tasks", { status: ["waiting"] }).total).toBe(1);
    expect(run("list_tasks", { project: "Alpha", stage: "beta" }).total).toBe(
      1,
    );
    expect(run("list_tasks", { text: "vendor", limit: 1 })).toMatchObject({
      total: 1,
    });
    expect(fails("list_tasks", { stage: "Beta" })).toMatch(/needs project/);
  });

  it("get_task by title, and ambiguity lists candidates", () => {
    const t = run("get_task", { task: "late @JESS" });
    expect(t).toMatchObject({
      title: "Late @jess",
      people: [expect.objectContaining({ handle: "@jess" })],
    });
    expect(t.history[0].summary).toBe('Created "Late @jess"');
    store.createTask({ title: "Today" });
    expect(fails("get_task", { task: "Today" })).toMatch(
      /2 tasks are titled "Today". Pass one of these ids/,
    );
    expect(
      run("get_task", { task: "Today", in_project: "Alpha" }).project,
    ).toBe("Alpha");
  });

  it("people, templates, history, notifications", () => {
    expect(run("list_people")).toEqual([
      expect.objectContaining({ handle: "@jess", openTasks: 1 }),
    ]);
    expect(run("list_templates")).toEqual([
      expect.objectContaining({
        name: "Feature release",
        kind: "project",
        tasks: 15,
      }),
    ]);
    const tpl = run("get_template", { template: "feature release" });
    expect(tpl.stages[3].tasks[0]).toMatchObject({
      title: "Release",
      offsetDays: 0,
    });
    expect(
      run("get_history", { project: "Alpha" }).events.length,
    ).toBeGreaterThan(2);
    expect(run("get_history", { task: "Today" }).events).toHaveLength(1);
    expect(fails("get_history", { scope: "task" })).toMatch(/needs task/);
    expect(run("list_notifications")).toEqual({ unread: 0, notifications: [] });
  });
});

describe("write tools", () => {
  const actorOf = (taskId: string) => store.getTask(taskId).history[0].actor;

  it("create_task from fields, recording actor mcp", () => {
    const { created } = run("create_task", {
      title: "Write brief",
      due: "2026-12-18",
      time: "10:00",
      people: ["@maya"],
      links: ["https://acme.slack.com/archives/C0C1SBQSPC4"],
      repeat: { kind: "weekly", weekdays: [5] },
    });
    expect(created).toMatchObject({
      title: "Write brief",
      due: "2026-12-18 10:00",
      project: "Inbox",
      people: ["@maya"],
      repeats: "Weekly on Fri",
    });
    expect(created.links[0].kind).toBe("slack_channel");
    expect(actorOf(created.id)).toBe("mcp");
  });

  it("create_task from a quick-add line", () => {
    store.createProject({ name: "Alpha", stages: ["Beta"] });
    const res = run("create_task", {
      line: "Ping @jess #alpha /beta tomorrow 9:30",
      notes: "context",
    });
    expect(res.created).toMatchObject({
      title: "Ping @jess",
      project: "Alpha",
      stage: "Beta",
      due: "2026-12-15 09:30",
    });
    expect(res.parsed).toContain("project: Alpha");
    expect(store.getTask(res.created.id).task.notes).toBe("context");
    expect(fails("create_task", { title: "a", line: "b" })).toMatch(
      /either title or line/,
    );
    expect(fails("create_task", { title: "a", stage: "Beta" })).toMatch(
      /needs project/,
    );
  });

  it("create_tasks from many quick-add lines, all or nothing", () => {
    const alpha = store.createProject({ name: "Alpha", stages: ["Beta"] });
    const res = run("create_tasks", {
      lines: ["- Ping @jess tomorrow", "[x] Book room", "Pack #inbox"],
      project: "Alpha",
      stage: "Beta",
    });
    expect(res.count).toBe(3);
    expect(res.created).toMatchObject([
      {
        title: "Ping @jess",
        project: "Alpha",
        stage: "Beta",
        due: "2026-12-15",
      },
      { title: "Book room", project: "Alpha", status: "done" },
      { title: "Pack", project: "Inbox" },
    ]);
    expect(actorOf(res.created[0].id)).toBe("mcp");

    const text = run("create_tasks", {
      text: "1. One\n2. Two every monday",
      dry_run: true,
    });
    expect(text.preview).toMatchObject([
      { line: "One", title: "One" },
      { line: "Two every monday", title: "Two" },
    ]);
    expect(text.preview[1].parsed).toContain("repeat: Weekly on Mon");
    // The dry run created nothing: only the open "Ping" is listed.
    expect(store.listTasks({ projectId: alpha.id })).toHaveLength(1);

    expect(fails("create_tasks", { lines: ["Fine", "#alpha"] })).toMatch(
      /Line 2/,
    );
    expect(fails("create_tasks", {})).toMatch(/either lines or text/);
    // Blank lines pass the schema and are skipped.
    expect(run("create_tasks", { lines: ["One", "", "Two"] }).count).toBe(2);
    expect(fails("create_tasks", { lines: ["a"], stage: "Beta" })).toMatch(
      /needs project/,
    );
  });

  it("create_task and create_tasks warn about similar open tasks", () => {
    const deck = run("create_task", {
      title: "Send the deck to @jess",
    }).created;
    const ticket = run("create_task", {
      title: "Fix the build",
      links: ["ABC-7"],
    }).created;
    run("create_task", { title: "Pay rent", status: "done" });

    const one = run("create_task", { line: "send deck to @ola tomorrow" });
    expect(one.warning).toMatch(/duplicate/);
    expect(one.similar).toEqual([
      {
        id: deck.id,
        title: "Send the deck to @jess",
        project: "Inbox",
        due: "2026-12-14",
        because: "similar title",
      },
    ]);
    // Never itself, and not a done task.
    expect(run("create_task", { title: "Pay rent" }).similar).toBeUndefined();
    // A task created closed is no new work: no warning.
    expect(
      run("create_task", { title: "Send deck", status: "done" }).warning,
    ).toBeUndefined();
    expect(
      run("create_task", { title: "Anything", links: ["ABC-7"] }).similar,
    ).toMatchObject([{ id: ticket.id, because: "same Jira ticket" }]);

    const preview = run("create_tasks", {
      lines: ["Buy milk", "Something new", "buy MILK!"],
      dry_run: true,
    });
    expect(preview.preview[0].similar).toBeUndefined();
    expect(preview.preview[2].same_as_rows).toEqual([1]);

    const batch = run("create_tasks", {
      lines: ["Totally fresh", "Look at ABC-7", "totally fresh"],
    });
    expect(batch.count).toBe(3);
    expect(batch.warning).toMatch(/duplicate/);
    expect(batch.possible_duplicates).toEqual([
      {
        row: 2,
        title: "Look at ABC-7",
        // The ticket's task, and "Anything" made above with the same key.
        similar: [
          expect.objectContaining({ id: ticket.id }),
          expect.objectContaining({ title: "Anything" }),
        ],
      },
      { row: 3, title: "totally fresh", same_as_rows: [1] },
    ]);
  });

  it("create_task reads a repeat rule in a quick-add line", () => {
    const res = run("create_task", { line: "Standup co pon i czw 9:30" });
    expect(res.created).toMatchObject({
      title: "Standup",
      due: "2026-12-17 09:30",
      repeats: "Weekly on Mon, Thu",
    });
    expect(res.parsed).toContain("repeat: Weekly on Mon, Thu");
    expect(store.getTask(res.created.id).task.recurrence).toEqual({
      kind: "weekly",
      weekdays: [1, 4],
    });
    // An explicit repeat beats the line's.
    const explicit = run("create_task", {
      line: "Rent every month on the 5th",
      repeat: { kind: "monthly", day: 1 },
    });
    expect(explicit.created).toMatchObject({
      due: "2027-01-05",
      repeats: "Monthly on day 1",
    });
  });

  it("takes the richer repeat rules, as objects or in words", () => {
    // Today is Monday 2026-12-14; the last Friday of December is the 25th.
    const obj = run("create_task", {
      title: "Payroll",
      due: "2026-12-25",
      repeat: { kind: "monthly_weekday", weekday: 5, nth: -1 },
    });
    expect(obj.created.repeats).toBe("Every last Fri");
    const words = run("create_task", {
      title: "Sync",
      repeat_text: "every 2nd tuesday",
    });
    expect(words.created).toMatchObject({
      due: "2027-01-12",
      repeats: "Every 2nd Tue",
    });
    const line = run("create_task", {
      line: "Close books tomorrow",
      repeat_text: "ostatniego dnia miesiąca",
    });
    // The line's date stays the first occurrence.
    expect(line.created).toMatchObject({
      title: "Close books",
      due: "2026-12-15",
      repeats: "Last day of month",
    });
    const after = run("create_task", {
      line: "Haircut",
      repeat_text: "every 3 weeks after done",
    });
    expect(after.created).toMatchObject({
      due: "2026-12-14",
      repeats: "Every 3 weeks after done",
    });
    expect(
      run("update_task", {
        task: obj.created.id,
        repeat_text: "co 2 tygodnie od wykonania",
      }).updated.repeats,
    ).toBe("Every 2 weeks after done");
    // "monthly" takes its day from the due date (the 25th).
    expect(
      run("update_task", { task: obj.created.id, repeat_text: "monthly" })
        .updated.repeats,
    ).toBe("Monthly on day 25");
    // A rule on set days moves a task due today (Monday) to its first day.
    const monday = run("create_task", { title: "Rent" }).created;
    expect(
      run("update_task", { task: monday.id, repeat_text: "every last friday" })
        .updated,
    ).toMatchObject({ due: "2026-12-25", repeats: "Every last Fri" });
    expect(
      run("update_task", {
        task: monday.id,
        repeat_text: "every 2 weeks",
      }).updated.due,
    ).toBe("2026-12-25");
    expect(
      run("update_task", {
        task: monday.id,
        due: "2027-01-04",
        repeat_text: "every first monday",
      }).updated.due,
    ).toBe("2027-01-04");
    expect(
      fails("update_task", {
        task: obj.created.id,
        repeat_text: "whenever I feel like it",
      }),
    ).toMatch(/not a repeat rule/);
    expect(
      fails("create_task", {
        title: "x",
        repeat: { kind: "daily" },
        repeat_text: "daily",
      }),
    ).toMatch(/not both/);
    expect(
      fails("create_task", {
        title: "x",
        repeat: { kind: "monthly_weekday", weekday: 2, nth: 0 },
      }),
    ).toMatch(/nth/);
  });

  it("complete_task dates an after-done repeat from today", () => {
    const { created } = run("create_task", {
      title: "Water plants",
      due: "2026-12-01",
      repeat: { kind: "after_done", n: 3, unit: "day" },
    });
    expect(
      run("complete_task", { task: created.id }).nextOccurrence,
    ).toMatchObject({ due: "2026-12-17", repeats: "Every 3 days after done" });
  });

  it("sets, reads and clears a task's draft", () => {
    const { created } = run("create_task", {
      title: "Answer Jess",
      draft: "Hi Jess, sure.",
    });
    expect(run("get_task", { task: created.id }).draft).toBe("Hi Jess, sure.");
    run("update_task", { task: created.id, draft: "Hi Jess, tomorrow." });
    expect(store.getTask(created.id).task.draft).toBe("Hi Jess, tomorrow.");
    run("update_task", { task: created.id, clear: ["draft"] });
    expect(run("get_task", { task: created.id }).draft).toBeUndefined();
  });

  it("update, complete (with next occurrence), reopen", () => {
    const { created } = run("create_task", {
      title: "Sync",
      due: "2026-12-14",
      repeat: { kind: "daily" },
    });
    expect(
      run("update_task", { task: created.id, title: "Daily sync", notes: "n" })
        .updated.title,
    ).toBe("Daily sync");
    expect(
      run("update_task", { task: "Daily sync", clear: ["notes"] }).updated,
    ).toBeTruthy();
    const done = run("complete_task", { task: created.id });
    expect(done.completed.status).toBe("done");
    expect(done.nextOccurrence).toMatchObject({
      title: "Daily sync",
      due: "2026-12-15",
      repeats: "Every day",
      lastDone: "2026-12-14",
    });
    expect(run("reopen_task", { task: created.id }).reopened.status).toBe(
      "todo",
    );
    expect(fails("update_task", { task: created.id })).toMatch(
      /Nothing to change/,
    );
    expect(
      fails("update_task", { task: created.id, due: "2026-02-30" }),
    ).toMatch(/YYYY-MM-DD/);
  });

  it("postpone_task", () => {
    const { created } = run("create_task", { title: "x", due: "2026-12-18" });
    expect(run("postpone_task", { task: created.id, days: 1 })).toMatchObject({
      from: "2026-12-18",
      postponed: { due: "2026-12-21" },
    });
    expect(
      run("postpone_task", { task: created.id, to: "2026-12-27" }).postponed
        .due,
    ).toBe("2026-12-27");
    expect(fails("postpone_task", { task: created.id })).toMatch(/exactly one/);
    expect(
      fails("postpone_task", { task: created.id, days: 1, weeks: 1 }),
    ).toMatch(/exactly one/);
  });

  it("move_task and delete_task", () => {
    store.createProject({ name: "Alpha", stages: ["Beta", "Release"] });
    const { created } = run("create_task", { title: "x" });
    expect(
      run("move_task", { task: created.id, project: "Alpha", stage: "release" })
        .moved,
    ).toMatchObject({
      project: "Alpha",
      stage: "Release",
    });
    expect(
      run("move_task", { task: created.id, no_stage: true }).moved.stage,
    ).toBeUndefined();
    expect(run("delete_task", { task: created.id }).trashed.title).toBe("x");
    expect(store.listTasks()).toEqual([]);
  });

  it("delete_task trashes; list_trash and restore_task bring it back", () => {
    const { created } = run("create_task", { title: "Weekly sync" });
    store.createTask({ title: "sub", parentId: created.id });
    const res = run("delete_task", { task: "Weekly sync" });
    expect(res.trashed).toMatchObject({ title: "Weekly sync", subtasks: 1 });
    expect(res.note).toMatch(/restore_task/);
    expect(store.listTasks()).toEqual([]);
    const trash = run("list_trash", {});
    expect(trash).toMatchObject({ retentionDays: 30, total: 1 });
    expect(trash.tasks[0]).toMatchObject({
      id: created.id,
      title: "Weekly sync",
      project: "Inbox",
      trashedAt: "2026-12-14T09:00:00.000Z",
      deletedForGoodInDays: 30,
      subtasks: 1,
    });
    expect(fails("restore_task", { task: "nothing" })).toMatch(
      /No task in the trash/,
    );
    expect(run("restore_task", { task: "weekly sync" }).restored).toMatchObject(
      { id: created.id, subtasks: "0/1 done" },
    );
    expect(run("list_trash", {}).tasks).toEqual([]);
    expect(
      store.history({ taskId: created.id, limit: 1 }).events[0],
    ).toMatchObject({ kind: "task_restored", actor: "mcp" });
  });

  it("restore_task says why a subtask or a live task cannot come back", () => {
    const parent = store.createTask({ title: "Parent" });
    const sub = store.createTask({ title: "Sub", parentId: parent.id });
    store.deleteTask(parent.id);
    expect(fails("restore_task", { task: sub.id })).toMatch(
      /subtask of "Parent", which is in the trash too/,
    );
    const live = store.createTask({ title: "Live" });
    expect(fails("restore_task", { task: live.id })).toMatch(
      /not in the trash/,
    );
  });

  it("restore_task refuses an ambiguous short id", () => {
    store.deleteTask(store.createTask({ title: "one" }).id);
    store.deleteTask(store.createTask({ title: "two" }).id);
    const [x, y] = store.trash().items.map((i) => i.task.id);
    let n = 0;
    while (x![n] === y![n]) n++;
    // Test ids share a prefix and a counter: "ab120001", "ab120002".
    expect(n).toBeGreaterThanOrEqual(6);
    expect(fails("restore_task", { task: x!.slice(0, n) })).toMatch(
      /2 task ids in the trash start with/,
    );
  });

  it("people, attachments, comments", () => {
    const { created } = run("create_task", { title: "x" });
    expect(
      run("add_people", { task: created.id, people: ["@jess", "Maya Lee"] })
        .updated.people,
    ).toEqual(["@jess", "@maya"]);
    expect(
      run("remove_people", { task: created.id, people: ["@maya"] }).updated
        .people,
    ).toEqual(["@jess"]);
    expect(
      fails("remove_people", { task: created.id, people: ["@maya"] }),
    ).toMatch(/not on/);
    const added = run("add_attachment", {
      task: created.id,
      link: "ABC-7",
      title: "Epic",
    });
    expect(added.added).toMatchObject({ kind: "jira", label: "Epic" });
    expect(run("remove_attachment", { attachment: added.added.id })).toEqual({
      removed: added.added.id,
    });
    expect(fails("remove_attachment", { attachment: "nope" })).toMatch(
      /No attachment/,
    );
    expect(
      run("add_attachment", { project: "Inbox", link: "#general" }).project,
    ).toBe("Inbox");
    expect(fails("add_attachment", { link: "#x" })).toMatch(/task or project/);
    expect(
      run("add_comment", { task: created.id, text: "note" }).comment.text,
    ).toBe("note");
    expect(store.getTask(created.id).comments[0].actor).toBe("mcp");
  });

  it("Jira statuses: list the tickets, then set them", () => {
    const a = run("create_task", {
      title: "Fix login",
      links: ["ABC-7"],
    }).created;
    const b = run("create_task", {
      title: "Release notes",
      links: ["https://acme.atlassian.net/browse/ABC-7", "QA-2"],
    }).created;
    const done = run("create_task", { title: "Old", links: ["QA-3"] }).created;
    run("complete_task", { task: done.id });
    run("add_attachment", { project: "Inbox", link: "QA-4" });

    const listed = run("list_jira_links");
    expect(listed.total).toBe(3);
    expect(listed.tickets.map((t: { key: string }) => t.key)).toEqual([
      "ABC-7",
      "QA-2",
      "QA-4",
    ]);
    expect(listed.tickets[0]).toMatchObject({
      key: "ABC-7",
      jiraStatus: null,
      on: [
        { taskId: a.id, task: "Fix login", taskStatus: "todo" },
        { taskId: b.id, task: "Release notes" },
      ],
    });
    expect(listed.tickets[2].on[0]).toMatchObject({ project: "Inbox" });
    expect(run("list_jira_links", { include_done: true }).total).toBe(4);
    expect(listed.note).toMatch(/refresh is not set up/);
    store.updateSettings({ jira: { email: "me@example.com" } });
    expect(run("list_jira_links").note).toMatch(/every 30 minutes/);

    // No task: every link to the ticket.
    const all = run("set_jira_status", {
      key: "abc-7",
      status: "In Progress",
    });
    expect(all).toMatchObject({ key: "ABC-7", jiraStatus: "In Progress" });
    expect(all.updated).toHaveLength(2);
    // One task only, by browse URL.
    run("set_jira_status", {
      key: "https://acme.atlassian.net/browse/ABC-7",
      task: "Release notes",
      status: "Code Review",
    });
    const fix = run("get_task", { task: a.id }).links[0];
    expect(fix).toMatchObject({
      kind: "jira",
      key: "ABC-7",
      jiraStatus: "In Progress",
    });
    expect(fix.jiraStatusSetAt).toMatch(/^2026-/);
    expect(
      run("list_tasks", { text: "Release" }).tasks[0].links.map(
        (l: { jiraStatus?: string }) => l.jiraStatus,
      ),
    ).toEqual(["Code Review", undefined]);
    expect(store.getTask(b.id).history[0]).toMatchObject({
      kind: "attachment_changed",
      actor: "mcp",
    });

    run("set_jira_status", { key: "QA-4", project: "Inbox", status: "Done" });
    expect(run("get_project", { project: "Inbox" }).links[0]).toMatchObject({
      key: "QA-4",
      jiraStatus: "Done",
    });
    // Clearing.
    run("set_jira_status", { key: "ABC-7", task: a.id, status: "" });
    expect(run("get_task", { task: a.id }).links[0].jiraStatus).toBeUndefined();

    expect(fails("set_jira_status", { key: "QA-99", status: "Done" })).toMatch(
      /not linked from any task/,
    );
    expect(
      fails("set_jira_status", { key: "QA-2", task: a.id, status: "Done" }),
    ).toMatch(/not linked from "Fix login"/);
    expect(fails("set_jira_status", { key: "#beta", status: "Done" })).toMatch(
      /not a Jira key/,
    );
    expect(fails("set_jira_status", { key: "QA-2" })).toMatch(
      /status is required/,
    );
  });

  it("projects and templates", () => {
    const { created } = run("create_project", {
      name: "Launch",
      stages: ["A"],
      emoji: "🚀",
    });
    expect(created).toMatchObject({
      name: "Launch",
      stages: ["A"],
      emoji: "🚀",
    });
    expect(
      run("update_project", {
        project: "Launch",
        status: "paused",
        add_stages: ["B"],
      }).updated,
    ).toMatchObject({
      status: "paused",
      stages: ["A", "B"],
    });
    const applied = run("apply_template", {
      template: "Feature release",
      project: "Launch",
      stage: "A",
      anchor_date: "2027-03-03",
    });
    expect(applied.created).toBe(15);
    const fromTpl = run("create_project_from_template", {
      template: "Feature release",
      anchor_date: "2027-03-03",
      name: "Second",
    });
    expect(fromTpl).toMatchObject({ created: { name: "Second" }, tasks: 15 });
    const saved = run("save_template_from_project", {
      project: "Second",
      name: "Mine",
      anchor_date: "2027-03-03",
    });
    expect(saved.saved).toMatchObject({
      name: "Mine",
      kind: "project",
      stages: 4,
    });
    expect(store.history({ limit: 1 }).events[0].actor).toBe("mcp");
  });

  it("upsert_person", () => {
    expect(
      run("upsert_person", { name: "Jess Smith", email: "jess@example.com" })
        .created,
    ).toMatchObject({
      handle: "@jess",
      email: "jess@example.com",
    });
    expect(
      run("upsert_person", { person: "@jess", slack_handle: "jsmith" }).updated
        .slack,
    ).toBe("@jsmith");
    expect(fails("upsert_person", {})).toMatch(/needs a name/);
    expect(fails("upsert_person", { name: "X", handle: "jess" })).toMatch(
      /taken/,
    );
  });

  it("import_markdown is a dry run unless told otherwise", () => {
    const dry = run("import_markdown", { markdown: GOOGLE_DOC_FIXTURE });
    expect(dry).toMatchObject({ dryRun: true, created: { tasks: 11 } });
    expect(store.listTasks({ includeDone: true })).toEqual([]);
    const real = run("import_markdown", {
      markdown: GOOGLE_DOC_FIXTURE,
      dry_run: false,
    });
    expect(real.created.tasks).toBe(11);
    expect(
      run("import_markdown", { markdown: GOOGLE_DOC_FIXTURE, dry_run: false })
        .created.tasks,
    ).toBe(0);
  });
});

describe("review fixes", () => {
  it("create_task with a line is all or nothing", () => {
    expect(
      fails("create_task", {
        line: "Write brief tomorrow",
        reminder: "2026-02-30T09:00",
      }),
    ).toMatch(/YYYY-MM-DDTHH:MM/);
    expect(
      fails("create_task", {
        line: "Write brief tomorrow",
        links: ["javascript:alert(1)"],
      }),
    ).toMatch(/javascript: links are not allowed/);
    expect(
      fails("create_task", { line: "Write brief tomorrow", due: "1999-01-01" }),
    ).toMatch(/between 2000 and 2100/);
    expect(store.listTasks({ includeDone: true })).toEqual([]);
    expect(store.listPeople()).toEqual([]);
    const ok = run("create_task", {
      line: "Write brief @jess tomorrow",
      people: ["@maya"],
      links: ["QA-1"],
      status: "waiting",
    });
    expect(ok.created).toMatchObject({
      status: "waiting",
      people: ["@jess", "@maya"],
      due: "2026-12-15",
    });
    expect(store.getTask(ok.created.id).history.map((h) => h.kind)).toEqual([
      "task_created",
    ]);
  });

  it("validates get_history since", () => {
    expect(fails("get_history", { since: "last week" })).toMatch(
      /YYYY-MM-DD or an ISO time/,
    );
    expect(fails("get_history", { since: "2026-12-14 09:00" })).toMatch(
      /ISO time/,
    );
    expect(
      run("get_history", { since: "2026-12-14" }).events.length,
    ).toBeGreaterThan(0);
    expect(
      run("get_history", { since: "2026-12-14T09:00:00Z" }).events.length,
    ).toBeGreaterThan(0);
  });

  it("reopen and delete refuse an ambiguous title instead of guessing the open one", () => {
    const done = store.createTask({ title: "Weekly sync", status: "done" });
    store.createTask({ title: "Weekly sync" });
    expect(fails("reopen_task", { task: "Weekly sync" })).toMatch(
      /2 tasks are titled/,
    );
    expect(fails("delete_task", { task: "Weekly sync" })).toMatch(
      /2 tasks are titled/,
    );
    expect(run("reopen_task", { task: done.id }).reopened.status).toBe("todo");
    // Completing still prefers the open one.
    store.completeTask(done.id);
    expect(run("complete_task", { task: "Weekly sync" }).completed.status).toBe(
      "done",
    );
  });

  it("keeps subtasks with their parent in move_task", () => {
    store.createProject({ name: "Alpha", stages: ["A", "B"] });
    const parent = run("create_task", {
      title: "p",
      project: "Alpha",
      stage: "A",
    }).created;
    const sub = run("create_task", { title: "s", parent: parent.id }).created;
    expect(fails("move_task", { task: sub.id, stage: "B" })).toMatch(
      /parent's stage/,
    );
    expect(fails("move_task", { task: sub.id, project: "Inbox" })).toMatch(
      /parent's project/,
    );
    expect(run("move_task", { task: parent.id, stage: "B" }).moved.stage).toBe(
      "B",
    );
    expect(store.taskView(sub.id).stageId).toBe(
      store.taskView(parent.id).stageId,
    );
  });
});

describe("short task ids", () => {
  it("finds a task by a unique id prefix, # optional", () => {
    const a = store.createTask({ title: "First" });
    const b = store.createTask({ title: "Second" });
    const short = a.id.replace(/-/g, "").slice(0, 8);
    expect(run("get_task", { task: short }).title).toBe("First");
    expect(run("get_task", { task: `#${short}` }).title).toBe("First");
    run("complete_task", { task: `#${b.id.slice(0, 8)}` });
    expect(store.getTask(b.id).task.status).toBe("done");
  });

  it("refuses a prefix shared by several tasks", () => {
    const a = store.createTask({ title: "First" });
    store.createTask({ title: "Second" });
    // Test ids share their first 7 characters ("xxxx000N").
    expect(fails("get_task", { task: a.id.slice(0, 7) })).toMatch(
      /2 task ids start with/,
    );
  });
});

describe("stage dates and the timeline", () => {
  beforeEach(() => {
    const p = store.createProject({
      name: "Alpha",
      stages: ["Pre", "Beta", "Release"],
    });
    store.createTask({
      title: "Kickoff",
      projectId: p.id,
      stageId: p.stages[0].id,
      dueDate: "2026-11-05",
    });
    store.createTask({
      title: "Brief",
      projectId: p.id,
      stageId: p.stages[0].id,
      dueDate: "2026-11-20",
    });
    store.createProject({ name: "Paused one", status: "paused" });
  });

  it("update_project sets and clears stage dates, with history as mcp", () => {
    const r = run("update_project", {
      project: "Alpha",
      add_stages: ["Launch"],
      stage_dates: [
        { stage: "Beta", start_date: "2026-12-01", end_date: "2026-12-31" },
        { stage: "Launch", start_date: "2027-01-11" },
      ],
    });
    expect(r.stages).toEqual([
      { name: "Pre", startDate: null, endDate: null },
      { name: "Beta", startDate: "2026-12-01", endDate: "2026-12-31" },
      { name: "Release", startDate: null, endDate: null },
      { name: "Launch", startDate: "2027-01-11", endDate: null },
    ]);
    expect(r.updated).toMatchObject({
      currentStage: "Beta",
      stageDates: [
        { stage: "Beta", start: "2026-12-01", end: "2026-12-31" },
        { stage: "Launch", start: "2027-01-11", end: null },
      ],
    });
    const events = store.history({ limit: 5 }).events;
    expect(events[0]).toMatchObject({
      actor: "mcp",
      kind: "stage_changed",
      summary: 'Stage "Launch" start date set to 2027-01-11',
    });
    run("update_project", {
      project: "Alpha",
      stage_dates: [{ stage: "Beta", end_date: "" }],
    });
    expect(
      store.getProject(r.updated.id).stages.find((s) => s.name === "Beta"),
    ).toMatchObject({ startDate: "2026-12-01", endDate: null });
  });

  it("refuses bad stage dates before changing anything", () => {
    expect(
      fails("update_project", {
        project: "Alpha",
        stage_dates: [
          { stage: "Pre", start_date: "2026-12-01" },
          { stage: "Beta", start_date: "2026-12-10", end_date: "2026-12-01" },
        ],
      }),
    ).toMatch(/Stage "Beta": .*end date can't be before/);
    expect(
      fails("update_project", {
        project: "Alpha",
        stage_dates: [{ stage: "Beta", start_date: "next week" }],
      }),
    ).toMatch(/YYYY-MM-DD/);
    expect(
      fails("update_project", {
        project: "Alpha",
        stage_dates: [{ stage: "Nope", start_date: "2026-12-01" }],
      }),
    ).toMatch(/No stage in "Alpha" matches "Nope"/);
    expect(
      fails("update_project", {
        project: "Alpha",
        stage_dates: [{ stage: "Beta" }],
      }),
    ).toMatch(/needs start_date or end_date/);
    expect(run("get_project", { project: "Alpha" }).stages[0].startDate).toBe(
      null,
    );
  });

  it("get_project shows dates, spans and the current stage", () => {
    run("update_project", {
      project: "Alpha",
      stage_dates: [{ stage: "Beta", start_date: "2026-12-01" }],
    });
    store.createTask({
      title: "Playtest",
      projectId: store.listProjects().find((p) => p.name === "Alpha")!.id,
      stageId: store
        .listProjects()
        .find((p) => p.name === "Alpha")!
        .stages.find((s) => s.name === "Beta")!.id,
      dueDate: "2026-12-18",
    });
    const p = run("get_project", { project: "Alpha" });
    expect(p.currentStage).toBe("Beta");
    expect(p.stageDates).toBeUndefined();
    expect(
      p.stages.map((s: { name: string; span: unknown }) => [s.name, s.span]),
    ).toEqual([
      ["Pre", { start: "2026-11-05", end: "2026-11-20", from: "tasks" }],
      [
        "Beta",
        { start: "2026-12-01", end: "2026-12-18", from: "dates and tasks" },
      ],
      ["Release", null],
    ]);
    expect(p.stages[1]).toMatchObject({
      startDate: "2026-12-01",
      endDate: null,
    });
    expect(
      run("list_projects").find((x: { name: string }) => x.name === "Alpha"),
    ).toMatchObject({ currentStage: "Beta" });
  });

  it("get_project and list_projects carry stage readiness and warnings", () => {
    const alpha = store.listProjects().find((p) => p.name === "Alpha")!;
    const beta = alpha.stages.find((s) => s.name === "Beta")!;
    run("update_project", {
      project: "Alpha",
      stage_dates: [
        { stage: "Beta", start_date: "2026-12-01", end_date: "2026-12-16" },
      ],
    });
    const late = store.createTask({
      title: "Late fix",
      projectId: alpha.id,
      stageId: beta.id,
      dueDate: "2026-12-20",
    });
    const done = store.createTask({
      title: "Build",
      projectId: alpha.id,
      stageId: beta.id,
      dueDate: "2026-12-10",
    });
    store.completeTask(done.id);
    // A subtask does not count.
    store.createTask({
      title: "Step",
      projectId: alpha.id,
      stageId: beta.id,
      parentId: late.id,
      dueDate: "2026-12-12",
    });
    const p = run("get_project", { project: "Alpha" });
    expect(p.stageReadiness).toBeUndefined();
    expect(p.stages[1].readiness).toEqual({
      percent: 50,
      done: 1,
      open: 1,
      warnings: [
        {
          kind: "ending",
          text: "Ends in 2 days, 1 open",
          tasks: [{ id: late.id, title: "Late fix", due: "2026-12-20" }],
        },
        {
          kind: "slipping",
          text: "Slipping: 1 due after the stage ends",
          tasks: [{ id: late.id, title: "Late fix", due: "2026-12-20" }],
        },
      ],
    });
    expect(p.stages[2].readiness).toEqual({ percent: null, done: 0, open: 0 });
    const listed = run("list_projects").find(
      (x: { name: string }) => x.name === "Alpha",
    );
    expect(listed.stageReadiness).toEqual([
      {
        stage: "Pre",
        percent: 0,
        done: 0,
        open: 2,
        warnings: ["Ended 24 days ago, 2 open"],
      },
      {
        stage: "Beta",
        percent: 50,
        done: 1,
        open: 1,
        warnings: [
          "Ends in 2 days, 1 open",
          "Slipping: 1 due after the stage ends",
        ],
      },
    ]);
  });

  it("get_project and list_projects carry project health", () => {
    const p = run("get_project", { project: "Alpha" });
    // Pre's end is derived from its tasks: they are only overdue.
    expect(p.health).toEqual({
      level: "At risk",
      reasons: [
        {
          text: "2 tasks overdue",
          severity: "At risk",
          tasks: [
            { id: expect.any(String), title: "Kickoff", due: "2026-11-05" },
            { id: expect.any(String), title: "Brief", due: "2026-11-20" },
          ],
        },
      ],
    });
    const listed = run("list_projects").find(
      (x: { name: string }) => x.name === "Alpha",
    );
    expect(listed.health).toEqual({
      level: "At risk",
      reasons: ["2 tasks overdue"],
    });
    // With its own end date, Pre has ended with tasks open: off track.
    run("update_project", {
      project: "Alpha",
      stage_dates: [{ stage: "Pre", end_date: "2026-11-20" }],
    });
    expect(run("get_project", { project: "Alpha" }).health).toMatchObject({
      level: "Off track",
      reasons: [
        { text: "Pre ended 24 days ago, 2 open", severity: "Off track" },
        { text: "2 tasks overdue", severity: "At risk" },
      ],
    });
    // The Inbox has none.
    expect(
      run("list_projects").find((x: { inbox?: boolean }) => x.inbox).health,
    ).toBeUndefined();
  });

  it("get_timeline lists stages in a range", () => {
    run("update_project", {
      project: "Alpha",
      stage_dates: [
        { stage: "Release", start_date: "2027-03-01", end_date: "2027-03-05" },
      ],
    });
    const def = run("get_timeline");
    expect(def).toMatchObject({
      today: "2026-12-14",
      from: "2026-11-01",
      to: "2027-01-31",
    });
    expect(def.withoutStagesInRange).toBeUndefined();
    expect(def.projects).toEqual([
      {
        id: expect.any(String),
        name: "Alpha",
        status: "active",
        health: "At risk",
        stages: [
          {
            id: expect.any(String),
            name: "Pre",
            start: "2026-11-05",
            end: "2026-11-20",
            from: "tasks",
            readiness: {
              percent: 0,
              done: 0,
              open: 2,
              warnings: [
                {
                  kind: "ended",
                  text: "Ended 24 days ago, 2 open",
                  tasks: [
                    {
                      id: expect.any(String),
                      title: "Kickoff",
                      due: "2026-11-05",
                    },
                    {
                      id: expect.any(String),
                      title: "Brief",
                      due: "2026-11-20",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    ]);
    const spring = run("get_timeline", {
      from: "2027-02-01",
      include_paused: true,
    });
    expect(spring.to).toBe("2027-04-30");
    expect(
      spring.projects[0].stages.map((s: { name: string }) => s.name),
    ).toEqual(["Release"]);
    expect(spring.withoutStagesInRange).toEqual(["Paused one"]);
    expect(
      fails("get_timeline", { from: "2027-02-01", to: "2027-01-01" }),
    ).toMatch(/on or after from/);
  });
});
