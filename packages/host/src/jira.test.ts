import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JiraInfo, TaskView } from "@taskbook/contracts";
import type { Notification } from "@taskbook/core";
import type { Store } from "@taskbook/store";
import { makeTestStore, TEST_NOW } from "@taskbook/store/testing";
import { startHost, type RunningHost } from "./host";
import {
  JIRA_TOKEN_FILE,
  JiraSync,
  JiraTokenFile,
  failureReason,
  fetchJiraStatuses,
  testJiraConnection,
  type FetchLike,
} from "./jira";
import { NotificationScheduler } from "./scheduler";

const SITE = "https://acme.atlassian.net";

interface Call {
  url: string;
  headers: Record<string, string>;
  body: { issueIdsOrKeys: string[]; fields: string[] };
}

/** A fake Jira: knows `statuses`, answers `status` (200 by default). */
function fakeJira(
  statuses: Record<string, string>,
  status = 200,
): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body ?? "{}") as Call["body"];
    calls.push({ url, headers: init.headers, body });
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({
        issues: body.issueIdsOrKeys
          .filter((k) => statuses[k])
          .map((key) => ({ key, fields: { status: { name: statuses[key] } } })),
        issueErrors: [],
      }),
    };
  };
  return { fetch, calls };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "taskbook-jira-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("fetchJiraStatuses", () => {
  it("asks in batches of 100 with basic auth, status field only", async () => {
    const keys = Array.from({ length: 150 }, (_, i) => `HC-${i + 1}`);
    const jira = fakeJira(Object.fromEntries(keys.map((k) => [k, "Done"])));
    const out = await fetchJiraStatuses({
      site: SITE,
      email: "me@example.com",
      token: "tok",
      keys,
      fetch: jira.fetch,
    });
    expect(Object.keys(out)).toHaveLength(150);
    expect(jira.calls.map((c) => c.body.issueIdsOrKeys.length)).toEqual([
      100, 50,
    ]);
    expect(jira.calls[0].url).toBe(`${SITE}/rest/api/3/issue/bulkfetch`);
    expect(jira.calls[0].body.fields).toEqual(["status"]);
    expect(jira.calls[0].headers).toEqual({
      authorization: `Basic ${Buffer.from("me@example.com:tok").toString("base64")}`,
      accept: "application/json",
      "content-type": "application/json",
      // Through Chromium, Jira refuses a POST without these ("XSRF check
      // failed").
      "user-agent": "Taskbook",
      "x-atlassian-token": "no-check",
    });
  });

  it("trims a pasted token and email", async () => {
    const jira = fakeJira({ "QA-1": "Done" });
    await fetchJiraStatuses({
      site: SITE,
      email: " me@example.com ",
      token: "tok\n",
      keys: ["QA-1"],
      fetch: jira.fetch,
    });
    expect(jira.calls[0].headers.authorization).toBe(
      `Basic ${Buffer.from("me@example.com:tok").toString("base64")}`,
    );
  });

  it("explains a refused token and an unreachable site", async () => {
    const args = { site: SITE, email: "e@x.io", token: "t", keys: ["QA-1"] };
    await expect(
      fetchJiraStatuses({ ...args, fetch: fakeJira({}, 401).fetch }),
    ).rejects.toThrow(/refused the email and API token/);
    await expect(
      fetchJiraStatuses({
        ...args,
        fetch: async () => {
          throw new TypeError("fetch failed", {
            cause: Object.assign(new Error("self-signed certificate"), {
              code: "SELF_SIGNED_CERT_IN_CHAIN",
            }),
          });
        },
      }),
    ).rejects.toThrow(
      "Could not reach https://acme.atlassian.net (SELF_SIGNED_CERT_IN_CHAIN self-signed certificate). Are you online?",
    );
  });
});

describe("failureReason", () => {
  it("names the cause Node hides, or Chromium's own error", () => {
    expect(
      failureReason(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("getaddrinfo ENOTFOUND acme"), {
            code: "ENOTFOUND",
          }),
        }),
      ),
    ).toBe("getaddrinfo ENOTFOUND acme");
    expect(failureReason(new Error("net::ERR_PROXY_CONNECTION_FAILED"))).toBe(
      "net::ERR_PROXY_CONNECTION_FAILED",
    );
    expect(failureReason(new DOMException("timed out", "TimeoutError"))).toBe(
      "no answer in 20 s",
    );
    expect(failureReason("nope")).toBe("unknown error");
  });
});

/** A fake `GET /myself`: answers `status` with `me`, and records the call. */
function fakeMyself(
  status: number,
  me: unknown = { displayName: "Ada Lovelace", emailAddress: "me@example.com" },
) {
  const calls: {
    url: string;
    method: string;
    headers: Record<string, string>;
  }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers });
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => me,
    };
  };
  return { fetch, calls };
}

