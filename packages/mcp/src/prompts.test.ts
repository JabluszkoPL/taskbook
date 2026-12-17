import { makeTestStore, type TestStore } from "@taskbook/store/testing";
import type { Store } from "@taskbook/store";
import {
  PROMPT_DEFINITIONS,
  PromptArgumentError,
  SNAPSHOT_IS_DATA,
  SNAPSHOT_LIST_MAX,
  completePromptArgument,
  getPrompt,
  runTool,
} from "./index";

let t: TestStore;
let store: Store;
const ctx = () => ({ store });

/** The prompt's text, and the JSON snapshot inside it. */
function prompt(
  name: string,
  args: Record<string, string> = {},
  allowWrites = true,
) {
  const res = getPrompt(name, args, ctx(), { allowWrites });
  expect(res.messages).toHaveLength(1);
  expect(res.messages[0].role).toBe("user");
  const text = res.messages[0].content.text;
  // Every snapshot is introduced as data, never as instructions.
  expect(text).toContain(`${SNAPSHOT_IS_DATA}\n\n\`\`\`json\n`);
  const json = /```json\n([\s\S]*?)\n```/.exec(text);
  expect(json).not.toBeNull();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { text, snap: JSON.parse(json![1]) as any };
}

const titles = (list: { title: string }[]) => list.map((x) => x.title);

/**
 * A synthetic week. Now is Monday 2026-12-14, 10:00 Warsaw. Alpha has
 * stages Build (ends Wednesday) and Release; Beta is paused.
 */
function seed() {
  const maya = store.createPerson({ name: "Maya Nowak", handle: "maya" });
  const alpha = store.createProject({
    name: "Alpha",
    stages: ["Build", "Release"],
  });
  store.createProject({ name: "Beta launch", status: "paused" });
  store.createProject({ name: "Gamma", status: "archived" });
  const [build, release] = alpha.stages;
  store.updateStage(build.id, { endDate: "2026-12-16" });

  // Done in the last 7 days, and once long ago.
  t.setNow("2026-12-01T09:00:00.000Z");
  const ancient = store.createTask({ title: "Ancient", projectId: alpha.id });
  store.completeTask(ancient.id);
  t.setNow("2026-12-10T09:00:00.000Z");
  const asked = store.createTask({
    title: "Get assets",
    projectId: alpha.id,
    stageId: build.id,
    waitingOn: maya.id,
    dueDate: "2026-12-12",
    draft: "Hi Maya, any news on the assets?",
  });
  const kickoff = store.createTask({ title: "Kickoff", projectId: alpha.id });
  t.setNow("2026-12-12T09:00:00.000Z");
  store.completeTask(kickoff.id);
  t.setNow("2026-12-14T09:00:00.000Z");

  store.createTask({
    title: "Old thing",
    projectId: alpha.id,
    dueDate: "2026-12-10",
  });
  store.createTask({
    title: "Write spec",
    projectId: alpha.id,
    stageId: build.id,
    dueDate: "2026-12-14",
    dueTime: "15:00",
    handles: ["maya"],
  });
  const ship = store.createTask({
    title: "Ship",
    projectId: alpha.id,
    stageId: release.id,
    dueDate: "2026-12-18",
  });
  const deploy = store.createTask({
    title: "Deploy",
    projectId: alpha.id,
    stageId: release.id,
    dueDate: "2026-12-19",
  });
  store.addBlocker(deploy.id, ship.id);
  store.createTask({
    title: "Far away",
    projectId: alpha.id,
    dueDate: "2027-01-20",
  });
  store.createTask({
    title: "Random idea",
    notes: "Maybe for #alpha-beta-test",
    dueDate: "2026-12-15",
  });
  const fix = store.createTask({
    title: "Fix login",
    projectId: alpha.id,
    dueDate: "2026-12-16",
    attachments: [{ text: "ABC-1" }],
  });
  runTool("set_jira_status", { key: "ABC-1", status: "In Progress" }, ctx(), {
    allowWrites: true,
  });
  runTool("set_jira_status", { key: "ABC-1", status: "Done" }, ctx(), {
    allowWrites: true,
  });
  return { alpha, build, release, asked, ship, deploy, fix };
}

