import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ApplyChecklistResponse,
  TaskDetail,
  TaskView,
} from "@taskbook/contracts";
import type { Checklist } from "@taskbook/core";
import { startHost, type RunningHost } from "./host";

let dir: string;
let host: RunningHost;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-host-checklists-"));
  // Monday 2026-12-14, 10:00 in Warsaw.
  const clock = new Date("2026-12-14T09:00:00.000Z");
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

describe("checklists over REST", () => {
  it("lists the example, creates, edits, applies, saves and deletes", async () => {
    const list = await api<Checklist[]>("GET", "/api/checklists");
    expect(list.data.map((c) => c.name)).toEqual(["Release checklist"]);

    const made = await api<Checklist>("POST", "/api/checklists", {
      name: "Review",
      items: [{ title: "Read" }],
    });
    expect(made.status).toBe(201);
    const patched = await api<Checklist>(
      "PATCH",
      `/api/checklists/${made.data.id}`,
      { items: [{ title: "Read" }, { title: "Run" }] },
    );
    expect(patched.data.items).toHaveLength(2);
    expect(
      (await api<Checklist>("GET", `/api/checklists/${made.data.id}`)).data
        .items,
    ).toEqual([{ title: "Read" }, { title: "Run" }]);

    const task = (await api<TaskView>("POST", "/api/tasks", { title: "PR 12" }))
      .data;
    await api("POST", "/api/tasks", { title: "read", parentId: task.id });
    const applied = await api<ApplyChecklistResponse>(
      "POST",
      `/api/checklists/${made.data.id}/apply`,
      { taskId: task.id },
    );
    expect(applied.status).toBe(201);
    expect(applied.data.skipped).toEqual(["Read"]);
    const detail = await api<TaskDetail>("GET", `/api/tasks/${task.id}`);
    expect(detail.data.subtasks.map((s) => s.title)).toEqual(["read", "Run"]);

    const saved = await api<Checklist>(
      "POST",
      `/api/tasks/${task.id}/save-as-checklist`,
      { name: "From PR" },
    );
    expect(saved.status).toBe(201);
    expect(saved.data.items.map((i) => i.title)).toEqual(["read", "Run"]);

    expect(
      (await api("DELETE", `/api/checklists/${made.data.id}`)).status,
    ).toBe(204);
    expect((await api("GET", `/api/checklists/${made.data.id}`)).status).toBe(
      404,
    );
  });

  it("answers 400 for a bad body", async () => {
    const res = await api<{ error: { message: string } }>(
      "POST",
      "/api/checklists",
      { name: "x", items: [{ title: "" }] },
    );
    expect(res.status).toBe(400);
    expect(res.data.error.message).toMatch(/needs a title/);
    const [c] = (await api<Checklist[]>("GET", "/api/checklists")).data;
    expect(
      (await api("POST", `/api/checklists/${c.id}/apply`, {})).status,
    ).toBe(400);
  });
});
