/**
 * Settings, one row per top-level key, JSON values merged over the defaults
 * so a key added in a later version reads its default from an older
 * database. The MCP and Jira tokens are not settings: the host keeps each in
 * its own file (packages/host/src/mcpToken.ts, jira.ts).
 */
import type { SettingsPatch } from "@taskbook/contracts";
import {
  CELEBRATION_EVERY_MAX,
  CELEBRATION_EVERY_MIN,
  CELEBRATION_VOLUMES,
  DEFAULT_SETTINGS,
  FOCUS_LENGTHS,
  DONE_HIDE_SECONDS,
  DONE_HIGHLIGHTS,
  DONE_SECONDS_MAX,
  DONE_SECONDS_MIN,
  DONE_TASKS_MODES,
  JIRA_REFRESH_MINUTES,
  TASK_ROW_SIZES,
  isClockTime,
  jiraSiteOf,
  normalizeJiraSite,
  type JiraRefreshMinutes,
  type Appearance,
  type DoneHighlight,
  type DoneTasksMode,
  type CelebrationVolume,
  type Settings,
  type TaskRowSize,
} from "@taskbook/core";
import { badRequest } from "./context";
import type { SqliteDriver } from "./driver";

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

export function readSettings(db: SqliteDriver): Settings {
  const stored = new Map<string, unknown>();
  for (const r of db.all<{ key: string; value: string }>(
    "SELECT key, value FROM settings",
  )) {
    try {
      stored.set(r.key, JSON.parse(r.value));
    } catch {
      // A mangled value reads as its default.
    }
  }
  const out = structuredClone(DEFAULT_SETTINGS) as unknown as Record<
    string,
    unknown
  >;
  for (const key of KEYS) {
    const v = stored.get(key);
    if (v === undefined) continue;
    const def = DEFAULT_SETTINGS[key];
    if (typeof def === "object" && def !== null) {
      if (typeof v === "object" && v !== null)
        out[key] = { ...def, ...(v as object) };
    } else if (typeof v === typeof def) {
      out[key] = v;
    }
  }
  return out as unknown as Settings;
}

function bool(v: unknown, field: string): boolean {
  if (typeof v !== "boolean")
    throw badRequest(`${field} must be true or false.`);
  return v;
}

