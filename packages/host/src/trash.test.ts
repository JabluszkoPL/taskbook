import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  BulkResponse,
  EmptyTrashResponse,
  TaskView,
  TrashList,
} from "@taskbook/contracts";
import { startHost, type RunningHost } from "./host";

let dir: string;
let host: RunningHost | null;
let clock: Date;

async function start(): Promise<RunningHost> {
  host = await startHost({
    dataDir: dir,
    port: 0,
    tickMs: false,
    snapshots: false,
    version: "9.9.9",
    now: () => clock,
    log: () => {},
  });
  return host;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-host-trash-"));
  // Monday 2026-12-14, 10:00 in Warsaw.
  clock = new Date("2026-12-14T09:00:00.000Z");
  await start();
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

const add = async (title: string, extra = {}) =>
  (await api<TaskView>("POST", "/api/tasks", { title, ...extra })).data.id;

describe("trash over REST", () => {
  it("deletes to the trash, lists, restores and deletes forever", async () => {
    const a = await add("a");
    await add("a1", { parentId: a });
    const b = await add("b");
    expect((await api("DELETE", `/api/tasks/${a}`)).status).toBe(204);
    expect(
      (
        await api<BulkResponse>("POST", "/api/tasks/bulk", {
          ids: [b],
          action: "delete",
        })
      ).data.ids,
    ).toEqual([b]);
    expect((await api<TaskView[]>("GET", "/api/tasks")).data).toEqual([]);

    const trash = (await api<TrashList>("GET", "/api/trash")).data;
    expect(trash.retentionDays).toBe(30);
    expect(
      trash.items.map((i) => [i.task.title, i.subtaskCount, i.daysLeft]),
    ).toEqual([
      ["a", 1, 30],
      ["b", 0, 30],
    ]);

    const restored = await api<TaskView>("POST", `/api/trash/${a}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.data).toMatchObject({ id: a, subtaskCount: 1 });
    expect((await api("POST", `/api/trash/${a}/restore`)).status).toBe(400);
    expect((await api("POST", "/api/trash/nope/restore")).status).toBe(404);

    expect((await api("DELETE", `/api/trash/${a}`)).status).toBe(400);
    const gone = await api<EmptyTrashResponse>("DELETE", `/api/trash/${b}`);
    expect(gone).toEqual({ status: 200, data: { deleted: 1 } });

    await api("DELETE", `/api/tasks/${a}`);
    expect(
      (await api<EmptyTrashResponse>("DELETE", "/api/trash")).data,
    ).toEqual({ deleted: 2 });
    expect((await api<TrashList>("GET", "/api/trash")).data.items).toEqual([]);
  });

  it("goes on with the tick when the purge fails", async () => {
    const purge = vi.spyOn(host!.store, "purgeTrash").mockImplementation(() => {
      throw new Error("disk full");
    });
    const catchUp = vi.spyOn(host!.store, "catchUpRecurring");
    await host!.scheduler.tick();
    expect(purge).toHaveBeenCalled();
    expect(catchUp).toHaveBeenCalled();
  });

  it("purges what has been in the trash for 30 days, at start and every tick", async () => {
    const old = await add("old");
    await api("DELETE", `/api/tasks/${old}`);
    clock = new Date("2026-12-20T09:00:00.000Z");
    const newer = await add("newer");
    await api("DELETE", `/api/tasks/${newer}`);

    // A restart 31 days on: the old one goes.
    await host!.close();
    clock = new Date("2027-01-14T09:00:00.000Z");
    await start();
    const titles = async () =>
      (await api<TrashList>("GET", "/api/trash")).data.items.map(
        (i) => i.task.title,
      );
    expect(await titles()).toEqual(["newer"]);

    // A scheduler tick takes the newer one once its 30 days are up.
    clock = new Date("2027-01-20T09:00:00.000Z");
    await host!.scheduler.tick();
    expect(await titles()).toEqual([]);
  });
});