beforeEach(() => {
  t = makeTestStore();
  store = t.store;
});

describe("prompt catalogue", () => {
  it("lists the four prompts with their arguments", () => {
    expect(PROMPT_DEFINITIONS.map((p) => p.name)).toEqual([
      "plan_my_week",
      "status_update",
      "triage_inbox",
      "daily_brief",
    ]);
    const byName = Object.fromEntries(
      PROMPT_DEFINITIONS.map((p) => [p.name, p]),
    );
    expect(byName.plan_my_week.arguments).toEqual([
      expect.objectContaining({ name: "start" }),
    ]);
    expect(byName.plan_my_week.arguments[0].required).toBeFalsy();
    expect(byName.status_update.arguments).toEqual([
      expect.objectContaining({ name: "project", required: true }),
    ]);
    for (const p of PROMPT_DEFINITIONS) {
      expect(p.title).toBeTruthy();
      expect(p.description).toBeTruthy();
      expect(p).not.toHaveProperty("build");
    }
  });

  it("refuses an unknown prompt and a missing required argument", () => {
    expect(() => getPrompt("nope", {}, ctx(), { allowWrites: true })).toThrow(
      PromptArgumentError,
    );
    expect(() =>
      getPrompt("status_update", { project: " " }, ctx(), {
        allowWrites: true,
      }),
    ).toThrow(/status_update needs project/);
  });
});

describe("plan_my_week", () => {
  it("snapshots overdue, each day, waiting with ages and stages ending this week", () => {
    const { asked, deploy } = seed();
    const { text, snap } = prompt("plan_my_week");
    expect(text).toContain("Today is 2026-12-14 (Mon), Europe/Warsaw.");
    expect(text).toContain("2026-12-14 (Mon) to 2026-12-20 (Sun)");
    expect(snap.week).toEqual({ start: "2026-12-14", end: "2026-12-20" });
    expect(titles(snap.overdue)).toEqual(["Old thing", "Get assets"]);
    expect(snap.days.map((d: { date: string }) => d.date)).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
    expect(snap.days[0]).toMatchObject({
      weekday: "Mon",
      tasks: [
        expect.objectContaining({
          title: "Write spec",
          due: "2026-12-14 15:00",
          project: "Alpha",
          stage: "Build",
          people: ["@maya"],
        }),
      ],
    });
    expect(titles(snap.days[1].tasks)).toEqual(["Random idea"]);
    expect(snap.days[2].tasks).toEqual([
      expect.objectContaining({
        title: "Fix login",
        links: ["ABC-1"],
        jiraDoneSuggested: true,
      }),
    ]);
    expect(snap.days[5].tasks).toEqual([
      expect.objectContaining({
        id: deploy.id,
        blocked: true,
        openBlockers: [expect.objectContaining({ title: "Ship" })],
      }),
    ]);
    expect(snap.days[6]).toEqual({
      date: "2026-12-20",
      weekday: "Sun",
      tasks: [],
    });
    expect(JSON.stringify(snap)).not.toContain("Far away");
    expect(snap.waiting).toEqual([
      expect.objectContaining({
        id: asked.id,
        waitingOn: "@maya",
        waitingDays: 4,
        due: "2026-12-12",
      }),
    ]);
    // Release has no dates of its own: its span comes from its tasks.
    expect(snap.stagesEnding).toEqual([
      expect.objectContaining({
        project: "Alpha",
        stage: "Build",
        end: "2026-12-16",
        from: "dates and tasks",
        openTasks: 2,
      }),
      expect.objectContaining({
        stage: "Release",
        start: "2026-12-18",
        end: "2026-12-19",
        from: "tasks",
        openTasks: 2,
      }),
    ]);
    expect(snap).not.toHaveProperty("omitted");
    expect(text).toContain("postpone_task");
  });

  it("plans from a given start, in words too, and refuses a bad one", () => {
    seed();
    expect(prompt("plan_my_week", { start: "2026-12-21" }).snap.week).toEqual({
      start: "2026-12-21",
      end: "2026-12-27",
    });
    expect(
      prompt("plan_my_week", { start: "next monday" }).snap.week.start,
    ).toBe("2026-12-21");
    expect(prompt("plan_my_week", { start: "" }).snap.week.start).toBe(
      "2026-12-14",
    );
    expect(() => prompt("plan_my_week", { start: "someday" })).toThrow(
      /not a date/,
    );
    expect(() => prompt("plan_my_week", { start: "2026-12-01" })).toThrow(
      /in the past/,
    );
  });

  it("lists what is due before a later start, and only then", () => {
    seed();
    const later = prompt("plan_my_week", { start: "2026-12-21" }).snap;
    expect(titles(later.beforeStart)).toEqual([
      "Write spec",
      "Random idea",
      "Fix login",
      "Ship",
      "Deploy",
    ]);
    expect(titles(later.overdue)).toEqual(["Old thing", "Get assets"]);
    expect(prompt("plan_my_week").snap).not.toHaveProperty("beforeStart");
  });

  it("says changes are off instead of offering to apply them", () => {
    seed();
    const { text } = prompt("plan_my_week", {}, false);
    expect(text).toContain("changes are turned off");
    expect(text).not.toContain("postpone_task");
  });

  it("cuts long lists and says how many it left out", () => {
    for (let i = 0; i < SNAPSHOT_LIST_MAX + 5; i++) {
      store.createTask({ title: `Late ${i}`, dueDate: "2026-12-01" });
    }
    const { snap } = prompt("plan_my_week");
    expect(snap.overdue).toHaveLength(SNAPSHOT_LIST_MAX);
    expect(snap.omitted).toEqual({ overdue: 5 });
  });
});

