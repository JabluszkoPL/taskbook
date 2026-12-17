import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgendaView,
  QuickAddResponse,
  TaskView,
} from "@taskbook/contracts";
import type { Notification, Settings } from "@taskbook/core";
import { startHost, type RunningHost } from "./host";
import type { Notifier } from "./notifier";

let dir: string;
let host: RunningHost | null = null;
// Monday 2027-01-04 (the first Monday of January), 07:00 in Warsaw.
let clock = new Date("2027-01-04T06:00:00.000Z");
let opened: string[] = [];
let got: Notification[] = [];

/** Records what fires and clicks each one, like a user would. */
const clicker: Notifier = {
  notify(n, actions) {
    got.push(n);
    actions.open();
  },
};

async function start(): Promise<RunningHost> {
  host = await startHost({
    dataDir: dir,
    port: 0,
    tickMs: false,
    snapshots: false,
    version: "9.9.9",
    now: () => clock,
    notifier: clicker,
    onOpenView: (path) => opened.push(path),
    log: () => {},
  });
  return host;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-host-someday-"));
  clock = new Date("2027-01-04T06:00:00.000Z");
  opened = [];
  got = [];
});

afterEach(async () => {
  await host?.close();
  host = null;
  rmSync(dir, { recursive: true, force: true });
});

async function api<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const res = await fetch(host!.url + path, {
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

describe("someday over REST", () => {
  it("parks, lists, schedules and parses quick add", async () => {
    await start();
    const task = (
      await api<TaskView>("POST", "/api/tasks", { title: "Learn the piano" })
    ).data;
    const parked = await api<TaskView>("PATCH", `/api/tasks/${task.id}`, {
      someday: true,
    });
    expect(parked.data.someday).toBe(true);
    expect(
      (await api<TaskView[]>("GET", "/api/tasks?someday=true")).data.map(
        (t) => t.id,
      ),
    ).toEqual([task.id]);
    expect(
      (await api<TaskView[]>("GET", "/api/tasks?someday=false")).data,
    ).toEqual([]);
    expect((await api<AgendaView>("GET", "/api/agenda")).data.dueToday).toEqual(
      [],
    );

    const bulk = await api("POST", "/api/tasks/bulk", {
      ids: [task.id],
      action: "schedule",
      dueDate: "2027-01-05",
    });
    expect(bulk.status).toBe(200);
    expect(
      (await api<TaskView[]>("GET", "/api/tasks?someday=true")).data,
    ).toEqual([]);

    const quick = await api<QuickAddResponse>("POST", "/api/tasks/quick-add", {
      line: "Visit Lisbon kiedyś",
    });
    expect(quick.data.task).toMatchObject({
      title: "Visit Lisbon",
      someday: true,
    });
    expect(quick.data.parsed.someday).toBe(true);
  });

  it("refuses a someday that is not a boolean", async () => {
    await start();
    const res = await api<{ error: string }>("POST", "/api/tasks", {
      title: "x",
      someday: "yes",
    });
    expect(res.status).toBe(400);
  });
});

describe("someday: notifications", () => {
  it("parked tasks never notify and are not in the digest", async () => {
    await start();
    host!.store.createTask({ title: "Parked", someday: true });
    host!.store.createTask({
      title: "Parked late",
      dueDate: "2026-12-20",
      someday: true,
    });
    host!.store.updateSettings({ notifications: { somedayReview: false } });
    clock = new Date("2027-01-04T08:05:00.000Z"); // 09:05
    expect(await host!.scheduler.tick()).toEqual([]);
  });

  it("sends the monthly review on the first Monday, once, and opens Someday", async () => {
    await start();
    host!.store.createTask({ title: "Parked", someday: true });
    host!.store.createTask({ title: "Parked too", someday: true });
    host!.store.createTask({
      title: "Parked and done",
      someday: true,
      status: "done",
    });
    clock = new Date("2027-01-04T08:05:00.000Z"); // 09:05
    const fired = await host!.scheduler.tick();
    expect(fired.map((n) => [n.kind, n.taskId, n.title])).toEqual([
      ["someday_review", null, "2 tasks in Someday - worth a look?"],
    ]);
    expect(opened).toEqual(["/someday"]);

    // Once a month, even when the digest time moves later.
    host!.store.updateSettings({ notifications: { digestTime: "10:00" } });
    clock = new Date("2027-01-04T09:05:00.000Z");
    expect(await host!.scheduler.tick()).toEqual([]);
    await host!.close();
    await start();
    expect(await host!.scheduler.tick()).toEqual([]);
    expect(got).toHaveLength(1);
  });

  it("skips other Mondays, an empty Someday, and when turned off", async () => {
    await start();
    // First Monday, nothing parked.
    clock = new Date("2027-01-04T08:05:00.000Z");
    expect(await host!.scheduler.tick()).toEqual([]);
    host!.store.createTask({ title: "Parked", someday: true });
    // The second Monday.
    clock = new Date("2027-01-11T08:05:00.000Z");
    expect(await host!.scheduler.tick()).toEqual([]);
    // The first Monday of February, turned off.
    const s = await api<Settings>("PATCH", "/api/settings", {
      notifications: { somedayReview: false },
    });
    expect(s.data.notifications.somedayReview).toBe(false);
    clock = new Date("2027-02-01T08:05:00.000Z");
    expect(await host!.scheduler.tick()).toEqual([]);
    // Back on, the first Monday of March.
    host!.store.updateSettings({ notifications: { somedayReview: true } });
    clock = new Date("2027-03-01T08:05:00.000Z");
    expect((await host!.scheduler.tick()).map((n) => n.kind)).toEqual([
      "someday_review",
    ]);
  });
});
