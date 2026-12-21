import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Bootstrap,
  LiveEvent,
  ProjectView,
  SimilarTasksResponse,
  TaskDetail,
  TaskView,
  TimelineView,
} from "@taskbook/contracts";
import type { Notification, Stage } from "@taskbook/core";
import { WRITES_OFF_MESSAGE } from "@taskbook/mcp";
import { SCHEMA_VERSION } from "@taskbook/store";
import { startHost, type HostOptions, type RunningHost } from "./host";
import type { Notifier } from "./notifier";

let dir: string;
let host: RunningHost;
let clock: Date;

async function start(extra: Partial<HostOptions> = {}): Promise<RunningHost> {
  host = await startHost({
    dataDir: dir,
    port: 0,
    tickMs: false,
    snapshots: false,
    version: "9.9.9",
    now: () => clock,
    log: () => {},
    ...extra,
  });
  return host;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-host-"));
  // Monday 2026-12-14, 10:00 in Warsaw.
  clock = new Date("2026-12-14T09:00:00.000Z");
});

afterEach(async () => {
  await host?.close();
  rmSync(dir, { recursive: true, force: true });
});

/** fetch against the host, JSON in and out. */
async function api<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const res = await fetch(host.url + path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    data: (text ? JSON.parse(text) : undefined) as T,
  };
}

/** A raw request with any headers (fetch won't let us set Host). */
function raw(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
): Promise<{ status: number; text: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: host.port, method, path, headers },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, text, headers: res.headers }),
        );
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function mcp(
  body: unknown,
  token = host.mcpToken(),
  headers: Record<string, string> = {},
) {
  const res = await raw(
    "POST",
    "/mcp",
    {
      host: `127.0.0.1:${host.port}`,
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...headers,
    },
    JSON.stringify(body),
  );
  return { status: res.status, json: res.text ? JSON.parse(res.text) : null };
}

const call = (name: string, args: Record<string, unknown> = {}) =>
  mcp({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });

/** Collect SSE events from /api/events until `until` is satisfied. */
async function events(
  until: (seen: LiveEvent[]) => boolean,
  act: () => Promise<unknown>,
): Promise<LiveEvent[]> {
  const controller = new AbortController();
  const res = await fetch(`${host.url}/api/events`, {
    signal: controller.signal,
  });
  expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const seen: LiveEvent[] = [];
  let buffer = "";
  let acted = false;
  const deadline = Date.now() + 3000;
  try {
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let i: number;
      while ((i = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        const data = frame.split("\n").find((l) => l.startsWith("data: "));
        if (data) seen.push(JSON.parse(data.slice(6)));
      }
      if (!acted && seen.some((e) => e.type === "hello")) {
        acted = true;
        await act();
      }
      if (acted && until(seen)) break;
    }
  } finally {
    controller.abort();
  }
  return seen;
}