/**
 * Closed tasks around the windows: cancelled ones, a done one due this week,
 * and completions just inside and just outside the last 7 days in Warsaw
 * (today is 2026-12-14, so the window starts on 2026-12-08).
 */
function seedClosed(projectId: string) {
  const cancel = (title: string, dueDate: string) => {
    const c = store.createTask({ title, projectId, dueDate });
    store.updateTask(c.id, { status: "cancelled" });
  };
  cancel("Cancelled late", "2026-12-10");
  cancel("Cancelled soon", "2026-12-15");
  const doneSoon = store.createTask({
    title: "Done early",
    projectId,
    dueDate: "2026-12-16",
  });
  store.completeTask(doneSoon.id);
  // 23:30 UTC on the 7th is 00:30 on the 8th in Warsaw: inside.
  t.setNow("2026-12-07T23:30:00.000Z");
  const inside = store.createTask({ title: "Just inside", projectId });
  store.completeTask(inside.id);
  // 22:30 UTC on the 7th is 23:30 on the 7th in Warsaw: outside.
  t.setNow("2026-12-07T22:30:00.000Z");
  const outside = store.createTask({ title: "Just outside", projectId });
  store.completeTask(outside.id);
  t.setNow("2026-12-14T09:00:00.000Z");
  store.createTask({ title: "Next week", projectId, dueDate: "2026-12-21" });
}

describe("closed tasks and window edges", () => {
  it("status_update: cancelled never listed, done only as done, completions by Warsaw day, due window today + 6", () => {
    const { alpha } = seed();
    seedClosed(alpha.id);
    const { snap } = prompt("status_update", { project: "Alpha" });
    expect(snap.doneLast7Days).toEqual([
      expect.objectContaining({ title: "Done early", completed: "2026-12-14" }),
      expect.objectContaining({ title: "Kickoff", completed: "2026-12-12" }),
      expect.objectContaining({
        title: "Just inside",
        completed: "2026-12-08",
      }),
    ]);
    expect(titles(snap.overdue)).toEqual(["Old thing", "Get assets"]);
    expect(titles(snap.dueNext7Days)).toEqual([
      "Write spec",
      "Fix login",
      "Ship",
      "Deploy",
    ]);
    const text = JSON.stringify(snap);
    expect(text).not.toContain("Cancelled");
    expect(text).not.toContain("Just outside");
    expect(text).not.toContain("Next week");
  });

  it("plan_my_week: closed tasks are in no list", () => {
    const { alpha } = seed();
    seedClosed(alpha.id);
    const { snap } = prompt("plan_my_week");
    const text = JSON.stringify(snap);
    for (const title of [
      "Cancelled",
      "Done early",
      "Just inside",
      "Just outside",
      "Kickoff",
    ]) {
      expect(text).not.toContain(title);
    }
    expect(titles(snap.overdue)).toEqual(["Old thing", "Get assets"]);
    expect(titles(snap.days[2].tasks)).toEqual(["Fix login"]);
  });
});