describe("testJiraConnection", () => {
  const args = { site: SITE, email: "me@example.com", token: "tok" };

  it("signs in once with basic auth and says as whom", async () => {
    const jira = fakeMyself(200);
    const r = await testJiraConnection({ ...args, fetch: jira.fetch });
    expect(r).toEqual({
      ok: true,
      message: "Connected as Ada Lovelace (me@example.com).",
      displayName: "Ada Lovelace",
      emailAddress: "me@example.com",
    });
    expect(jira.calls).toEqual([
      {
        url: `${SITE}/rest/api/3/myself`,
        method: "GET",
        headers: {
          authorization: `Basic ${Buffer.from("me@example.com:tok").toString("base64")}`,
          accept: "application/json",
          "user-agent": "Taskbook",
          "x-atlassian-token": "no-check",
        },
      },
    ]);
  });

  it("says what to fix instead of throwing", async () => {
    const run = (fetch: FetchLike, over: Partial<typeof args> = {}) =>
      testJiraConnection({ ...args, ...over, fetch });
    expect((await run(fakeMyself(401).fetch)).message).toMatch(
      /refused the email and API token \(401\)/,
    );
    expect((await run(fakeMyself(404).fetch)).message).toMatch(
      /Is the site right\?/,
    );
    expect((await run(fakeMyself(200, {}).fetch)).ok).toBe(false);
    expect(
      (
        await run(async () => {
          throw new TypeError("fetch failed");
        })
      ).message,
    ).toMatch(/Could not reach https:\/\/acme/);
    const never = fakeMyself(200);
    expect(await run(never.fetch, { token: "" })).toMatchObject({
      ok: false,
      message: "Paste an API token first.",
    });
    expect((await run(never.fetch, { email: "" })).message).toBe(
      "Add your Atlassian email first.",
    );
    expect(never.calls).toHaveLength(0);
  });
});

