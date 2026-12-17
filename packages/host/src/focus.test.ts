import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FocusState, TaskView } from "@taskbook/contracts";
import type { Notification } from "@taskbook/core";
import { startHost, type HostOptions, type RunningHost } from "./host";

let dir: string;
let host: RunningHost;
let clock: Date;
const T0 = Date.parse("2026-12-14T09:00:00.000Z");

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
  dir = mkdtempSync(join(tmpdir(), "taskbook-focus-"));
  clock = new Date(T0);
});

afterEach(async () => {
  await host?.close();
  rmSync(dir, { recursive: true, force: true });
});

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

const later = (minutes: number) => {
  clock = new Date(T0 + minutes * 60_000);
};

async function newTask(title: string): Promise<string> {
  // Only focus notifications here: no digest for the task due today.
  await api("PATCH", "/api/settings", { notifications: { digest: false } });
  return (await api<TaskView>("POST", "/api/tasks", { title })).data.id;
}

describe("focus REST", () => {
  it("starts, pauses, resumes, extends and stops", async () => {
    await start();
    const id = await newTask("Write the spec");
    expect((await api<FocusState>("GET", "/api/focus")).data).toEqual({
      active: null,
      finished: null,
      at: clock.toISOString(),
    });

    const started = await api<FocusState>("POST", "/api/focus", {
      taskId: id,
      minutes: 50,
    });
    expect(started.status).toBe(200);
    expect(started.data.active).toMatchObject({
      taskId: id,
      title: "Write the spec",
      plannedMinutes: 50,
      running: true,
    });

    later(10);
    const paused = await api<FocusState>("POST", "/api/focus/pause");
    expect(paused.data.active).toMatchObject({
      running: false,
      remainingSeconds: 2400,
    });
    expect(
      (await api<FocusState>("POST", "/api/focus/resume")).data.active?.running,
    ).toBe(true);
    expect(
      (await api<FocusState>("POST", "/api/focus/extend", { minutes: 10 })).data
        .active?.plannedMinutes,
    ).toBe(60);

    later(30);
    const stopped = await api<FocusState>("POST", "/api/focus/stop");
    expect(stopped.data.active).toBeNull();
    const detail = await api<{ focusedSeconds: number }>(
      "GET",
      `/api/tasks/${id}`,
    );
    expect(detail.data.focusedSeconds).toBe(1800);
  });

  it("explains a refused start", async () => {
    await start();
    const bad = await api<{ error: { message: string } }>(
      "POST",
      "/api/focus",
      { taskId: await newTask("A"), minutes: 0 },
    );
    expect(bad.status).toBe(400);
    expect(bad.data.error.message).toMatch(/minutes/);
    expect((await api("POST", "/api/focus", { taskId: "nope" })).status).toBe(
      404,
    );
    expect((await api("POST", "/api/focus/pause")).status).toBe(400);
  });
});

describe("focus end", () => {
  function recorder() {
    const got: Notification[] = [];
    const opened: string[] = [];
    return {
      got,
      opened,
      notifier: {
        notify: (n: Notification, actions: { open(): void }) => {
          got.push(n);
          actions.open();
        },
      },
    };
  }

  it("stays quiet with Focus done off in Settings, but still ends and asks", async () => {
    const r = recorder();
    await start({ notifier: r.notifier });
    const id = await newTask("Write the spec");
    await api("PATCH", "/api/settings", { notifications: { focusEnd: false } });
    await api("POST", "/api/focus", { taskId: id });
    later(25.5);
    expect(await host.scheduler.tick()).toEqual([]);
    const state = (await api<FocusState>("GET", "/api/focus")).data;
    expect(state).toMatchObject({ active: null, finished: { taskId: id } });
  });

  it("notifies once when the time is up, and the click opens the task", async () => {
    const r = recorder();
    await start({
      notifier: r.notifier,
      onOpenTask: (id) => r.opened.push(id),
    });
    const id = await newTask("Write the spec");
    await api("POST", "/api/focus", { taskId: id });
    later(20);
    expect(await host.scheduler.tick()).toEqual([]);
    later(25.5);
    const fired = await host.scheduler.tick();
    expect(fired.map((n) => [n.kind, n.taskId, n.title, n.body])).toEqual([
      ["focus_end", id, "Focus done: Write the spec", "25 min focused"],
    ]);
    expect(r.opened).toEqual([id]);
    expect(await host.scheduler.tick()).toEqual([]);
    const state = (await api<FocusState>("GET", "/api/focus")).data;
    expect(state).toMatchObject({ active: null, finished: { taskId: id } });
    await api("POST", "/api/focus/dismiss");
    expect((await api<FocusState>("GET", "/api/focus")).data.finished).toBe(
      null,
    );
  });

  it("a session that ran out while the app was closed ends quietly", async () => {
    await start();
    await api("POST", "/api/focus", { taskId: await newTask("A") });
    await host.close();
    later(120);
    const r = recorder();
    await start({ notifier: r.notifier });
    expect(await host.scheduler.tick()).toEqual([]);
    expect(r.got).toEqual([]);
    expect((await api<FocusState>("GET", "/api/focus")).data).toMatchObject({
      active: null,
      finished: null,
    });
  });

  it("a Mac that slept with the app running still notifies when it wakes", async () => {
    const r = recorder();
    await start({ notifier: r.notifier });
    const id = await newTask("Long one");
    await api("POST", "/api/focus", { taskId: id });
    later(180);
    const fired = await host.scheduler.tick();
    expect(fired.map((n) => [n.kind, n.fireAt])).toEqual([
      ["focus_end", new Date(T0 + 25 * 60_000).toISOString()],
    ]);
    expect(
      (await api<FocusState>("GET", "/api/focus")).data.finished?.taskId,
    ).toBe(id);
  });

  it("ends on the second, without waiting for a tick", async () => {
    // A clock that moves with real time, shifted by `offset`.
    let offset = 0;
    const r = recorder();
    await start({
      notifier: r.notifier,
      now: () => new Date(Date.now() + offset),
      tickMs: 3_600_000,
    });
    const id = await newTask("Quick one");
    await api("POST", "/api/focus", { taskId: id, minutes: 1 });
    // Jump to 0.2 s before the end, and let the host see it (pause, resume).
    offset += 59_800;
    await api("POST", "/api/focus/pause");
    await api("POST", "/api/focus/resume");
    const deadline = Date.now() + 3000;
    while (!r.got.length && Date.now() < deadline)
      await new Promise((done) => setTimeout(done, 25));
    expect(r.got.map((n) => n.kind)).toEqual(["focus_end"]);
  });
});
