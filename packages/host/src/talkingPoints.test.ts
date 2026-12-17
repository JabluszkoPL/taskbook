import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  PersonView,
  TalkingPointList,
  TaskView,
} from "@taskbook/contracts";
import type { Person, TalkingPoint } from "@taskbook/core";
import { startHost, type RunningHost } from "./host";

let dir: string;
let host: RunningHost;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-host-points-"));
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

describe("1:1 talking points over REST", () => {
  it("adds, lists, checks off, reorders and deletes", async () => {
    const jess = (await api<Person>("POST", "/api/people", { name: "Jess" }))
      .data;
    const task = (
      await api<TaskView>("POST", "/api/tasks", { title: "Budget" })
    ).data;
    const base = `/api/people/${jess.id}/talking-points`;

    const a = await api<TalkingPoint>("POST", base, { text: "Holidays" });
    expect(a.status).toBe(201);
    const b = await api<TalkingPoint>("POST", base, { taskId: task.id });
    expect(b.data.text).toBe("Budget");
    const dup = await api("POST", base, { taskId: task.id });
    expect(dup.status).toBe(409);
    expect((await api("POST", base, { text: "" })).status).toBe(400);

    const people = await api<PersonView[]>("GET", "/api/people");
    expect(people.data[0].openPointCount).toBe(2);

    const reordered = await api<TalkingPointList>("POST", `${base}/reorder`, {
      ids: [b.data.id, a.data.id],
    });
    expect(reordered.data.open.map((p) => p.text)).toEqual([
      "Budget",
      "Holidays",
    ]);
    expect(reordered.data.open[0].task?.title).toBe("Budget");

    const checked = await api<TalkingPoint>(
      "PATCH",
      `/api/talking-points/${a.data.id}`,
      { done: true },
    );
    expect(checked.data.done).toBe(true);
    const list = await api<TalkingPointList>("GET", base);
    expect(list.data.open.map((p) => p.text)).toEqual(["Budget"]);
    expect(list.data.discussed.map((p) => p.text)).toEqual(["Holidays"]);
    const all = await api<TalkingPointList>("GET", `${base}?discussed=all`);
    expect(all.data.discussed).toHaveLength(1);

    expect(
      (await api("DELETE", `/api/talking-points/${b.data.id}`)).status,
    ).toBe(204);
    expect((await api("GET", "/api/people/nobody/talking-points")).status).toBe(
      404,
    );
  });
});