describe("JiraSync", () => {
  let store: Store;
  let setNow: (iso: string) => void;
  let token: JiraTokenFile;

  beforeEach(() => {
    const t = makeTestStore();
    store = t.store;
    setNow = t.setNow;
    token = new JiraTokenFile(dir);
  });

  const sync = (fetch: FetchLike) =>
    new JiraSync({ store, token, fetch, now: () => store.now() });
  const setUp = () => {
    store.updateSettings({ jira: { site: SITE, email: "me@example.com" } });
    token.set("secret-token");
  };

  it("does nothing until enabled with a site, an email and a token", async () => {
    const jira = fakeJira({});
    const s = sync(jira.fetch);
    expect(s.active()).toBe(false);
    expect(await s.tick()).toBeNull();
    store.updateSettings({ jira: { email: "me@example.com" } });
    expect(s.active()).toBe(false);
    token.set("secret-token");
    expect(s.active()).toBe(false);
    store.updateSettings({ jira: { site: SITE } });
    expect(s.active()).toBe(true);
    store.updateSettings({ jira: { enabled: false } });
    expect(await s.tick()).toBeNull();
    expect(jira.calls).toHaveLength(0);
  });

  it("refreshes the open links and reports tickets Jira did not return", async () => {
    setUp();
    const a = store.createTask({
      title: "A",
      attachments: [{ text: "QA-1" }, { text: "QA-2" }],
    });
    store.createTask({ title: "B", attachments: [{ text: "QA-1" }] });
    const done = store.createTask({
      title: "Done",
      attachments: [{ text: "QA-3" }],
    });
    store.completeTask(done.id);
    const jira = fakeJira({ "QA-1": "In Progress", "QA-3": "Done" });
    const r = await sync(jira.fetch).refresh();
    expect(jira.calls[0].body.issueIdsOrKeys).toEqual(["QA-1", "QA-2"]);
    expect(r).toMatchObject({
      ok: true,
      at: TEST_NOW,
      checked: 2,
      changed: 2,
      missing: ["QA-2"],
      message:
        "Checked 1 ticket, 2 statuses changed. Not found or not visible: QA-2.",
    });
    expect(store.taskView(a.id).attachments.map((x) => x.status)).toEqual([
      "In Progress",
      "",
    ]);
    expect(store.history({ limit: 1 }).events[0].actor).toBe("system");
  });

  it("waits the chosen interval between automatic refreshes", async () => {
    setUp();
    store.createTask({ title: "A", attachments: [{ text: "QA-1" }] });
    const jira = fakeJira({ "QA-1": "Done" });
    const s = sync(jira.fetch);
    expect(await s.tick()).not.toBeNull();
    expect(s.info().nextSyncAt).toBe("2026-12-14T09:30:00.000Z");
    setNow("2026-12-14T09:29:00.000Z");
    expect(await s.tick()).toBeNull();
    setNow("2026-12-14T09:30:00.000Z");
    expect(await s.tick()).not.toBeNull();
    store.updateSettings({ jira: { refreshMinutes: 60 } });
    setNow("2026-12-14T10:15:00.000Z");
    expect(await s.tick()).toBeNull();
    setNow("2026-12-14T10:30:00.000Z");
    expect(await s.tick()).not.toBeNull();
    expect(jira.calls).toHaveLength(3);
  });

  it("keeps statuses when Jira fails, and says why", async () => {
    setUp();
    const t = store.createTask({ title: "A", attachments: [{ text: "QA-1" }] });
    store.setAttachmentStatus(t.attachments[0].id, "Done");
    const r = await sync(fakeJira({}, 500).fetch).refresh();
    expect(r).toMatchObject({ ok: false, changed: 0 });
    expect(r.message).toMatch(/answered 500/);
    expect(store.taskView(t.id).attachments[0].status).toBe("Done");
  });

  it("tells onSettled after every refresh, once it is no longer syncing", async () => {
    setUp();
    const seen: { ok: boolean; syncing: boolean }[] = [];
    const s: JiraSync = new JiraSync({
      store,
      token,
      fetch: fakeJira({}, 401).fetch,
      now: () => store.now(),
      onSettled: (r) => seen.push({ ok: r.ok, syncing: s.info().syncing }),
    });
    store.createTask({ title: "A", attachments: [{ text: "QA-1" }] });
    await s.refresh();
    await Promise.resolve();
    expect(seen).toEqual([{ ok: false, syncing: false }]);
    // Nothing linked: no call to Jira, still settled.
    const t = new JiraSync({
      store: makeTestStore().store,
      token,
      fetch: fakeJira({}).fetch,
      onSettled: (r) => seen.push({ ok: r.ok, syncing: false }),
    });
    await t.refresh();
    await Promise.resolve();
    expect(seen).toHaveLength(2);
  });

  it("tests a typed token before the saved one, storing neither", async () => {
    setUp();
    const jira = fakeMyself(200);
    const s = sync(jira.fetch);
    expect((await s.test("typed-token")).ok).toBe(true);
    expect((await s.test()).ok).toBe(true);
    expect(jira.calls.map((c) => c.headers.authorization)).toEqual([
      `Basic ${Buffer.from("me@example.com:typed-token").toString("base64")}`,
      `Basic ${Buffer.from("me@example.com:secret-token").toString("base64")}`,
    ]);
    expect(token.get()).toBe("secret-token");
  });

  it("keeps the token in an owner-only file, never in info or a backup", () => {
    setUp();
    expect(statSync(join(dir, JIRA_TOKEN_FILE)).mode & 0o777).toBe(0o600);
    const info = sync(fakeJira({}).fetch).info();
    expect(info).toMatchObject({ hasToken: true, active: true });
    expect(JSON.stringify(info)).not.toContain("secret-token");
    expect(JSON.stringify(store.exportBackup("1"))).not.toContain(
      "secret-token",
    );
    token.clear();
    expect(token.get()).toBe("");
  });
});

describe("REST", () => {
  let host: RunningHost;
  afterEach(() => host?.close());

  async function api<T>(method: string, path: string, body?: unknown) {
    const res = await fetch(host.url + path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as T };
  }

  it("saves the token, refreshes on demand and clears the token", async () => {
    const jira = fakeJira({ "QA-1": "Code Review" });
    host = await startHost({
      dataDir: dir,
      port: 0,
      tickMs: false,
      snapshots: false,
      log: () => {},
      jiraFetch: jira.fetch,
    });
    const task = host.store.createTask({
      title: "A",
      attachments: [{ text: "QA-1" }],
    });
    const before = await api<JiraInfo>("GET", "/api/jira");
    expect(before.data).toMatchObject({
      hasToken: false,
      active: false,
      lastSync: null,
      refreshMinutes: 30,
    });
    expect((await api("POST", "/api/jira/token", { token: " " })).status).toBe(
      400,
    );
    await api("PATCH", "/api/settings", {
      jira: { site: SITE, email: "me@example.com" },
    });
    const saved = await api<JiraInfo>("POST", "/api/jira/token", {
      token: "secret-token",
    });
    expect(saved.data).toMatchObject({ hasToken: true, active: true });
    expect(JSON.stringify(saved.data)).not.toContain("secret-token");

    const refreshed = await api<JiraInfo>("POST", "/api/jira/refresh");
    expect(refreshed.data.lastSync).toMatchObject({ ok: true, checked: 1 });
    expect(host.store.taskView(task.id).attachments[0].status).toBe(
      "Code Review",
    );

    const tested = await api<{ ok: boolean; message: string }>(
      "POST",
      "/api/jira/test",
      {},
    );
    expect(tested.data).toMatchObject({ ok: false });
    expect(tested.data.message).not.toContain("secret-token");
    expect((await api("POST", "/api/jira/test", { token: 42 })).status).toBe(
      400,
    );

    const cleared = await api<JiraInfo>("DELETE", "/api/jira/token");
    expect(cleared.data).toMatchObject({ hasToken: false, active: false });
  });
});

