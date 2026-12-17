/**
 * Jira status refresh. With Settings > Jira filled in (site, email, enabled)
 * and an API token saved, the host asks Jira every `refreshMinutes` (30 by
 * default) for the status of each ticket linked from an open task or a live
 * project, and stores it on the links (`Store.applyJiraStatuses`, actor
 * `system`). It reads only: nothing is ever written to Jira.
 *
 * The token lives in `<dataDir>/jira-token` (owner-only 0600), never in the
 * database, a backup or an API response. One call per 100 tickets:
 * `POST /rest/api/3/issue/bulkfetch` with `fields: ["status"]`; tickets Jira
 * does not return (deleted, moved, not visible) are reported, and keep the
 * status they had.
 *
 * "Test connection" (`testJiraConnection`) asks `GET /rest/api/3/myself`,
 * which needs no linked tickets: it says at once whether the site, email
 * and token work, and which account they sign in as.
 *
 * How a request reaches Jira is injected (`FetchLike`). The Mac app passes
 * Chromium's network stack (an Electron session's `fetch`), because Node's
 * `fetch` ignores the system proxy (PAC files included) and the macOS
 * keychain: on a managed Mac it fails while the same site opens in a
 * browser. Through Chromium, Atlassian's XSRF check refuses a POST that
 * carries a browser User-Agent, so every request sends its own User-Agent
 * and `x-atlassian-token: no-check`, and no cookies.
 */
import {
  chmodSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type {
  JiraInfo,
  JiraSyncResult,
  JiraTestResult,
} from "@taskbook/contracts";
import type { Store } from "@taskbook/store";

export const JIRA_TOKEN_FILE = "jira-token";
/** Jira's limit per bulk fetch. */
export const JIRA_BATCH = 100;
/** How often the timer looks whether a refresh is due. */
export const JIRA_TICK_MS = 60_000;
/** The first refresh after the host starts waits this long. */
export const JIRA_START_DELAY_MS = 15_000;
const REQUEST_TIMEOUT_MS = 20_000;
/** Not a browser's: Atlassian's XSRF check refuses a POST from one. */
export const JIRA_USER_AGENT = "Taskbook";

export class JiraTokenFile {
  private readonly file: string;

  constructor(dataDir: string) {
    this.file = join(dataDir, JIRA_TOKEN_FILE);
  }

  get(): string {
    try {
      return existsSync(this.file)
        ? readFileSync(this.file, "utf8").trim()
        : "";
    } catch {
      return "";
    }
  }

  set(token: string): void {
    writeFileSync(this.file, `${token}\n`, { mode: 0o600 });
    try {
      chmodSync(this.file, 0o600);
    } catch {
      // Best effort.
    }
  }

  clear(): void {
    rmSync(this.file, { force: true });
  }
}

export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    /** Chromium's stack would otherwise send and keep Jira cookies. */
    credentials?: "omit";
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class JiraError extends Error {}

/** Trimmed: a pasted token often ends in a newline, which reads as a 401. */
function basicAuth(email: string, token: string): string {
  return `Basic ${Buffer.from(`${email.trim()}:${token.trim()}`).toString("base64")}`;
}

/** The headers of every Jira request (see the top of this file). */
function jiraHeaders(
  email: string,
  token: string,
  withBody: boolean,
): Record<string, string> {
  return {
    authorization: basicAuth(email, token),
    accept: "application/json",
    "user-agent": JIRA_USER_AGENT,
    "x-atlassian-token": "no-check",
    ...(withBody ? { "content-type": "application/json" } : {}),
  };
}

/**
 * Why a request got no answer, specific enough to act on. Node's fetch
 * says only "fetch failed" and keeps the reason (an untrusted certificate,
 * a refusing proxy, DNS) in `cause`; Chromium's names it in the message
 * (net::ERR_...). Never the request itself, which carries the token.
 */
export function failureReason(err: unknown): string {
  if (!(err instanceof Error)) return "unknown error";
  if (err.name === "TimeoutError")
    return `no answer in ${REQUEST_TIMEOUT_MS / 1000} s`;
  const cause = err.cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    return typeof code === "string" && !cause.message.includes(code)
      ? `${code} ${cause.message}`
      : cause.message;
  }
  return err.message;
}

/** The sentence for a status Jira refused with, or null when it is fine. */
function refusal(status: number, retry: boolean): string | null {
  const later = retry ? "; trying again later" : "";
  if (status === 401)
    return "Jira refused the email and API token (401). Check them, or make a new token.";
  if (status === 403)
    return "Jira refused access (403): the account may not use the REST API.";
  if (status === 404)
    return "No Jira REST API at this site (404). Is the site right?";
  if (status === 429) return `Jira asked to slow down (429)${later}.`;
  if (status < 200 || status >= 300) return `Jira answered ${status}${later}.`;
  return null;
}