/** The settings after `patch`, validated. Unknown keys are refused. */
export function applySettingsPatch(
  current: Settings,
  patch: SettingsPatch,
): Settings {
  if (typeof patch !== "object" || patch === null)
    throw badRequest("Body must be an object.");
  const next = structuredClone(current);
  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case "appearance":
        if (!["system", "light", "dark"].includes(value as string)) {
          throw badRequest("appearance must be system, light or dark.");
        }
        next.appearance = value as Appearance;
        break;
      case "taskRows":
        if (!TASK_ROW_SIZES.includes(value as TaskRowSize))
          throw badRequest("taskRows must be compact or twoLine.");
        next.taskRows = value as TaskRowSize;
        break;
      case "openAtLogin":
        next.openAtLogin = bool(value, "openAtLogin");
        break;
      case "doneTasks": {
        if (typeof value !== "object" || value === null)
          throw badRequest("doneTasks must be an object.");
        for (const [k, v] of Object.entries(value)) {
          if (k === "mode") {
            if (!DONE_TASKS_MODES.includes(v as DoneTasksMode))
              throw badRequest(
                "doneTasks.mode must be countdown or untilTomorrow.",
              );
            next.doneTasks.mode = v as DoneTasksMode;
          } else if (k === "seconds") {
            if (
              typeof v !== "number" ||
              !Number.isInteger(v * 2) ||
              v < DONE_SECONDS_MIN ||
              v > DONE_SECONDS_MAX
            )
              throw badRequest(
                `doneTasks.seconds must be from ${DONE_SECONDS_MIN} to ${DONE_SECONDS_MAX}, in steps of 0.5.`,
              );
            next.doneTasks.seconds = v;
          } else if (k === "hideSeconds") {
            if (!DONE_HIDE_SECONDS.includes(v as number))
              throw badRequest(
                `doneTasks.hideSeconds must be one of ${DONE_HIDE_SECONDS.join(", ")}.`,
              );
            next.doneTasks.hideSeconds = v as number;
          } else if (k === "highlight") {
            if (!DONE_HIGHLIGHTS.includes(v as DoneHighlight))
              throw badRequest(
                "doneTasks.highlight must be subtle, medium or strong.",
              );
            next.doneTasks.highlight = v as DoneHighlight;
          } else if (k === "sound") {
            next.doneTasks.sound = bool(v, "doneTasks.sound");
          } else {
            throw badRequest(`doneTasks.${k} is not a setting.`);
          }
        }
        break;
      }
      case "notifications": {
        if (typeof value !== "object" || value === null)
          throw badRequest("notifications must be an object.");
        for (const [k, v] of Object.entries(value)) {
          if (k === "digestTime") {
            if (!isClockTime(v))
              throw badRequest("notifications.digestTime must be HH:MM.");
            next.notifications.digestTime = v;
          } else if (
            k === "due" ||
            k === "reminder" ||
            k === "digest" ||
            k === "quietWeekends" ||
            k === "jiraDone" ||
            k === "somedayReview" ||
            k === "focusEnd"
          ) {
            next.notifications[k] = bool(v, `notifications.${k}`);
          } else {
            throw badRequest(`notifications.${k} is not a setting.`);
          }
        }
        break;
      }
      case "mcp": {
        if (typeof value !== "object" || value === null)
          throw badRequest("mcp must be an object.");
        for (const [k, v] of Object.entries(value)) {
          if (k === "enabled" || k === "allowWrites")
            next.mcp[k] = bool(v, `mcp.${k}`);
          else
            throw badRequest(
              `mcp.${k} is not a setting (the token has its own endpoint).`,
            );
        }
        break;
      }
      case "celebrations": {
        if (typeof value !== "object" || value === null)
          throw badRequest("celebrations must be an object.");
        for (const [k, v] of Object.entries(value)) {
          if (k === "volume") {
            if (!CELEBRATION_VOLUMES.includes(v as CelebrationVolume))
              throw badRequest(
                "celebrations.volume must be low, medium or high.",
              );
            next.celebrations.volume = v as CelebrationVolume;
          } else if (k === "every") {
            if (
              !Number.isInteger(v) ||
              (v as number) < CELEBRATION_EVERY_MIN ||
              (v as number) > CELEBRATION_EVERY_MAX
            )
              throw badRequest(
                `celebrations.every must be a whole number from ${CELEBRATION_EVERY_MIN} to ${CELEBRATION_EVERY_MAX}.`,
              );
            next.celebrations.every = v as number;
          } else if (k === "enabled" || k === "sound") {
            next.celebrations[k] = bool(v, `celebrations.${k}`);
          } else {
            throw badRequest(`celebrations.${k} is not a setting.`);
          }
        }
        break;
      }
      case "jira": {
        if (typeof value !== "object" || value === null)
          throw badRequest("jira must be an object.");
        for (const [k, v] of Object.entries(value)) {
          if (k === "enabled") {
            next.jira.enabled = bool(v, "jira.enabled");
          } else if (k === "site") {
            // "" clears it; anything else must be an https address.
            const site =
              typeof v !== "string"
                ? null
                : v.trim() === ""
                  ? ""
                  : normalizeJiraSite(v);
            if (site === null)
              throw badRequest(
                "jira.site must be an https address, like https://acme.atlassian.net.",
              );
            next.jira.site = site;
          } else if (k === "email") {
            if (typeof v !== "string")
              throw badRequest("jira.email must be text.");
            const email = v.trim();
            if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
              throw badRequest("jira.email must be an email address.");
            next.jira.email = email;
          } else if (k === "refreshMinutes") {
            if (!JIRA_REFRESH_MINUTES.includes(v as JiraRefreshMinutes))
              throw badRequest(
                `jira.refreshMinutes must be one of ${JIRA_REFRESH_MINUTES.join(", ")}.`,
              );
            next.jira.refreshMinutes = v as JiraRefreshMinutes;
          } else {
            throw badRequest(
              `jira.${k} is not a setting (the API token has its own endpoint).`,
            );
          }
        }
        break;
      }
      case "focus": {
        if (typeof value !== "object" || value === null)
          throw badRequest("focus must be an object.");
        for (const [k, v] of Object.entries(value)) {
          if (k === "defaultMinutes") {
            if (!FOCUS_LENGTHS.includes(v as 25 | 50))
              throw badRequest(
                `focus.defaultMinutes must be one of ${FOCUS_LENGTHS.join(", ")}.`,
              );
            next.focus.defaultMinutes = v as 25 | 50;
          } else {
            throw badRequest(`focus.${k} is not a setting.`);
          }
        }
        break;
      }
      default:
        throw badRequest(`${key} is not a setting.`);
    }
  }
  return next;
}

export function writeSettings(db: SqliteDriver, settings: Settings): void {
  for (const key of KEYS) {
    db.run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, JSON.stringify(settings[key])],
    );
  }
}

/**
 * A database whose Jira site was never set takes it from the Jira links it
 * already has (the site most of them point at), so their chips and the
 * status refresh keep working. A site cleared on purpose ("") stays clear.
 * Returns the site it set, or null.
 */
export function inferJiraSite(db: SqliteDriver): string | null {
  const row = db.get<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'jira'",
  );
  if (row) {
    try {
      const stored = JSON.parse(row.value) as unknown;
      if (typeof stored === "object" && stored !== null && "site" in stored)
        return null;
    } catch {
      // A mangled value reads as the defaults: infer below.
    }
  }
  const counts = new Map<string, number>();
  for (const { url } of db.all<{ url: string }>(
    "SELECT url FROM attachments WHERE kind = 'jira' AND url <> ''",
  )) {
    const site = jiraSiteOf(url);
    if (site) counts.set(site, (counts.get(site) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [site, n] of counts)
    if (!best || n > (counts.get(best) ?? 0)) best = site;
  if (!best) return null;
  const current = readSettings(db);
  writeSettings(db, { ...current, jira: { ...current.jira, site: best } });
  return best;
}
