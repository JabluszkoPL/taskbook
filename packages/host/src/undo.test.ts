import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UNDO_HEADER, type TaskView } from "@taskbook/contracts";
import { startHost, type RunningHost } from "./host";

let dir: string;
let host: RunningHost | null;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-host-undo-"));
  host = await startHost({
    dataDir: dir,
    port: 0,
    tickMs: false,
    snapshots: false,
    version: "9.9.9",
    now: () => new Date("2026-12-14T09:00:00.000Z"),
    log: () => {},
  });
});

afterEach(async () => {
  await host?.close();
  host = null;
  rmSync(dir, { recursive: true, force: true });
});

async function api<T = unknown>(method: string, path: string, body?: unknown) {
  const res = await fetch(host!.url + path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    token: res.headers.get(UNDO_HEADER),
    data: (text ? JSON.parse(text) : undefined) as T,
  };
}

describe("undo over REST", () => {
  it("hands out a token for each undoable write and takes it back", async () => {
    const task = (await api<TaskView>("POST", "/api/tasks", { title: "a" }))
      .data;
    const done = await api<TaskView>("POST", `/api/tasks/${task.id}/complete`);
    expect(done.token).toMatch(/^\d+\.\d+\./);
    const moved = await api("DELETE", `/api/tasks/${task.id}`);
    expect(moved.status).toBe(204);
    expect(moved.token).toBeTruthy();

    const undo = await api("POST", "/api/undo", {
      tokens: [done.token, moved.token],
    });
    expect(undo.status).toBe(204);
    const back = await api<TaskView>("GET", `/api/tasks/${task.id}`);
    expect(back.status).toBe(200);
    expect((back.data as unknown as { task: TaskView }).task.status).toBe(
      "todo",
    );
  });

  it("gives no token for a write with nothing to undo, and 409 when it changed since", async () => {
    const task = (
      await api<TaskView>("POST", "/api/tasks", {
        title: "a",
        dueDate: "2026-12-14",
      })
    ).data;
    const same = await api("POST", `/api/tasks/${task.id}/postpone`, {
      to: "2026-12-14",
    });
    expect(same.token).toBeNull();
    const later = await api("POST", `/api/tasks/${task.id}/postpone`, {
      days: 1,
    });
    await api("PATCH", `/api/tasks/${task.id}`, { dueDate: "2026-12-20" });
    const undo = await api<{ error: { code: string } }>("POST", "/api/undo", {
      tokens: [later.token],
    });
    expect(undo.status).toBe(409);
    expect(undo.data.error.code).toBe("conflict");
  });
});