describe("Jira done", () => {
  it("notifies once when Jira turns a task's tickets done, and the click opens it", async () => {
    const t = makeTestStore();
    const store = t.store;
    const token = new JiraTokenFile(dir);
    store.updateSettings({ jira: { site: SITE, email: "me@example.com" } });
    token.set("secret-token");
    const task = store.createTask({
      title: "Fix the login bug",
      attachments: [{ text: "QA-1" }],
    });
    const statuses: Record<string, string> = { "QA-1": "In Progress" };
    const sync = new JiraSync({
      store,
      token,
      fetch: fakeJira(statuses).fetch,
      now: () => store.now(),
    });
    const shown: Notification[] = [];
    const opened: string[] = [];
    const scheduler = new NotificationScheduler({
      store,
      notifier: {
        notify(n, actions) {
          shown.push(n);
          actions.open();
        },
      },
      openTask: (id) => opened.push(id),
    });
    const jiraDone = () => shown.filter((n) => n.kind === "jira_done");

    await sync.refresh();
    await scheduler.tick();
    expect(jiraDone()).toEqual([]);

    statuses["QA-1"] = "Done";
    t.setNow("2026-12-14T09:30:00.000Z");
    await sync.refresh();
    await scheduler.tick();
    expect(jiraDone()).toEqual([
      expect.objectContaining({
        taskId: task.id,
        title: "QA-1 is Done - complete Fix the login bug?",
      }),
    ]);
    expect(opened).toEqual([task.id]);
    expect(store.taskView(task.id).jiraDoneSuggested).toBe(true);

    // The next refreshes (and ticks) find the same status: nothing more.
    for (const at of ["2026-12-14T10:00:00.000Z", "2026-12-14T10:30:00.000Z"]) {
      t.setNow(at);
      await sync.refresh();
      await scheduler.tick();
    }
    expect(jiraDone()).toHaveLength(1);
  });

  it("is delivered at once by a running host, and dismissed over REST", async () => {
    const statuses: Record<string, string> = { "QA-1": "In Progress" };
    const shown: Notification[] = [];
    const host = await startHost({
      dataDir: dir,
      port: 0,
      tickMs: 3_600_000,
      snapshots: false,
      log: () => {},
      jiraFetch: fakeJira(statuses).fetch,
      notifier: { notify: (n) => void shown.push(n) },
    });
    try {
      const task = host.store.createTask({
        title: "Ship it",
        attachments: [{ text: "QA-1" }],
      });
      host.store.updateSettings({
        jira: { site: SITE, email: "me@example.com" },
      });
      host.jira.setToken("secret-token");
      await host.jira.refresh();
      statuses["QA-1"] = "Done";
      await host.jira.refresh();
      await vi.waitFor(() =>
        expect(shown.map((n) => n.kind)).toContain("jira_done"),
      );

      const listed = await fetch(`${host.url}/api/tasks?jiraDone=true`);
      expect(((await listed.json()) as TaskView[]).map((x) => x.id)).toEqual([
        task.id,
      ]);

      const dismiss = (id: string) =>
        fetch(`${host.url}/api/tasks/${id}/jira-done/dismiss`, {
          method: "POST",
        });
      const res = await dismiss(task.id);
      expect(res.status).toBe(200);
      expect(((await res.json()) as TaskView).jiraDoneSuggested).toBe(false);
      expect((await dismiss(task.id)).status).toBe(400);
    } finally {
      await host.close();
    }
  });

  it("a tick asked for while one runs is followed by another", async () => {
    const { store } = makeTestStore();
    const task = store.createTask({ title: "Slow" });
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    const shown: string[] = [];
    const scheduler = new NotificationScheduler({
      store,
      notifier: {
        async notify(n) {
          if (n.kind !== "jira_done") return; // the daily digest, say
          shown.push(n.title);
          if (n.title === "first") await gate;
        },
      },
    });
    const at = store.now().toISOString();
    store.addNotification({
      kind: "jira_done",
      taskId: task.id,
      title: "first",
      body: "",
      fireAt: at,
    });
    const running = scheduler.tick();
    await vi.waitFor(() => expect(shown).toEqual(["first"]));
    // Stored while the tick is busy delivering: it read pending already.
    store.addNotification({
      kind: "jira_done",
      taskId: task.id,
      title: "second",
      body: "",
      fireAt: new Date(Date.parse(at) + 1).toISOString(),
    });
    scheduler.requestTick();
    release();
    await running;
    await vi.waitFor(() => expect(shown).toEqual(["first", "second"]));
  });
});
