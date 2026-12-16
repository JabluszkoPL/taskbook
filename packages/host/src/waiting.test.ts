import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PersonDetail, TaskView } from "@taskbook/contracts";
import type { Person } from "@taskbook/core";
import { startHost, type RunningHost } from "./host";

let dir: string;
let host: RunningHost;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-host-waiting-"));
  // Thursday 2026-12-17, 10:00 in Warsaw.
  const clock = new Date("2026-12-17T09:00:00.000Z");
  host = await startHost({
    dataDir: dir,
    port: 0,
    tickMs: false,
    snapshots: false,
    version: "9.9.9",
    now: () => clock,
    log: () => {},
  });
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

describe("waiting on over REST", () => {
  it("sets the person, filters by them, shows them on the person and nudges", async () => {
    const maya = (await api<Person>("POST", "/api/people", { name: "Maya" }))
      .data;
    const task = (
      await api<TaskView>("POST", "/api/tasks", {
        title: "Get the build",
        dueDate: "2026-12-16",
      })
    ).data;
    const patched = await api<TaskView>("PATCH", `/api/tasks/${task.id}`, {
      waitingOn: maya.id,
    });
    expect(patched.data).toMatchObject({
      status: "waiting",
      waitingOn: maya.id,
      waitingSince: "2026-12-17T09:00:00.000Z",
      personIds: [maya.id],
    });

    const list = await api<TaskView[]>(
      "GET",
      `/api/tasks?waitingOn=${maya.id}`,
    );
    expect(list.data.map((t) => t.id)).toEqual([task.id]);
    const person = await api<PersonDetail>("GET", `/api/people/${maya.id}`);
    expect(person.data.waitingOn.map((t) => t.id)).toEqual([task.id]);

    const nudged = await api<TaskView>("POST", `/api/tasks/${task.id}/nudge`);
    expect(nudged.status).toBe(200);
    expect(nudged.data).toMatchObject({
      dueDate: "2026-12-21",
      commentCount: 1,
    });

    const bad = await api("PATCH", `/api/tasks/${task.id}`, {
      waitingOn: "nobody",
    });
    expect(bad.status).toBe(404);
  });

  it("refuses to nudge a task that is not waiting", async () => {
    const task = (await api<TaskView>("POST", "/api/tasks", { title: "x" }))
      .data;
    const res = await api("POST", `/api/tasks/${task.id}/nudge`);
    expect(res.status).toBe(400);
  });
});
