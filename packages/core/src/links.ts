/**
 * Attachment detection: what a pasted URL, Jira key or `#channel` is.
 *
 *  - `https://<x>.slack.com/archives/<C...>/p<ts>` -> slack_message
 *  - `https://<x>.slack.com/archives/<C...>`       -> slack_channel
 *  - a Jira browse URL, or a bare `ABC-123`        -> jira
 *  - `#channel-name`                               -> slack_channel
 *  - any other http(s) URL, mailto: or slack: URL  -> link (other schemes: none)
 *
 * A bare Jira key gets its URL from the Jira site in Settings > Jira
 * (`jiraSite`); with no site set it is a key without a URL.
 */
import type {
  Attachment,
  AttachmentData,
  AttachmentKind,
  TaskStatus,
} from "./types";
import { ATTACHMENT_KINDS, isClosed } from "./types";

const JIRA_KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/;
const CHANNEL_NAME = /^#[\p{L}\p{N}][\p{L}\p{N}._-]*$/u;

export function isJiraKey(value: string): boolean {
  return JIRA_KEY.test(value);
}

/** `<site>/browse/<key>`, or "" when no Jira site is set. */
export function jiraUrl(key: string, jiraSite = ""): string {
  const site = jiraSite.trim().replace(/\/+$/, "");
  return site ? `${site}/browse/${key}` : "";
}

/**
 * The Jira site a ticket URL lives on (`https://acme.atlassian.net` for
 * `https://acme.atlassian.net/browse/ABC-1`), or null for any other URL.
 */
export function jiraSiteOf(url: string): string | null {
  const u = parseHttpUrl(url.trim());
  if (!u || u.protocol !== "https:") return null;
  return /\/browse\/[A-Z][A-Z0-9]+-\d+\/?$/.test(u.pathname) ? u.origin : null;
}

/**
 * True for a Confluence page: `https://<x>.atlassian.net/wiki/...` or any
 * page on a `confluence.` host. Shown with its own icon; still a `link`.
 */
export function isConfluenceUrl(url: string): boolean {
  const u = parseHttpUrl(url.trim());
  if (!u) return false;
  const host = u.hostname.toLowerCase();
  return (
    (host.endsWith(".atlassian.net") && /^\/wiki(\/|$)/.test(u.pathname)) ||
    host.startsWith("confluence.")
  );
}

export function emptyAttachment(kind: AttachmentKind): AttachmentData {
  return {
    kind,
    url: "",
    title: "",
    channel: "",
    author: "",
    quote: "",
    key: "",
  };
}

/** URL schemes an attachment may use; anything else (javascript:, file:...) is refused. */
export const ALLOWED_URL_SCHEMES: readonly string[] = [
  "http:",
  "https:",
  "mailto:",
  "slack:",
];

/** True for a well-formed http, https, mailto or slack URL. */
export function isAllowedUrl(value: string): boolean {
  const v = value.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) return false;
  try {
    const url = new URL(v);
    if (!ALLOWED_URL_SCHEMES.includes(url.protocol)) return false;
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.hostname !== ""
      : v.length > url.protocol.length;
  } catch {
    return false;
  }
}

/** The scheme of a URL-looking string (`javascript:`), or null. */
export function urlScheme(value: string): string | null {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(value.trim());
  return m ? `${m[1].toLowerCase()}:` : null;
}