interface BulkFetchReply {
  issues?: { key?: unknown; fields?: { status?: { name?: unknown } } }[];
}

/** Statuses of `keys` from Jira (key -> status name). Throws JiraError. */
export async function fetchJiraStatuses(options: {
  site: string;
  email: string;
  token: string;
  keys: string[];
  fetch: FetchLike;
}): Promise<Record<string, string>> {
  const { site, email, token, keys } = options;
  const out: Record<string, string> = {};
  for (let i = 0; i < keys.length; i += JIRA_BATCH) {
    const batch = keys.slice(i, i + JIRA_BATCH);
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await options.fetch(`${site}/rest/api/3/issue/bulkfetch`, {
        method: "POST",
        headers: jiraHeaders(email, token, true),
        credentials: "omit",
        body: JSON.stringify({
          issueIdsOrKeys: batch,
          fields: ["status"],
          fieldsByKeys: false,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new JiraError(
        `Could not reach ${site} (${failureReason(err)}). Are you online?`,
      );
    }
    const refused = refusal(res.status, true);
    if (refused) throw new JiraError(refused);
    let reply: BulkFetchReply;
    try {
      reply = (await res.json()) as BulkFetchReply;
    } catch {
      throw new JiraError("Jira's answer was not JSON. Is the site right?");
    }
    for (const issue of reply.issues ?? []) {
      const name = issue.fields?.status?.name;
      if (typeof issue.key === "string" && typeof name === "string")
        out[issue.key] = name;
    }
  }
  return out;
}

interface MyselfReply {
  displayName?: unknown;
  emailAddress?: unknown;
}

/**
 * Sign in to Jira as `email` with `token` and say who that is
 * (`GET /rest/api/3/myself`). Never throws: a failure is `ok: false` with
 * a sentence saying what to fix.
 */
export async function testJiraConnection(options: {
  site: string;
  email: string;
  token: string;
  fetch: FetchLike;
}): Promise<JiraTestResult> {
  const { site, email, token } = options;
  const fail = (message: string): JiraTestResult => ({
    ok: false,
    message,
    displayName: null,
    emailAddress: null,
  });
  if (!site) return fail("Add your Jira site first.");
  if (!email) return fail("Add your Atlassian email first.");
  if (!token) return fail("Paste an API token first.");
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await options.fetch(`${site}/rest/api/3/myself`, {
      method: "GET",
      headers: jiraHeaders(email, token, false),
      credentials: "omit",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    return fail(
      (err as Error).name === "TimeoutError"
        ? `${site} did not answer in ${REQUEST_TIMEOUT_MS / 1000} s.`
        : `Could not reach ${site} (${failureReason(err)}). Are you online, and is the site right?`,
    );
  }
  const refused = refusal(res.status, false);
  if (refused) return fail(refused);
  let me: MyselfReply;
  try {
    me = (await res.json()) as MyselfReply;
  } catch {
    return fail("Jira's answer was not JSON. Is the site right?");
  }
  const displayName =
    typeof me.displayName === "string" && me.displayName
      ? me.displayName
      : null;
  const emailAddress =
    typeof me.emailAddress === "string" && me.emailAddress
      ? me.emailAddress
      : null;
  if (!displayName && !emailAddress)
    return fail("Jira answered, but not with an account. Is the site right?");
  const who = displayName ?? emailAddress;
  return {
    ok: true,
    message:
      `Connected as ${who}` +
      (displayName && emailAddress ? ` (${emailAddress})` : "") +
      ".",
    displayName,
    emailAddress,
  };
}

export interface JiraSyncOptions {
  store: Store;
  token: JiraTokenFile;
  fetch?: FetchLike;
  now?: () => Date;
  log?: (line: string) => void;
  /**
   * After each refresh, whatever its outcome: the host tells open pages, so
   * "Refreshing..." ends even when no link changed.
   */
  onSettled?: (result: JiraSyncResult) => void;
}

export class JiraSync {
  private timer: ReturnType<typeof setInterval> | null = null;
  private starter: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<JiraSyncResult> | null = null;
  private last: JiraSyncResult | null = null;
  private lastAttemptMs: number | null = null;

  constructor(private readonly options: JiraSyncOptions) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  setToken(token: string): void {
    this.options.token.set(token);
  }

  clearToken(): void {
    this.options.token.clear();
  }

  /** Enabled, with a site, an email and a token. */
  active(): boolean {
    const s = this.options.store.settings().jira;
    return s.enabled && !!s.site && !!s.email && !!this.options.token.get();
  }

  info(): JiraInfo {
    const s = this.options.store.settings().jira;
    const active = this.active();
    const intervalMs = s.refreshMinutes * 60_000;
    return {
      ...s,
      hasToken: !!this.options.token.get(),
      active,
      syncing: this.running !== null,
      lastSync: this.last,
      nextSyncAt: !active
        ? null
        : new Date(
            this.lastAttemptMs === null
              ? this.now().getTime()
              : this.lastAttemptMs + intervalMs,
          ).toISOString(),
    };
  }

  start(intervalMs = JIRA_TICK_MS, startDelayMs = JIRA_START_DELAY_MS): void {
    if (this.timer) return;
    this.starter = setTimeout(() => void this.tick(), startDelayMs);
    this.starter.unref?.();
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.starter) clearTimeout(this.starter);
    this.timer = null;
    this.starter = null;
  }

  /** Refresh when active and the interval has passed since the last try. */
  async tick(): Promise<JiraSyncResult | null> {
    if (!this.active() || this.running) return null;
    const minutes = this.options.store.settings().jira.refreshMinutes;
    if (
      this.lastAttemptMs !== null &&
      this.now().getTime() - this.lastAttemptMs < minutes * 60_000
    )
      return null;
    return this.refresh();
  }

  /** Refresh now (one at a time: a second call joins the running one). */
  refresh(): Promise<JiraSyncResult> {
    if (!this.running) {
      const running = this.run().finally(() => {
        this.running = null;
      });
      this.running = running;
      // After `running` is cleared, so a page that refetches sees it ended.
      running
        .then(
          (result) => this.options.onSettled?.(result),
          () => {},
        )
        .catch((err: Error) =>
          this.options.log?.(`jira: onSettled failed: ${err.message}`),
        );
    }
    return this.running;
  }

  /**
   * Try the saved site and email with `token`, or the saved token. Reads
   * nothing else and stores nothing.
   */
  test(token?: string): Promise<JiraTestResult> {
    const s = this.options.store.settings().jira;
    return testJiraConnection({
      site: s.site,
      email: s.email,
      token: token?.trim() || this.options.token.get(),
      fetch: this.options.fetch ?? (globalThis.fetch as FetchLike),
    });
  }

  private async run(): Promise<JiraSyncResult> {
    const { store, token } = this.options;
    const startedAt = this.now();
    this.lastAttemptMs = startedAt.getTime();
    const s = store.settings().jira;
    const finish = (r: Omit<JiraSyncResult, "at">): JiraSyncResult => {
      this.last = { at: startedAt.toISOString(), ...r };
      if (!r.ok) this.options.log?.(`jira: ${r.message}`);
      return this.last;
    };
    const secret = token.get();
    if (!s.site)
      return finish({
        ok: false,
        message: "Add your Jira site first.",
        checked: 0,
        changed: 0,
        missing: [],
      });
    if (!s.email || !secret)
      return finish({
        ok: false,
        message: "Add your Atlassian email and an API token first.",
        checked: 0,
        changed: 0,
        missing: [],
      });
    const keys = [...new Set(store.jiraLinks().map((a) => a.key))].sort();
    if (keys.length === 0)
      return finish({
        ok: true,
        message: "No open task links a Jira ticket.",
        checked: 0,
        changed: 0,
        missing: [],
      });
    try {
      const statuses = await fetchJiraStatuses({
        site: s.site,
        email: s.email,
        token: secret,
        keys,
        fetch: this.options.fetch ?? (globalThis.fetch as FetchLike),
      });
      const changed = store.applyJiraStatuses(statuses, "system");
      const missing = keys.filter((k) => statuses[k] === undefined);
      const n = keys.length - missing.length;
      return finish({
        ok: true,
        message:
          `Checked ${n} ticket${n === 1 ? "" : "s"}, ${changed} status${changed === 1 ? "" : "es"} changed.` +
          (missing.length
            ? ` Not found or not visible: ${missing.join(", ")}.`
            : ""),
        checked: keys.length,
        changed,
        missing,
      });
    } catch (err) {
      return finish({
        ok: false,
        message:
          err instanceof JiraError
            ? err.message
            : `Refresh failed: ${(err as Error).message}`,
        checked: keys.length,
        changed: 0,
        missing: [],
      });
    }
  }
}