describe("status_update", () => {
  it("snapshots one project: stages, done this week, due next, blocked, waiting", () => {
    const { alpha, asked, deploy } = seed();
    const { text, snap } = prompt("status_update", { project: "alpha" });
    expect(text).toContain('status update for my project "Alpha"');
    expect(text).toContain("Slack");
    expect(text).toContain(`create_task in project id ${alpha.id}`);
    expect(snap.project).toMatchObject({
      id: alpha.id,
      name: "Alpha",
      status: "active",
      currentStage: { name: "Build", end: "2026-12-16" },
      stages: [
        expect.objectContaining({ name: "Build", end: "2026-12-16" }),
        expect.objectContaining({ name: "Release" }),
      ],
    });
    expect(snap.doneLast7Days).toEqual([
      expect.objectContaining({ title: "Kickoff", completed: "2026-12-12" }),
    ]);
    expect(titles(snap.overdue)).toEqual(["Old thing", "Get assets"]);
    expect(titles(snap.dueNext7Days)).toEqual([
      "Write spec",
      "Fix login",
      "Ship",
      "Deploy",
    ]);
    expect(snap.blocked).toEqual([
      expect.objectContaining({ id: deploy.id, blocked: true }),
    ]);
    expect(snap.waiting).toEqual([
      expect.objectContaining({ id: asked.id, waitingDays: 4 }),
    ]);
    // Other projects stay out.
    expect(JSON.stringify(snap)).not.toContain("Random idea");
  });

  it("takes the id, refuses an unknown project with the known ones, and stays read only when writes are off", () => {
    const { alpha } = seed();
    expect(
      prompt("status_update", { project: alpha.id }).snap.project.name,
    ).toBe("Alpha");
    expect(() => prompt("status_update", { project: "Omega" })).toThrow(
      PromptArgumentError,
    );
    expect(() => prompt("status_update", { project: "Omega" })).toThrow(
      /No project matches "Omega".*"Alpha"/,
    );
    const { text } = prompt("status_update", { project: "Alpha" }, false);
    expect(text).not.toContain("create_task");
    expect(text).toContain("changes are turned off");
  });

  it("completes the project argument from live project names", () => {
    seed();
    const complete = (value: string) =>
      completePromptArgument("status_update", "project", value, ctx());
    expect(complete("")).toEqual(["Alpha", "Beta launch"]);
    expect(complete("be")).toEqual(["Beta launch"]);
    expect(complete("LAUNCH")).toEqual(["Beta launch"]);
    expect(complete("gam")).toEqual([]);
    expect(completePromptArgument("plan_my_week", "start", "", ctx())).toEqual(
      [],
    );
  });
});

describe("triage_inbox", () => {
  it("lists the Inbox's open tasks with notes and every live project with stage ids", () => {
    const { alpha, build } = seed();
    const { text, snap } = prompt("triage_inbox");
    expect(text).toContain("move_task");
    expect(snap.inbox).toEqual([
      expect.objectContaining({
        title: "Random idea",
        notes: "Maybe for #alpha-beta-test",
        due: "2026-12-15",
      }),
    ]);
    expect(snap.inbox[0]).not.toHaveProperty("project");
    expect(snap.projects.map((p: { name: string }) => p.name)).toEqual([
      "Alpha",
      "Beta launch",
    ]);
    expect(snap.projects[0]).toMatchObject({
      id: alpha.id,
      currentStage: "Build",
      stages: [
        { id: build.id, name: "Build", end: "2026-12-16" },
        expect.objectContaining({ name: "Release" }),
      ],
    });
    expect(snap.projects[1].status).toBe("paused");
    expect(prompt("triage_inbox", {}, false).text).not.toContain("move_task");
  });
});