describe("REST API", () => {
  it("answers health and bootstrap", async () => {
    await start();
    expect((await api("GET", "/api/health")).data).toEqual({
      ok: true,
      version: "9.9.9",
      schemaVersion: SCHEMA_VERSION,
    });
    const boot = (await api<Bootstrap>("GET", "/api/bootstrap")).data;
    expect(boot).toMatchObject({
      version: "9.9.9",
      today: "2026-12-14",
      doneToday: 0,
      unreadNotifications: 0,
    });
    expect(boot.projects.map((p) => p.name)).toEqual(["Inbox"]);
    expect(boot.templates.map((t) => t.name)).toEqual(["Feature release"]);
  });

  it("creates, reads, updates and deletes", async () => {
    await start();
    const project = await api<ProjectView>("POST", "/api/projects", {
      name: "Alpha",
      stages: ["Beta"],
    });
    expect(project.status).toBe(201);
    const task = await api<TaskView>("POST", "/api/tasks", {
      title: "Ship @jess",
      projectId: project.data.id,
      stageId: project.data.stages[0].id,
      dueDate: "2026-12-18",
    });
    expect(task.status).toBe(201);
    const patched = await api<TaskView>("PATCH", `/api/tasks/${task.data.id}`, {
      dueDate: "2026-12-19",
    });
    expect(patched.data.dueDate).toBe("2026-12-19");
    const postponed = await api<TaskView>(
      "POST",
      `/api/tasks/${task.data.id}/postpone`,
      { days: 1 },
    );
    expect(postponed.data.dueDate).toBe("2026-12-21");
    const detail = await api<TaskDetail>("GET", `/api/tasks/${task.data.id}`);
    expect(detail.data.history.map((h) => h.summary)).toContain(
      "Due date changed from 2026-12-18 to 2026-12-19",
    );
    expect(detail.data.people.map((p) => p.handle)).toEqual(["jess"]);
    const list = await api<TaskView[]>(
      "GET",
      `/api/tasks?project=${project.data.id}&stage=${project.data.stages[0].id}&dueAfter=2026-12-20`,
    );
    expect(list.data.map((t) => t.id)).toEqual([task.data.id]);
    expect(
      (await api("POST", `/api/tasks/${task.data.id}/complete`)).status,
    ).toBe(200);
    expect(
      (await api<TaskView[]>("GET", "/api/tasks?status=done")).data,
    ).toHaveLength(1);
    expect((await api("DELETE", `/api/tasks/${task.data.id}`)).status).toBe(
      204,
    );
    expect((await api("GET", `/api/tasks/${task.data.id}`)).status).toBe(404);
    const history = await api<{ events: { kind: string }[] }>(
      "GET",
      `/api/projects/${project.data.id}/history`,
    );
    expect(history.data.events[0].kind).toBe("task_trashed");
  });

  it("dates stages and serves the timeline", async () => {
    await start();
    const project = await api<ProjectView>("POST", "/api/projects", {
      name: "Alpha",
      stages: ["Pre", "Beta"],
    });
    const [pre, beta] = project.data.stages;
    const dated = await api<Stage>("PATCH", `/api/stages/${beta.id}`, {
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    expect(dated.data).toMatchObject({
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    const bad = await api("PATCH", `/api/stages/${beta.id}`, {
      endDate: "2026-11-30",
    });
    expect(bad.status).toBe(400);
    await api("POST", "/api/tasks", {
      title: "Kickoff",
      projectId: project.data.id,
      stageId: pre.id,
      dueDate: "2026-11-10",
    });
    const all = await api<TimelineView>("GET", "/api/timeline");
    expect(all.data.today).toBe("2026-12-14");
    expect(all.data.projects).toHaveLength(1);
    expect(all.data.projects[0]).toMatchObject({
      name: "Alpha",
      currentStageId: beta.id,
    });
    expect(all.data.projects[0].stages.map((s) => s.span)).toEqual([
      {
        start: "2026-11-10",
        end: "2026-11-10",
        startDerived: true,
        endDerived: true,
      },
      {
        start: "2026-12-01",
        end: "2026-12-31",
        startDerived: false,
        endDerived: false,
      },
    ]);
    const dec = await api<TimelineView>(
      "GET",
      "/api/timeline?from=2026-12-01&to=2026-12-31",
    );
    expect(dec.data.projects[0].stages.map((s) => s.name)).toEqual(["Beta"]);
    expect(
      (await api("GET", "/api/timeline?from=2026-12-31&to=2026-12-01")).status,
    ).toBe(400);
    expect((await api("GET", "/api/timeline?from=soon")).status).toBe(400);
  });

  it("counts the tasks the user (or MCP) finished today in bootstrap", async () => {
    await start();
    const doneToday = async () =>
      (await api<Bootstrap>("GET", "/api/bootstrap")).data.doneToday;
    const add = async (title: string) =>
      (await api<TaskView>("POST", "/api/tasks", { title })).data.id;
    const ids = [];
    for (const title of ["a", "b", "c", "d"]) ids.push(await add(title));
    expect(await doneToday()).toBe(0);

    expect((await api("POST", `/api/tasks/${ids[0]}/complete`)).status).toBe(
      200,
    );
    expect(await doneToday()).toBe(1);
    await api("PATCH", `/api/tasks/${ids[1]}`, { status: "done" });
    expect(await doneToday()).toBe(2);
    // The bulk includes one that is already done: it counts once.
    await api("POST", "/api/tasks/bulk", {
      ids: [ids[1], ids[2], ids[3]],
      action: "status",
      status: "done",
    });
    expect(await doneToday()).toBe(4);

    // It never goes down within the day.
    await api("POST", `/api/tasks/${ids[0]}/reopen`);
    expect((await api("DELETE", `/api/tasks/${ids[1]}`)).status).toBe(204);
    expect(await doneToday()).toBe(4);
    await api("POST", `/api/tasks/${ids[0]}/complete`);
    expect(await doneToday()).toBe(4);

    // An AI assistant's completion (MCP) counts like the user's.
    await add("for a model");
    const viaMcp = await call("complete_task", { task: "for a model" });
    expect(viaMcp.json.result.isError).toBeFalsy();
    expect(
      (await api<TaskView[]>("GET", "/api/tasks?status=done")).data,
    ).toHaveLength(4);
    expect(await doneToday()).toBe(5);

    // 23:00 UTC is midnight in Warsaw: a new day starts at zero.
    clock = new Date("2026-12-14T23:00:00.000Z");
    expect((await api<Bootstrap>("GET", "/api/bootstrap")).data).toMatchObject({
      today: "2026-12-15",
      doneToday: 0,
    });
  });

  it("quick-adds, comments, attaches, bulk-edits and searches", async () => {
    await start();
    const preview = await api<{ parsed: { title: string }; task?: unknown }>(
      "POST",
      "/api/tasks/quick-add",
      {
        line: "Call vendor tomorrow 15:00",
        dryRun: true,
      },
    );
    expect(preview.status).toBe(200);
    expect(preview.data.task).toBeUndefined();
    const res = await api<{ task: TaskView }>("POST", "/api/tasks/quick-add", {
      line: "Call vendor tomorrow 15:00",
    });
    expect(res.status).toBe(201);
    const id = res.data.task.id;
    expect(
      (
        await api("POST", `/api/tasks/${id}/comments`, {
          text: "left a message",
        })
      ).status,
    ).toBe(201);
    const att = await api<{ id: string; kind: string }>(
      "POST",
      `/api/tasks/${id}/attachments`,
      { text: "ABC-1" },
    );
    expect(att.data.kind).toBe("jira");
    const set = await api<{ status: string; statusUpdatedAt: string | null }>(
      "PATCH",
      `/api/attachments/${att.data.id}`,
      { status: " In  Progress " },
    );
    expect(set.status).toBe(200);
    expect(set.data.status).toBe("In Progress");
    expect(set.data.statusUpdatedAt).not.toBeNull();
    expect(
      (await api("PATCH", `/api/attachments/${att.data.id}`, {})).status,
    ).toBe(400);
    const cleared = await api<{ status: string }>(
      "PATCH",
      `/api/attachments/${att.data.id}`,
      { status: null },
    );
    expect(cleared.data.status).toBe("");
    expect(
      (await api("DELETE", `/api/attachments/${att.data.id}`)).status,
    ).toBe(204);
    const bulk = await api<{ ids: string[] }>("POST", "/api/tasks/bulk", {
      ids: [id],
      action: "status",
      status: "waiting",
    });
    expect(bulk.data.ids).toEqual([id]);
    const search = await api<{ tasks: TaskView[] }>(
      "GET",
      "/api/search?q=vendor",
    );
    expect(search.data.tasks.map((t) => t.status)).toEqual(["waiting"]);
    const agenda = await api<{ waiting: TaskView[] }>(
      "GET",
      "/api/agenda?days=3",
    );
    expect(agenda.data.waiting).toHaveLength(1);
  });

  it("quick-adds a pasted list in one request", async () => {
    await start();
    const project = await api<ProjectView>("POST", "/api/projects", {
      name: "Alpha",
    });
    const lines = [
      "- Call vendor tomorrow",
      "",
      "* [x] Pay rent",
      "Pack #alpha",
    ];
    const preview = await api<{
      items: { line: string; done: boolean }[];
      tasks?: unknown;
    }>("POST", "/api/tasks/quick-add/batch", { lines, dryRun: true });
    expect(preview.status).toBe(200);
    expect(preview.data.tasks).toBeUndefined();
    expect(preview.data.items.map((i) => [i.line, i.done])).toEqual([
      ["Call vendor tomorrow", false],
      ["Pay rent", true],
      ["Pack #alpha", false],
    ]);

    const res = await api<{ tasks: TaskView[] }>(
      "POST",
      "/api/tasks/quick-add/batch",
      { lines },
    );
    expect(res.status).toBe(201);
    expect(
      res.data.tasks.map((t) => [t.title, t.status, t.dueDate, t.projectId]),
    ).toEqual([
      ["Call vendor", "todo", "2026-12-15", expect.any(String)],
      ["Pay rent", "done", "2026-12-14", expect.any(String)],
      ["Pack", "todo", "2026-12-14", project.data.id],
    ]);

    const tooMany = await api<{ error: { message: string } }>(
      "POST",
      "/api/tasks/quick-add/batch",
      { lines: Array.from({ length: 101 }, (_, i) => `Task ${i}`) },
    );
    expect(tooMany.status).toBe(400);
    expect(tooMany.data.error.message).toMatch(/At most 100/);
    expect(
      (await api("POST", "/api/tasks/quick-add/batch", { lines: "x" })).status,
    ).toBe(400);
  });

  it("finds open tasks like the ones about to be added", async () => {
    await start();
    const project = await api<ProjectView>("POST", "/api/projects", {
      name: "Alpha",
    });
    const make = (body: object) =>
      api<TaskView>("POST", "/api/tasks", body).then((r) => r.data);
    const deck = await make({
      title: "Send the deck to @jess",
      projectId: project.data.id,
      dueDate: "2026-12-18",
    });
    const ticket = await make({
      title: "Look at the build",
      attachments: [{ text: "ABC-12" }],
    });
    const doc = await make({
      title: "Read spec",
      attachments: [{ text: "https://docs.example/spec/" }],
    });
    const done = await make({ title: "Pay rent", status: "done" });

    const res = await api<SimilarTasksResponse>("POST", "/api/tasks/similar", {
      items: [
        { title: "send deck to @ola" },
        { title: "Anything", links: ["ABC-12"] },
        { title: "Other", links: ["https://docs.example/spec"] },
        { title: "Pay rent" },
        { title: "SEND DECK to @Ola!" },
      ],
    });
    expect(res.status).toBe(200);
    expect(
      res.data.items.map((i) => i.similar.map((s) => [s.id, s.reason])),
    ).toEqual([
      [[deck.id, "title"]],
      [[ticket.id, "jira"]],
      [[doc.id, "link"]],
      [],
      [[deck.id, "title"]],
    ]);
    expect(res.data.items[0]!.similar[0]).toMatchObject({
      title: "Send the deck to @jess",
      projectId: project.data.id,
      dueDate: "2026-12-18",
      status: "todo",
    });
    expect(res.data.items.map((i) => i.sameAs)).toEqual([[], [], [], [], [0]]);
    expect(done.status).toBe("done");

    expect((await api("POST", "/api/tasks/similar", {})).status).toBe(400);
    expect(
      (
        await api("POST", "/api/tasks/similar", {
          items: [{ title: "x" }],
          limit: 11,
        })
      ).status,
    ).toBe(400);
  });

  it("maps errors to status codes with a message", async () => {
    await start();
    const bad = await api<{ error: { code: string; message: string } }>(
      "POST",
      "/api/tasks",
      { title: "" },
    );
    expect(bad).toEqual({
      status: 400,
      data: {
        error: { code: "bad_request", message: "A task needs a title." },
      },
    });
    expect((await api("GET", "/api/tasks/nope")).status).toBe(404);
    expect((await api("PUT", "/api/tasks")).status).toBe(405);
    expect((await api("GET", "/api/nope")).status).toBe(404);
    expect((await api("GET", "/api/tasks?status=open")).status).toBe(400);
    const conflict = await api("POST", "/api/people", {
      name: "Jess",
      handle: "jess",
    });
    expect(conflict.status).toBe(201);
    expect(
      (await api("POST", "/api/people", { name: "J2", handle: "jess" })).status,
    ).toBe(409);
    const notJson = await raw(
      "POST",
      "/api/tasks",
      { host: "localhost", "content-type": "application/json" },
      "{nope",
    );
    expect(notJson.status).toBe(400);
  });

  it("refuses foreign hosts and origins, allows loopback ones", async () => {
    await start();
    expect(
      (await raw("GET", "/api/health", { host: "evil.example" })).status,
    ).toBe(403);
    expect(
      (
        await raw("GET", "/api/health", {
          host: "localhost",
          origin: "https://evil.example",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await raw("GET", "/api/health", {
          host: "localhost",
          origin: "http://localhost:5290",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await raw("GET", "/api/health", {
          host: `127.0.0.1:${host.port}`,
          origin: `http://127.0.0.1:${host.port}`,
        })
      ).status,
    ).toBe(200);
  });

  it("updates settings and the MCP token, which never appears in a backup", async () => {
    await start();
    const s = await api<{ notifications: { digestTime: string } }>(
      "PATCH",
      "/api/settings",
      { notifications: { digestTime: "08:00" } },
    );
    expect(s.data.notifications.digestTime).toBe("08:00");
    expect((await api("PATCH", "/api/settings", { nope: true })).status).toBe(
      400,
    );
    const c = await api<{ celebrations: Record<string, unknown> }>(
      "PATCH",
      "/api/settings",
      { celebrations: { sound: true, volume: "low" } },
    );
    expect(c.status).toBe(200);
    expect(c.data.celebrations).toEqual({
      enabled: true,
      every: 3,
      sound: true,
      volume: "low",
    });
    const loud = await api<{ error: { code: string; message: string } }>(
      "PATCH",
      "/api/settings",
      { celebrations: { volume: "loud" } },
    );
    expect(loud.status).toBe(400);
    expect(loud.data.error).toEqual({
      code: "bad_request",
      message: "celebrations.volume must be low, medium or high.",
    });
    expect(
      (await api<Bootstrap>("GET", "/api/bootstrap")).data.settings.celebrations
        .volume,
    ).toBe("low");
    const info = (
      await api<{
        token: string;
        url: string;
        setup: { claudeCode: string; codex: string; json: string };
      }>("GET", "/api/mcp")
    ).data;
    expect(info.url).toBe(`http://127.0.0.1:${host.port}/mcp`);
    expect(info.setup.claudeCode).toBe(
      `claude mcp add --transport http --scope local taskbook ${info.url} --header "Authorization: Bearer ${info.token}"`,
    );
    expect(
      JSON.parse(info.setup.json).mcpServers.taskbook.headers.Authorization,
    ).toBe(`Bearer ${info.token}`);
    expect(readFileSync(join(dir, "mcp-token"), "utf8").trim()).toBe(
      info.token,
    );
    expect(statSync(join(dir, "mcp-token")).mode & 0o777).toBe(0o600);
    const fresh = (await api<{ token: string }>("POST", "/api/mcp/token")).data
      .token;
    expect(fresh).not.toBe(info.token);
    const backup = await fetch(`${host.url}/api/backup`);
    expect(backup.headers.get("content-disposition")).toMatch(
      /attachment; filename="taskbook-backup-2026-12-14.json"/,
    );
    const text = await backup.text();
    expect(text).not.toContain(fresh);
    expect(text).not.toContain(info.token);
  });

  it("imports markdown (dry run by default) and restores a backup", async () => {
    await start();
    const md = "# Alpha\n☐ one 📅 2026-12-15\n☑ two";
    const dry = await api<{ dryRun: boolean; created: { tasks: number } }>(
      "POST",
      "/api/import/markdown",
      { markdown: md },
    );
    expect(dry.data).toMatchObject({ dryRun: true, created: { tasks: 2 } });
    const real = await api<{ created: { tasks: number } }>(
      "POST",
      "/api/import/markdown",
      { markdown: md, dryRun: false },
    );
    expect(real.data.created.tasks).toBe(2);
    const backup = await (await fetch(`${host.url}/api/backup`)).json();
    await api("POST", "/api/tasks", { title: "after backup" });
    const restored = await api<{ counts: { tasks: number } }>(
      "POST",
      "/api/backup/restore",
      backup,
    );
    expect(restored.data.counts.tasks).toBe(2);
    expect(
      (await api<TaskView[]>("GET", "/api/tasks?includeDone=true")).data,
    ).toHaveLength(2);
    const snaps = await api<{ file: string }[]>("GET", "/api/backup/snapshots");
    expect(snaps.data.map((s) => s.file)).toEqual(["taskbook-2026-12-14.json"]);
    expect(
      (await api("POST", "/api/backup/restore", { format: "x" })).status,
    ).toBe(400);
  });
});

describe("live events (SSE)", () => {
  it("broadcasts REST and MCP changes, and open_task", async () => {
    await start();
    let taskId = "";
    const seen = await events(
      (s) => s.some((e) => e.type === "open_task"),
      async () => {
        taskId = (
          await api<TaskView>("POST", "/api/tasks", { title: "from the UI" })
        ).data.id;
        await call("update_task", { task: taskId, title: "from a model" });
        await api("POST", `/api/tasks/${taskId}/open`);
      },
    );
    const changes = seen.filter(
      (e): e is Extract<LiveEvent, { type: "change" }> => e.type === "change",
    );
    expect(seen[0]).toMatchObject({ type: "hello", version: "9.9.9" });
    expect(changes.map((c) => c.actor)).toEqual(["user", "mcp"]);
    expect(changes[0].entities).toEqual(
      expect.arrayContaining(["tasks", "history", "projects"]),
    );
    expect(changes[1].taskIds).toEqual([taskId]);
    expect(seen.at(-1)).toEqual({ type: "open_task", taskId });
  });

  it("names the tasks an MCP completion marked done", async () => {
    await start();
    const id = (await api<TaskView>("POST", "/api/tasks", { title: "Ship it" }))
      .data.id;
    const seen = await events(
      (s) => s.some((e) => e.type === "change" && e.actor === "mcp"),
      () => call("complete_task", { task: id }),
    );
    const change = seen.find(
      (e): e is Extract<LiveEvent, { type: "change" }> =>
        e.type === "change" && e.actor === "mcp",
    );
    expect(change?.completed).toEqual([
      expect.objectContaining({ id, title: "Ship it", status: "done" }),
    ]);
  });

  it("sends settings with a settings change", async () => {
    await start();
    const seen = await events(
      (s) => s.some((e) => e.type === "settings"),
      () => api("PATCH", "/api/settings", { appearance: "dark" }),
    );
    expect(seen.find((e) => e.type === "settings")).toMatchObject({
      settings: { appearance: "dark" },
    });
  });
});

describe("priority star", () => {
  it("stars over REST, filters, sorts and bulk-stars", async () => {
    await start();
    const a = (await api<TaskView>("POST", "/api/tasks", { title: "A" })).data;
    const b = (
      await api<TaskView>("POST", "/api/tasks", { title: "B", starred: true })
    ).data;
    expect(b.starred).toBe(true);
    const starred = await api<TaskView[]>("GET", "/api/tasks?starred=true");
    expect(starred.data.map((t) => t.id)).toEqual([b.id]);
    const first = await api<TaskView[]>("GET", "/api/tasks?sort=starred");
    expect(first.data.map((t) => t.id)).toEqual([b.id, a.id]);
    const patched = await api<TaskView>("PATCH", `/api/tasks/${a.id}`, {
      starred: true,
    });
    expect(patched.data.starred).toBe(true);
    const bulk = await api<{ ids: string[] }>("POST", "/api/tasks/bulk", {
      ids: [a.id, b.id],
      action: "star",
      starred: false,
    });
    expect(bulk.data.ids).toEqual([a.id, b.id]);
    const none = await api<TaskView[]>("GET", "/api/tasks?starred=true");
    expect(none.data).toEqual([]);
  });
});

describe("blocked-by links", () => {
  it("adds, lists, filters and removes blockers over REST", async () => {
    await start();
    const a = (await api<TaskView>("POST", "/api/tasks", { title: "A" })).data;
    const b = (await api<TaskView>("POST", "/api/tasks", { title: "B" })).data;
    const added = await api<TaskView>("POST", `/api/tasks/${a.id}/blockers`, {
      blockedById: b.id,
    });
    expect(added.status).toBe(200);
    expect(added.data.openBlockers).toEqual([
      { id: b.id, title: "B", status: "todo" },
    ]);
    const detail = await api<TaskDetail>("GET", `/api/tasks/${b.id}`);
    expect(detail.data.blocking.map((r) => r.id)).toEqual([a.id]);
    const blocked = await api<TaskView[]>("GET", "/api/tasks?blocked=true");
    expect(blocked.data.map((t) => t.id)).toEqual([a.id]);
    const loop = await api<{ error: { message: string } }>(
      "POST",
      `/api/tasks/${b.id}/blockers`,
      { blockedById: a.id },
    );
    expect(loop.status).toBe(400);
    expect(loop.data.error.message).toMatch(/loop/);
    const removed = await api<TaskView>(
      "DELETE",
      `/api/tasks/${a.id}/blockers/${b.id}`,
    );
    expect(removed.data.openBlockers).toEqual([]);
    expect(
      (await api("DELETE", `/api/tasks/${a.id}/blockers/${b.id}`)).status,
    ).toBe(404);
  });

  it("names the tasks a completion unblocked in its change event", async () => {
    await start();
    const a = (await api<TaskView>("POST", "/api/tasks", { title: "A" })).data;
    const b = (await api<TaskView>("POST", "/api/tasks", { title: "B" })).data;
    await api("POST", `/api/tasks/${a.id}/blockers`, { blockedById: b.id });
    const seen = await events(
      (s) => s.some((e) => e.type === "change" && e.actor === "mcp"),
      () => call("complete_task", { task: b.id }),
    );
    const change = seen.find(
      (e): e is Extract<LiveEvent, { type: "change" }> =>
        e.type === "change" && e.actor === "mcp",
    );
    expect(change?.unblocked).toEqual([{ id: a.id, title: "A", by: b.id }]);
  });
});

describe("MCP endpoint", () => {
  it("speaks the protocol with a valid token", async () => {
    await start();
    const init = await mcp({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    expect(init.json.result).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "taskbook", version: "9.9.9" },
    });
    expect(
      (await mcp({ jsonrpc: "2.0", method: "notifications/initialized" }))
        .status,
    ).toBe(202);
    const created = await call("create_task", {
      line: "Write brief @maya tomorrow",
    });
    const result = JSON.parse(created.json.result.content[0].text);
    expect(result.created).toMatchObject({
      title: "Write brief @maya",
      due: "2026-12-15",
      people: ["@maya"],
    });
    const detail = (
      await api<TaskDetail>("GET", `/api/tasks/${result.created.id}`)
    ).data;
    expect(detail.history[0].actor).toBe("mcp");
  });

  it("refuses missing or wrong tokens, browsers, other methods and foreign hosts", async () => {
    await start();
    expect(
      (await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, "wrong")).status,
    ).toBe(401);
    const noAuth = await raw("POST", "/mcp", { host: "127.0.0.1" }, "{}");
    expect(noAuth.status).toBe(401);
    expect(
      (
        await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, host.mcpToken(), {
          origin: `http://127.0.0.1:${host.port}`,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await raw("GET", "/mcp", {
          host: "127.0.0.1",
          authorization: `Bearer ${host.mcpToken()}`,
        })
      ).status,
    ).toBe(405);
    expect(
      (
        await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, host.mcpToken(), {
          host: "evil.example",
        })
      ).status,
    ).toBe(403);
    const notJson = await raw(
      "POST",
      "/mcp",
      { host: "127.0.0.1", authorization: `Bearer ${host.mcpToken()}` },
      "{",
    );
    expect(notJson.status).toBe(400);
  });

  it("hides and refuses writes when writes are off, and everything when off", async () => {
    await start();
    await api("PATCH", "/api/settings", { mcp: { allowWrites: false } });
    const list = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = list.json.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("get_agenda");
    expect(names).not.toContain("create_task");
    const refused = await call("create_task", { title: "x" });
    expect(refused.json.result).toEqual({
      content: [{ type: "text", text: WRITES_OFF_MESSAGE }],
      isError: true,
    });
    expect((await api<TaskView[]>("GET", "/api/tasks")).data).toEqual([]);
    const read = await call("list_projects");
    expect(read.json.result.isError).toBeUndefined();

    await api("PATCH", "/api/settings", { mcp: { enabled: false } });
    const off = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(off.status).toBe(403);
    expect(off.json.error.message).toMatch(/turned off/);
  });

  it("offers the prompts, built from the store, and says so in /api/mcp", async () => {
    await start();
    const init = await mcp({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    expect(init.json.result.capabilities).toMatchObject({
      prompts: {},
      completions: {},
    });
    const list = await mcp({ jsonrpc: "2.0", id: 2, method: "prompts/list" });
    expect(
      list.json.result.prompts.map((p: { name: string }) => p.name),
    ).toEqual(["plan_my_week", "status_update", "triage_inbox", "daily_brief"]);

    await api("POST", "/api/projects", { name: "Alpha" });
    await api("PATCH", "/api/settings", { mcp: { allowWrites: false } });
    const got = await mcp({
      jsonrpc: "2.0",
      id: 3,
      method: "prompts/get",
      params: { name: "status_update", arguments: { project: "alpha" } },
    });
    const text: string = got.json.result.messages[0].content.text;
    expect(text).toContain('"Alpha"');
    expect(text).toContain("Today is 2026-12-14 (Mon)");
    expect(text).toContain("changes are turned off");
    const bad = await mcp({
      jsonrpc: "2.0",
      id: 4,
      method: "prompts/get",
      params: { name: "status_update", arguments: { project: "Omega" } },
    });
    expect(bad.json.error).toMatchObject({
      code: -32602,
      message: expect.stringContaining('No project matches "Omega"'),
    });
    const done = await mcp({
      jsonrpc: "2.0",
      id: 5,
      method: "completion/complete",
      params: {
        ref: { type: "ref/prompt", name: "status_update" },
        argument: { name: "project", value: "al" },
      },
    });
    expect(done.json.result.completion.values).toEqual(["Alpha"]);

    const info = (
      await api<{ prompts: { name: string; arguments: unknown[] }[] }>(
        "GET",
        "/api/mcp",
      )
    ).data;
    expect(info.prompts.find((p) => p.name === "status_update")).toEqual({
      name: "status_update",
      title: "Status update",
      description: expect.any(String),
      arguments: [{ name: "project", required: true }],
    });
  });

  it("keeps working after the token is replaced, with the new token only", async () => {
    await start();
    const old = host.mcpToken();
    await api("POST", "/api/mcp/token");
    expect(
      (await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, old)).status,
    ).toBe(401);
    expect((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(
      200,
    );
  });
});

describe("notification scheduler", () => {
  function recorder(): Notifier & { got: Notification[] } {
    const got: Notification[] = [];
    return { got, notify: (n) => void got.push(n) };
  }

  it("fires due, reminder and digest once, and never again after a restart", async () => {
    const notifier = recorder();
    // 07:00 in Warsaw: create the tasks before they are due.
    clock = new Date("2026-12-14T06:00:00.000Z");
    await start({ notifier });
    const { store } = host;
    const due = store.createTask({
      title: "Due at nine",
      dueDate: "2026-12-14",
    });
    store.createTask({
      title: "Due at three",
      dueDate: "2026-12-14",
      dueTime: "15:00",
    });
    store.createTask({ title: "Late", dueDate: "2026-12-10" });
    const rem = store.createTask({
      title: "Remind me",
      dueDate: "2026-12-15",
      reminderAt: "2026-12-14T09:30",
    });

    expect(await host.scheduler.tick()).toEqual([]);

    clock = new Date("2026-12-14T08:45:00.000Z"); // 09:45 Warsaw
    const fired = await host.scheduler.tick();
    expect(fired.map((n) => [n.kind, n.taskId]).sort()).toEqual(
      [
        ["due", due.id],
        ["overdue_digest", null],
        ["reminder", rem.id],
      ].sort(),
    );
    expect(fired.find((n) => n.kind === "overdue_digest")?.title).toBe(
      "1 overdue, 2 due today",
    );
    expect(await host.scheduler.tick()).toEqual([]);
    expect(
      (await api<{ unread: number }>("GET", "/api/notifications")).data.unread,
    ).toBe(3);
    await host.close();

    // Restart on the same data, a minute later.
    clock = new Date("2026-12-14T08:46:00.000Z");
    await start({ notifier });
    expect(await host.scheduler.tick()).toEqual([]);
    expect(notifier.got).toHaveLength(3);

    // 15:00 comes.
    clock = new Date("2026-12-14T14:00:30.000Z");
    expect((await host.scheduler.tick()).map((n) => n.title)).toEqual([
      "Due at three",
    ]);
    expect(notifier.got).toHaveLength(4);

    const list = await api<{ notifications: Notification[]; unread: number }>(
      "GET",
      "/api/notifications?unread=true",
    );
    expect(list.data.unread).toBe(4);
    expect(
      (
        await api(
          "POST",
          `/api/notifications/${list.data.notifications[0].id}/read`,
        )
      ).status,
    ).toBe(204);
    expect(
      (await api<{ marked: number }>("POST", "/api/notifications/read-all"))
        .data.marked,
    ).toBe(3);
    expect((await api("POST", "/api/notifications/nope/read")).status).toBe(
      404,
    );
  });

  it("respects settings, quiet weekends and edits after the due time", async () => {
    const notifier = recorder();
    clock = new Date("2026-12-18T06:00:00.000Z"); // Friday 07:00
    await start({ notifier });
    const { store } = host;
    store.updateSettings({ notifications: { reminder: false, digest: false } });
    store.createTask({ title: "Saturday", dueDate: "2026-12-19" });
    store.createTask({
      title: "Reminder off",
      dueDate: "2026-12-21",
      reminderAt: "2026-12-18T08:00",
    });
    clock = new Date("2026-12-18T09:00:00.000Z"); // Friday 10:00
    // Re-dated to today after 09:00 had passed: no ping for 09:00.
    store.createTask({ title: "Rescheduled late", dueDate: "2026-12-18" });
    expect(await host.scheduler.tick()).toEqual([]);
    clock = new Date("2026-12-19T09:00:00.000Z"); // Saturday 10:00
    expect(await host.scheduler.tick()).toEqual([]);
    store.updateSettings({ notifications: { quietWeekends: false } });
    expect((await host.scheduler.tick()).map((n) => n.title)).toEqual([
      "Saturday",
    ]);
  });

  it("passes an open action that shows the task", async () => {
    const opened: string[] = [];
    const notifier: Notifier = { notify: (_n, actions) => actions.open() };
    clock = new Date("2026-12-14T06:00:00.000Z");
    await start({ notifier, onOpenTask: (id) => opened.push(id) });
    const t = host.store.createTask({ title: "x", dueDate: "2026-12-14" });
    clock = new Date("2026-12-14T08:01:00.000Z");
    await host.scheduler.tick();
    expect(opened).toEqual([t.id]);
  });
});

describe("repeating tasks", () => {
  it("catches up missed occurrences on a tick and notifies only the latest", async () => {
    const got: Notification[] = [];
    clock = new Date("2026-11-20T09:00:00.000Z");
    await start({ notifier: { notify: (n) => void got.push(n) } });
    const { store } = host;
    const task = store.createTask({
      title: "Wiki update",
      dueDate: "2026-11-23",
      recurrence: { kind: "weekly", weekdays: [1] },
    });
    // Back on Monday 14 Dec at 11:00 Warsaw, after three missed Mondays.
    clock = new Date("2026-12-14T10:00:00.000Z");
    const fired = await host.scheduler.tick();
    expect(store.getTask(task.id).task.dueDate).toBe("2026-12-14");
    expect(fired.filter((n) => n.kind === "due").map((n) => n.taskId)).toEqual([
      task.id,
    ]);
    expect(store.listTasks({ parentId: null })).toHaveLength(1);
  });
});

describe("startup", () => {
  it("fails cleanly when the port is taken", async () => {
    await start();
    await expect(
      startHost({
        dataDir: join(dir, "other"),
        port: host.port,
        tickMs: false,
        snapshots: false,
        log: () => {},
      }),
    ).rejects.toThrow(/EADDRINUSE/);
  });
});

describe("static files and snapshots", () => {
  it("serves the web build with an SPA fallback", async () => {
    const web = join(dir, "web");
    mkdirSync(join(web, "assets"), { recursive: true });
    writeFileSync(
      join(web, "index.html"),
      "<!doctype html><title>Taskbook</title>",
    );
    writeFileSync(join(web, "assets", "app.js"), "console.log(1)");
    await start({ staticDir: web });
    const index = await fetch(`${host.url}/project/abc`);
    expect(await index.text()).toContain("<title>Taskbook</title>");
    const js = await fetch(`${host.url}/assets/app.js`);
    expect(js.headers.get("content-type")).toMatch(/javascript/);
    expect(js.headers.get("cache-control")).toMatch(/immutable/);
    expect((await fetch(`${host.url}/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${host.url}/..%2f..%2fetc/passwd`)).status).toBe(400);
  });

  it("says how to get the web app when there is no build", async () => {
    await start({ staticDir: join(dir, "nope") });
    expect(await (await fetch(host.url)).text()).toMatch(/not built/);
  });

  it("takes one snapshot a day and keeps 14", async () => {
    await start({ snapshots: true });
    expect(host.snapshots.list().map((s) => s.date)).toEqual(["2026-12-14"]);
    expect(host.snapshots.take()).toBeNull();
    for (let d = 1; d <= 20; d++) {
      clock = new Date(Date.UTC(2027, 0, d, 12));
      host.snapshots.take();
    }
    const list = host.snapshots.list();
    expect(list).toHaveLength(14);
    expect(list[0].date).toBe("2027-01-20");
    const parsed = JSON.parse(
      readFileSync(join(dir, "backups", list[0].file), "utf8"),
    );
    expect(parsed.format).toBe("taskbook-backup");
  });
});

describe("review fixes", () => {
  it("allows only the app's own origin and the dev server's", async () => {
    await start();
    const get = (headers: Record<string, string>) =>
      raw("GET", "/api/health", { host: `127.0.0.1:${host.port}`, ...headers });
    expect((await get({ origin: "http://localhost:3000" })).status).toBe(403);
    expect((await get({ origin: "http://127.0.0.1" })).status).toBe(403);
    expect((await get({ origin: "http://127.0.0.1:5290" })).status).toBe(200);
    expect(
      (await get({ origin: `http://localhost:${host.port}` })).status,
    ).toBe(200);
  });

  it("refuses cross-site requests on the API, live events included", async () => {
    await start();
    const h = {
      host: `127.0.0.1:${host.port}`,
      "sec-fetch-site": "cross-site",
    };
    expect((await raw("GET", "/api/health", h)).status).toBe(403);
    expect((await raw("GET", "/api/events", h)).status).toBe(403);
    expect(
      (
        await raw("GET", "/api/health", {
          ...h,
          "sec-fetch-site": "same-origin",
        })
      ).status,
    ).toBe(200);
    expect(
      (await raw("GET", "/api/health", { ...h, "sec-fetch-site": "same-site" }))
        .status,
    ).toBe(200);
  });

  it("keeps at most 16 live streams, closing the oldest", async () => {
    await start();
    const closed: number[] = [];
    const reqs = Array.from(
      { length: 17 },
      (_, i) =>
        new Promise<void>((ready) => {
          const req = request(
            {
              host: "127.0.0.1",
              port: host.port,
              path: "/api/events",
              headers: { host: "127.0.0.1" },
            },
            (res) => {
              res.once("data", () => ready());
              res.on("close", () => closed.push(i));
              res.on("error", () => {});
            },
          );
          req.on("error", () => {});
          req.end();
        }),
    );
    for (const r of reqs.slice(0, 16)) await r;
    expect(closed).toEqual([]);
    await reqs[16];
    await new Promise((r) => setTimeout(r, 50));
    expect(closed).toEqual([0]);
  });

  it("answers 400 to bad URL encoding and a real 413 to an oversized body", async () => {
    await start();
    expect(
      (await raw("GET", "/api/tasks/%E0%A4%A", { host: "localhost" })).status,
    ).toBe(400);
    const big = await raw(
      "POST",
      "/api/tasks",
      {
        host: "localhost",
        "content-type": "application/json",
        "content-length": String(30 * 1024 * 1024),
      },
      "{}",
    ).catch((err: Error) => ({
      status: -1,
      text: err.message,
      headers: {} as Record<string, unknown>,
    }));
    expect(big.status).toBe(413);
    expect(big.headers.connection).toBe("close");
    expect(JSON.parse(big.text).error.message).toMatch(/too large/);
    // Without a length header, counted as it arrives (the MCP limit is 8 MB).
    const res = await new Promise<number>((resolve) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: host.port,
          method: "POST",
          path: "/mcp",
          headers: {
            host: "127.0.0.1",
            authorization: `Bearer ${host.mcpToken()}`,
          },
        },
        (r) => {
          r.resume();
          resolve(r.statusCode ?? 0);
          req.destroy();
        },
      );
      // A reset can drop the answer: fail with -1 rather than hang.
      req.on("error", () => resolve(-1));
      // Just over the limit, and the request is never ended: the host has
      // read every byte by the time it answers and closes, so the close is
      // clean. Unread data at that point (9 MB written at once, or the end
      // of the chunked body) turns the close into a reset, which can lose
      // the 413 before it is read on a busy machine.
      const chunks = [
        ...Array.from({ length: 8 }, () => "x".repeat(1024 * 1024)),
        "x".repeat(1024),
      ];
      const pump = () => {
        while (chunks.length) {
          if (!req.write(chunks.shift()!)) {
            req.once("drain", pump);
            return;
          }
        }
      };
      pump();
    });
    expect(res).toBe(413);
  }, 20_000);

  it("an unrelated edit after the due time does not cancel the notification", async () => {
    const got: Notification[] = [];
    clock = new Date("2026-12-14T06:00:00.000Z"); // 07:00 Warsaw
    await start({ notifier: { notify: (n) => void got.push(n) } });
    const t = host.store.createTask({
      title: "Due at nine",
      dueDate: "2026-12-14",
    });
    clock = new Date("2026-12-14T08:30:00.000Z"); // 09:30, before the first tick
    host.store.updateTask(t.id, { notes: "added a note" });
    await host.scheduler.tick();
    expect(got.filter((n) => n.kind === "due").map((n) => n.title)).toEqual([
      "Due at nine",
    ]);
  });

  it("sends one digest a day even when its time moves later", async () => {
    const got: Notification[] = [];
    clock = new Date("2026-12-14T06:00:00.000Z");
    await start({ notifier: { notify: (n) => void got.push(n) } });
    host.store.createTask({
      title: "Today",
      dueDate: "2026-12-14",
      dueTime: "18:00",
    });
    clock = new Date("2026-12-14T08:05:00.000Z"); // 09:05: digest
    await host.scheduler.tick();
    host.store.updateSettings({ notifications: { digestTime: "10:00" } });
    clock = new Date("2026-12-14T09:05:00.000Z"); // 10:05
    await host.scheduler.tick();
    expect(got.filter((n) => n.kind.endsWith("_digest"))).toHaveLength(1);
  });
});
