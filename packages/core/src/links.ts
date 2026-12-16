/**
 * Attachment detection: what a pasted URL, Jira key or `#channel` is.
 *
 *  - `https://<x>.slack.com/archives/<C...>/p<ts>` -> slack_message
 *  - `https://<x>.slack.com/archives/<C...>`       -> slack_channel
 *  - a Jira browse URL, or a bare `ABC-123`        -> jira
 *  - `#channel-name`                               -> slack_channel
 *  - any other http(s) URL, mailto: or slack: URL  -> link (other schemes: none)
 */
import type { AttachmentData, AttachmentKind } from "./types";
import { ATTACHMENT_KINDS } from "./types";

export const JIRA_BROWSE_BASE = "https://huuugegames.atlassian.net/browse/";

const JIRA_KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/;
const CHANNEL_NAME = /^#[\p{L}\p{N}][\p{L}\p{N}._-]*$/u;

export function isJiraKey(value: string): boolean {
  return JIRA_KEY.test(value);
}

export function jiraUrl(key: string): string {
  return JIRA_BROWSE_BASE + key;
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
export function detectAttachment(input: string): AttachmentData | null {
  const value = input.trim();
  if (!value || /\s/.test(value)) return null;

  if (isJiraKey(value)) {
    return { ...emptyAttachment("jira"), key: value, url: jiraUrl(value) };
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
      (key && detectAttachment(key)) ||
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
    if (out.key && !out.url) out.url = jiraUrl(out.key);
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

/** Where a chip opens, or "" when there is nowhere to go. */
export function attachmentHref(a: AttachmentData): string {
  if (a.url) return a.url;
  if (a.kind === "jira" && a.key) return jiraUrl(a.key);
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

/** True when two attachments point at the same thing. */
export function sameAttachment(a: AttachmentData, b: AttachmentData): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "jira") return a.key === b.key;
  if (a.kind === "slack_channel" && a.channel && b.channel)
    return a.channel === b.channel;
  return a.url === b.url;
}