function parseHttpUrl(value: string): URL | null {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * What `input` is as an attachment, or null when it is none of the forms
 * above (plain text). Whitespace around it is ignored.
 */
export function detectAttachment(
  input: string,
  jiraSite = "",
): AttachmentData | null {
  const value = input.trim();
  if (!value || /\s/.test(value)) return null;

  if (isJiraKey(value)) {
    return {
      ...emptyAttachment("jira"),
      key: value,
      url: jiraUrl(value, jiraSite),
    };
  }
  if (CHANNEL_NAME.test(value)) {
    return { ...emptyAttachment("slack_channel"), channel: value };
  }

  const url = parseHttpUrl(value);
  if (!url) {
    // mailto: and slack:// deep links are plain links; other schemes are not attachments.
    return /^(mailto|slack):/i.test(value) && isAllowedUrl(value)
      ? { ...emptyAttachment("link"), url: value }
      : null;
  }
  const host = url.hostname.toLowerCase();

  if (host === "slack.com" || host.endsWith(".slack.com")) {
    const m = /^\/archives\/([A-Z0-9]+)(?:\/(p\d+))?\/?$/i.exec(url.pathname);
    if (m && m[2]) {
      return { ...emptyAttachment("slack_message"), url: value };
    }
    if (m) {
      return { ...emptyAttachment("slack_channel"), url: value };
    }
  }

  if (host.endsWith(".atlassian.net") || host.startsWith("jira.")) {
    const browse = /\/browse\/([A-Z][A-Z0-9]+-\d+)\/?$/.exec(url.pathname);
    const selected = url.searchParams.get("selectedIssue");
    const key =
      browse?.[1] ?? (selected && isJiraKey(selected) ? selected : null);
    if (key) return { ...emptyAttachment("jira"), key, url: value };
  }

  return { ...emptyAttachment("link"), url: value };
}

/**
 * Fill in a partial attachment: defaults for missing fields, the Jira URL
 * from the key (or the key from the URL), a kind detected from the URL when
 * none was given. Returns null when nothing usable is left (no URL, key or
 * channel) or the URL's scheme is not http, https, mailto or slack.
 */
export function normalizeAttachment(
  input: Partial<AttachmentData>,
  jiraSite = "",
): AttachmentData | null {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let base: AttachmentData;
  const kind =
    input.kind && ATTACHMENT_KINDS.includes(input.kind) ? input.kind : null;
  const url = str(input.url);
  if (url && !isAllowedUrl(url)) return null;
  const key = str(input.key).toUpperCase();
  const channel = str(input.channel);

  if (kind) {
    base = emptyAttachment(kind);
  } else {
    const detected =
      (url && detectAttachment(url)) ||
      (key && detectAttachment(key, jiraSite)) ||
      (channel &&
        detectAttachment(channel.startsWith("#") ? channel : `#${channel}`));
    if (!detected) return null;
    base = detected;
  }

  const out: AttachmentData = {
    kind: base.kind,
    url: url || base.url,
    title: str(input.title) || base.title,
    channel: channel || base.channel,
    author: str(input.author) || base.author,
    quote: typeof input.quote === "string" ? input.quote : base.quote,
    key: key || base.key,
  };

  if (out.kind === "jira") {
    if (!out.key && out.url) out.key = detectAttachment(out.url)?.key ?? "";
    if (!out.key && !out.url) return null;
    if (out.key && !out.url) out.url = jiraUrl(out.key, jiraSite);
  }
  if (out.kind === "slack_channel") {
    if (out.channel && !out.channel.startsWith("#"))
      out.channel = `#${out.channel}`;
    if (!out.channel && !out.url) return null;
  }
  if ((out.kind === "link" || out.kind === "slack_message") && !out.url) {
    return null;
  }
  return out;
}

/** The text a chip shows. */
export function attachmentLabel(a: AttachmentData): string {
  switch (a.kind) {
    case "jira":
      return a.title || a.key || a.url;
    case "slack_channel":
      return a.channel || a.title || "Slack channel";
    case "slack_message":
      return (
        a.title || (a.channel ? `Message in ${a.channel}` : "Slack message")
      );
    case "link": {
      if (a.title) return a.title;
      const u = parseHttpUrl(a.url);
      return u ? u.hostname + (u.pathname === "/" ? "" : u.pathname) : a.url;
    }
  }
}

/**
 * Where a chip opens, or "" when there is nowhere to go (a Jira key with no
 * URL opens on `jiraSite`, when one is set).
 */
export function attachmentHref(a: AttachmentData, jiraSite = ""): string {
  if (a.url) return a.url;
  if (a.kind === "jira" && a.key) return jiraUrl(a.key, jiraSite);
  return "";
}

export interface FoundUrl {
  url: string;
  start: number;
  end: number;
}

/**
 * Every http(s) URL in free text, with trailing punctuation that is almost
 * never part of a URL (`.`, `,`, `;`, `:`, `!`, `?`, an unbalanced `)`)
 * left out.
 */
export function findUrls(text: string): FoundUrl[] {
  const out: FoundUrl[] = [];
  const re = /https?:\/\/[^\s<>"'`]+/gi;
  for (const m of text.matchAll(re)) {
    let url = m[0];
    for (;;) {
      const last = url[url.length - 1];
      if (".,;:!?".includes(last)) {
        url = url.slice(0, -1);
      } else if (last === ")" && countOf(url, "(") < countOf(url, ")")) {
        url = url.slice(0, -1);
      } else if (last === "]" && countOf(url, "[") < countOf(url, "]")) {
        url = url.slice(0, -1);
      } else break;
    }
    if (parseHttpUrl(url)) {
      out.push({ url, start: m.index, end: m.index + url.length });
    }
  }
  return out;
}

/**
 * Splits the links out of free text: every URL that makes an attachment
 * (see {@link detectAttachment}) is cut out, and the rest has its whitespace
 * collapsed. A task title pasted with a link keeps the words and the link
 * becomes an attachment.
 */
export function takeLinks(text: string): { text: string; urls: string[] } {
  const urls: string[] = [];
  let rest = text;
  for (const found of findUrls(text).reverse()) {
    if (!detectAttachment(found.url)) continue;
    urls.unshift(found.url);
    rest = `${rest.slice(0, found.start)} ${rest.slice(found.end)}`;
  }
  return { text: rest.replace(/\s+/g, " ").trim(), urls };
}

function countOf(s: string, ch: string): number {
  let n = 0;
  for (const c of s) if (c === ch) n++;
  return n;
}

/* ------------------------------ Jira statuses ------------------------------ */

/**
 * A Jira site as stored: the https origin of a URL (`https://x.atlassian.net`
 * from `x.atlassian.net/browse/A-1`), or null when it is not one.
 */
export function normalizeJiraSite(value: string): string | null {
  let v = value.trim();
  if (!v) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `https://${v}`;
  try {
    const url = new URL(v);
    if (url.protocol !== "https:" || !url.hostname.includes(".")) return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Longest Jira status kept; Jira's own names are short ("Code Review"). */
export const JIRA_STATUS_MAX = 60;

/**
 * A Jira status as stored: trimmed, inner whitespace collapsed, at most
 * {@link JIRA_STATUS_MAX} characters. `""` means none.
 */
export function normalizeJiraStatus(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, JIRA_STATUS_MAX).trim();
}

/**
 * How a Jira status reads at a glance, from common workflow words:
 *  - `done`: done, closed, resolved, released, fixed, complete...
 *  - `active`: in progress, review, testing, QA, development, doing...
 *  - `blocked`: blocked, on hold, waiting, impeded
 *  - `other`: anything else (to do, backlog, open, cancelled...)
 */
export type JiraStatusTone = "done" | "active" | "blocked" | "other";

const TONE_WORDS: [JiraStatusTone, RegExp][] = [
  ["blocked", /\b(blocked|on hold|waiting|impeded|paused)\b/],
  [
    "other",
    /\b(won'?t (do|fix)|cancel+ed|rejected|declined|duplicate|obsolete|to ?do|backlog|open|new|selected)\b/,
  ],
  [
    "done",
    /\b(done|closed|resolved|released|fixed|complete|completed|shipped|deployed|merged|verified|accepted)\b/,
  ],
  [
    "active",
    /\b(progress|review|testing|test|qa|develop\w*|doing|implement\w*|ready for (qa|test\w*|release|deploy\w*)|in dev|started|working)\b/,
  ],
];

export function jiraStatusTone(status: string): JiraStatusTone {
  const s = status.toLowerCase();
  for (const [tone, re] of TONE_WORDS) if (re.test(s)) return tone;
  return "other";
}

/** A Jira status that reads as finished (tone `done`: Done, Closed...). */
export function isJiraDone(status: string): boolean {
  return status !== "" && jiraStatusTone(status) === "done";
}

/**
 * True when `attachments` hold at least one Jira link and every Jira link
 * is done-like. Other kinds of attachment do not count.
 */
export function jiraAllDone(
  attachments: readonly Pick<Attachment, "kind" | "status">[],
): boolean {
  const jira = attachments.filter((a) => a.kind === "jira");
  return jira.length > 0 && jira.every((a) => isJiraDone(a.status));
}

/**
 * Whether a task shows "Jira done - Complete": it is open, every Jira link
 * on it is done-like, and Taskbook suggested completing it for each link's
 * current status (`doneSuggestedFor`, set when Jira - not the user by hand -
 * turned the last of them done, cleared by Dismiss, a status change or
 * closing the task).
 */
export function jiraDoneSuggested(
  task: { status: TaskStatus },
  attachments: readonly Pick<
    Attachment,
    "kind" | "status" | "doneSuggestedFor"
  >[],
): boolean {
  if (isClosed(task.status) || !jiraAllDone(attachments)) return false;
  return attachments
    .filter((a) => a.kind === "jira")
    .every((a) => a.doneSuggestedFor !== "" && a.doneSuggestedFor === a.status);
}

/** True when two attachments point at the same thing. */
export function sameAttachment(a: AttachmentData, b: AttachmentData): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "jira") return a.key === b.key;
  if (a.kind === "slack_channel" && a.channel && b.channel)
    return a.channel === b.channel;
  return a.url === b.url;
}