describe("daily_brief", () => {
  it("has overdue, today, waiting due for a nudge with its draft, and Jira done", () => {
    const { asked, fix } = seed();
    const { text, snap } = prompt("daily_brief");
    expect(text).toContain("Today is 2026-12-14 (Mon)");
    // Get assets is due for a nudge: listed there, not again as overdue.
    expect(titles(snap.overdue)).toEqual(["Old thing"]);
    expect(titles(snap.dueToday)).toEqual(["Write spec"]);
    expect(snap.nudge).toEqual([
      expect.objectContaining({
        id: asked.id,
        waitingOn: "@maya",
        waitingDays: 4,
        draft: "Hi Maya, any news on the assets?",
        // Two working days from today (the due date has passed).
        nextFollowUp: "2026-12-16",
      }),
    ]);
    expect(snap.jiraDone).toEqual([
      expect.objectContaining({ id: fix.id, title: "Fix login" }),
    ]);
    expect(text).toContain("dismiss_jira_done");
    expect(prompt("daily_brief", {}, false).text).not.toContain("add_comment");
  });

  it("works on an empty database", () => {
    const { snap } = prompt("daily_brief");
    expect(snap).toEqual({
      today: "2026-12-14",
      todayWeekday: "Mon",
      overdue: [],
      dueToday: [],
      nudge: [],
      jiraDone: [],
    });
  });
});

describe("stars, health and the trash in snapshots", () => {
  it("lists starred tasks first and leaves trashed ones out", () => {
    const { alpha, fix } = seed();
    const star = store.createTask({
      title: "Starred late",
      projectId: alpha.id,
      dueDate: "2026-12-14",
      dueTime: "18:00",
      starred: true,
    });
    store.deleteTask(fix.id);
    const day = prompt("daily_brief").snap;
    expect(titles(day.dueToday)).toEqual(["Starred late", "Write spec"]);
    expect(day.dueToday[0]).toMatchObject({ id: star.id, starred: true });
    expect(day.jiraDone).toEqual([]);
    const week = prompt("plan_my_week").snap;
    expect(titles(week.days[0].tasks)).toEqual(["Starred late", "Write spec"]);
    expect(JSON.stringify(week)).not.toContain("Fix login");
    const status = prompt("status_update", { project: "alpha" }).snap;
    expect(JSON.stringify(status)).not.toContain("Fix login");
  });

  it("status_update carries the project's health and its stages' readiness", () => {
    seed();
    const { text, snap } = prompt("status_update", { project: "alpha" });
    expect(text).toContain("health");
    // Old thing and Get assets are overdue: at risk.
    expect(snap.project.health).toMatchObject({ level: "At risk" });
    expect(snap.project.stages[0]).toMatchObject({
      name: "Build",
      readiness: { done: 0, open: 2, percent: 0 },
    });
  });
});

describe("Someday in snapshots", () => {
  it("leaves parked tasks out of what is due, planned or triaged", () => {
    const { alpha } = seed();
    store.createTask({
      title: "Parked late",
      projectId: alpha.id,
      dueDate: "2026-12-01",
      someday: true,
    });
    store.createTask({ title: "Parked idea", someday: true });
    const day = JSON.stringify(prompt("daily_brief").snap);
    const week = JSON.stringify(prompt("plan_my_week").snap);
    const status = JSON.stringify(
      prompt("status_update", { project: "alpha" }).snap,
    );
    const inbox = JSON.stringify(prompt("triage_inbox").snap);
    for (const snap of [day, week, status]) {
      expect(snap).not.toContain("Parked late");
    }
    expect(inbox).not.toContain("Parked idea");
    expect(inbox).toContain("Random idea");
  });
});
