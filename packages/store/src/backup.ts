/**
 * Full JSON backup: export every table as domain records, and restore one by
 * replacing everything (in one transaction, so a bad file changes nothing).
 */
import {
  insertUnlock,
  listCompletions,
  listUnlocks,
  logCompletion,
} from "./achievements";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  checkBackup,
  type BackupData,
  type BackupFile,
  type SettingsPatch,
} from "@taskbook/contracts";
import {
  checkStageDates,
  CHECKLIST_LIMITS,
  cleanChecklistText,
  findBlockerCycle,
  parseChecklistItems,
  parseTalkingPointText,
  type BlockerEdge,
  normalizeRecurrence,
  validateRecurrence,
  type TalkingPoint,
} from "@taskbook/core";
import { badRequest, type Tx } from "./context";
import { endedFocusSessions, restoreFocusSessions } from "./focus";
import type { SqliteDriver, SqlValue } from "./driver";
import {
  ATTACHMENT_INSERT,
  PROJECT_INSERT,
  STAGE_INSERT,
  TASK_INSERT,
  attachmentFromRow,
  attachmentParams,
  CHECKLIST_INSERT,
  TALKING_POINT_INSERT,
  checklistFromRow,
  checklistParams,
  commentFromRow,
  historyFromRow,
  notificationFromRow,
  personFromRow,
  projectFromRow,
  projectParams,
  stageFromRow,
  stageParams,
  taskFromRow,
  taskParams,
  talkingPointFromRow,
  talkingPointParams,
  templateFromRow,
  toJson,
} from "./rows";
import { blockerLinks } from "./reads";
import { SCHEMA_VERSION } from "./schema";
import { dedupeKey } from "./notifications";
import { applySettingsPatch, readSettings, writeSettings } from "./settings";

type Row = Record<string, SqlValue>;

/** A backup's `deletedAt` as an ISO instant, or `fallback` when it is not one. */
function trashedAt(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value))
    return fallback;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? fallback : new Date(ms).toISOString();
}

export function exportBackup(
  db: SqliteDriver,
  appVersion: string,
  nowIso: string,
): BackupFile {
  const all = (sql: string) => db.all<Row>(sql);
  const data: BackupData = {
    projects: all("SELECT * FROM projects ORDER BY sort_order, created_at").map(
      projectFromRow,
    ),
    stages: all("SELECT * FROM stages ORDER BY project_id, sort_order").map(
      stageFromRow,
    ),
    // Parents before subtasks, so a restore never inserts a dangling parent_id.
    // Tasks in the trash carry when they went there.
    tasks: all(
      "SELECT * FROM tasks ORDER BY parent_id IS NOT NULL, created_at, id",
    ).map((r) =>
      r.deleted_at === null || r.deleted_at === undefined
        ? taskFromRow(r)
        : { ...taskFromRow(r), deletedAt: String(r.deleted_at) },
    ),
    people: all("SELECT * FROM people ORDER BY created_at, id").map(
      personFromRow,
    ),
    taskPeople: all(
      "SELECT task_id, person_id FROM task_people ORDER BY task_id, position",
    ).map((r) => ({
      taskId: String(r.task_id),
      personId: String(r.person_id),
    })),
    attachments: all("SELECT * FROM attachments ORDER BY created_at, id").map(
      attachmentFromRow,
    ),
    taskBlockers: blockerLinks(db),
    comments: all("SELECT * FROM comments ORDER BY created_at, id").map(
      commentFromRow,
    ),
    history: all("SELECT * FROM history ORDER BY seq").map(historyFromRow),
    templates: all("SELECT * FROM templates ORDER BY created_at, id").map(
      templateFromRow,
    ),
    checklists: all("SELECT * FROM checklists ORDER BY created_at, id").map(
      checklistFromRow,
    ),
    talkingPoints: all(
      "SELECT * FROM talking_points ORDER BY person_id, done, sort_order, created_at, id",
    ).map(talkingPointFromRow),
    notifications: all("SELECT * FROM notifications ORDER BY fire_at, id").map(
      notificationFromRow,
    ),
    settings: readSettings(db),
    achievements: listUnlocks(db),
    completions: listCompletions(db),
    focusSessions: endedFocusSessions(db),
  };
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: nowIso,
    appVersion,
    schemaVersion: SCHEMA_VERSION,
    data,
  };
}

const TABLES = [
  "focus_sessions",
  "talking_points",
  "history",
  "notifications",
  "comments",
  "attachments",
  "task_blockers",
  "task_people",
  "tasks",
  "stages",
  "people",
  "templates",
  "projects",
  "settings",
];

/** Replace all data with the backup's. Returns row counts per table. */
export function restoreBackup(tx: Tx, file: unknown): Record<string, number> {
  const problem = checkBackup(file);
  if (problem) throw badRequest(problem);
  const d = (file as BackupFile).data;
  if (d.projects.filter((p) => p.isInbox).length !== 1) {
    throw badRequest("Backup must contain exactly one Inbox project.");
  }
  const db = tx.db;
  const currentMcp = readSettings(db).mcp;
  // A backup from before 1:1 talking points has none: keep the ones here
  // (put back below, for the people the backup restores).
  const currentPoints = d.talkingPoints
    ? null
    : db.all<Row>("SELECT * FROM talking_points").map(talkingPointFromRow);
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  writeSettings(db, { ...readSettings(db), mcp: currentMcp });
  db.run("DELETE FROM sqlite_sequence WHERE name = 'history'");

  const kept: BlockerEdge[] = [];
  let focusKept = 0;
  let checklistCount: number | null = null;
  let pointCount = 0;
  try {
    for (const p of d.projects) db.run(PROJECT_INSERT, projectParams(p));
    for (const s of d.stages) {
      // Older backups have no stage dates; a malformed pair is dropped
      // rather than failing the whole restore.
      const start = s.startDate ?? null;
      const end = s.endDate ?? null;
      const dates = checkStageDates(start, end)
        ? { startDate: null, endDate: null }
        : { startDate: start, endDate: end };
      db.run(STAGE_INSERT, stageParams({ ...s, ...dates }, tx.nowIso));
    }
    for (const p of d.people) {
      db.run(
        "INSERT INTO people (id, name, handle, slack_handle, email, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
          p.id,
          p.name,
          p.handle,
          p.slackHandle,
          p.email,
          p.note,
          p.createdAt,
          p.updatedAt,
        ],
      );
    }
    // A backup from before "waiting on" has neither field: a waiting task
    // counts from its last change. A person the backup lacks is dropped, and
    // so is a repeat rule this build cannot read (a newer kind, a hand-edited
    // file): the task is kept, not repeating.
    const peopleIds = new Set(d.people.map((p) => p.id));
    const tasks = [...d.tasks]
      .sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId))
      .map((t) => {
        const waiting = t.status === "waiting";
        return {
          ...t,
          waitingOn:
            waiting && t.waitingOn && peopleIds.has(t.waitingOn)
              ? t.waitingOn
              : null,
          waitingSince: waiting ? (t.waitingSince ?? t.updatedAt) : null,
          recurrence:
            t.recurrence && !validateRecurrence(t.recurrence)
              ? normalizeRecurrence(t.recurrence)
              : null,
        };
      });
    for (const t of tasks) {
      db.run(TASK_INSERT, taskParams(t));
      // In the trash: an instant that does not read as one counts from now,
      // so the task still goes for good 30 days on.
      if (
        t.deletedAt !== undefined &&
        t.deletedAt !== null &&
        t.deletedAt !== ""
      )
        db.run("UPDATE tasks SET deleted_at = ? WHERE id = ?", [
          trashedAt(t.deletedAt, tx.nowIso),
          t.id,
        ]);
    }
    d.taskPeople.forEach((tp, i) => {
      db.run(
        "INSERT INTO task_people (task_id, person_id, position) VALUES (?, ?, ?)",
        [tp.taskId, tp.personId, i],
      );
    });
    for (const a of d.attachments)
      db.run(ATTACHMENT_INSERT, attachmentParams(a));
    // An older backup has no links. One to a task the backup lacks, to
    // itself, again, or closing a loop (a hand-edited file) is dropped.
    const taskIds = new Set(d.tasks.map((t) => t.id));
    for (const l of d.taskBlockers ?? []) {
      if (typeof l !== "object" || l === null) continue;
      const { taskId, blockedById } = l;
      if (!taskIds.has(taskId) || !taskIds.has(blockedById)) continue;
      if (
        kept.some((k) => k.taskId === taskId && k.blockedById === blockedById)
      )
        continue;
      if (findBlockerCycle(kept, taskId, blockedById)) continue;
      db.run(
        "INSERT INTO task_blockers (task_id, blocked_by_id, created_at) VALUES (?, ?, ?)",
        [
          taskId,
          blockedById,
          typeof l.createdAt === "string" ? l.createdAt : tx.nowIso,
        ],
      );
      kept.push({ taskId, blockedById });
    }
    focusKept = restoreFocusSessions(db, d.focusSessions ?? [], taskIds);
    for (const c of d.comments) {
      db.run(
        "INSERT INTO comments (id, task_id, text, actor, created_at) VALUES (?, ?, ?, ?, ?)",
        [c.id, c.taskId, c.text, c.actor, c.createdAt],
      );
    }
    for (const t of d.templates) {
      db.run(
        "INSERT INTO templates (id, name, description, kind, stages_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
          t.id,
          t.name,
          t.description,
          t.kind,
          JSON.stringify(t.stages),
          t.createdAt,
          t.updatedAt,
        ],
      );
    }
    // A backup from before checklists has none: keep the ones here. One
    // without a name or with a malformed item list is dropped; one without
    // an id gets a new one, a repeated id is dropped.
    if (d.checklists) {
      db.run("DELETE FROM checklists");
      const ids = new Set<string>();
      for (const c of d.checklists) {
        if (typeof c !== "object" || c === null) continue;
        const items = parseChecklistItems(c.items);
        const name =
          typeof c.name === "string"
            ? cleanChecklistText(c.name).slice(0, CHECKLIST_LIMITS.name)
            : "";
        if ("error" in items || !name) continue;
        const id = typeof c.id === "string" && c.id ? c.id : tx.newId();
        if (ids.has(id)) continue;
        ids.add(id);
        db.run(
          CHECKLIST_INSERT,
          checklistParams({
            id,
            name,
            items: items.items,
            createdAt:
              typeof c.createdAt === "string" ? c.createdAt : tx.nowIso,
            updatedAt:
              typeof c.updatedAt === "string" ? c.updatedAt : tx.nowIso,
          }),
        );
      }
      checklistCount = ids.size;
    }
    pointCount = restoreTalkingPoints(
      tx,
      d.talkingPoints ?? currentPoints ?? [],
      new Set(d.people.map((p) => p.id)),
      taskIds,
    );
    for (const n of d.notifications) {
      db.run(
        "INSERT INTO notifications (id, task_id, kind, title, body, fire_at, delivered_at, read_at, created_at, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          n.id,
          n.taskId,
          n.kind,
          n.title,
          n.body,
          n.fireAt,
          n.deliveredAt,
          n.readAt,
          n.createdAt,
          dedupeKey(n),
        ],
      );
    }
    for (const h of [...d.history].sort((a, b) => a.seq - b.seq)) {
      db.run(
        "INSERT INTO history (id, at, actor, kind, entity, entity_id, project_id, task_id, summary, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          h.id,
          h.at,
          h.actor,
          h.kind,
          h.entity,
          h.entityId,
          h.projectId,
          h.taskId,
          h.summary,
          toJson(h.before),
          toJson(h.after),
        ],
      );
    }
    // Settings go through the same validation as a PATCH, one value at a
    // time (a group key by key), so a bad or unknown value does not take the
    // rest of its group with it. Values that don't pass read their defaults:
    // the settings table was emptied above. The MCP switches belong to this
    // Mac, not to the backup, so they are kept as they are.
    if (d.settings && typeof d.settings === "object") {
      let next = readSettings(db);
      for (const [key, value] of Object.entries(d.settings)) {
        if (key === "mcp") continue;
        const parts =
          typeof value === "object" && value !== null && !Array.isArray(value)
            ? Object.entries(value).map(([k, v]) => ({ [key]: { [k]: v } }))
            : [{ [key]: value }];
        for (const part of parts) {
          try {
            next = applySettingsPatch(next, part as SettingsPatch);
          } catch {
            // Skip an invalid or unknown setting.
          }
        }
      }
      writeSettings(db, next);
    }
    // Badges and the completion log are not replaced but added to: a
    // restore never takes back what was earned.
    for (const c of d.completions ?? []) logCompletion(db, c);
    for (const u of d.achievements ?? []) insertUnlock(db, u);
  } catch (err) {
    throw badRequest(`Backup could not be restored: ${(err as Error).message}`);
  }

  const counts: Record<string, number> = {
    projects: d.projects.length,
    stages: d.stages.length,
    tasks: d.tasks.length,
    people: d.people.length,
    attachments: d.attachments.length,
    taskBlockers: kept.length,
    focusSessions: focusKept,
    comments: d.comments.length,
    templates: d.templates.length,
    ...(checklistCount === null ? {} : { checklists: checklistCount }),
    ...(d.talkingPoints ? { talkingPoints: pointCount } : {}),
    history: d.history.length,
    notifications: d.notifications.length,
  };
  tx.record({
    kind: "backup_restored",
    entity: "system",
    summary: `Backup from ${(file as BackupFile).exportedAt} restored: ${d.tasks.length} tasks in ${d.projects.length} projects`,
    after: counts,
  });
  for (const e of [
    "projects",
    "tasks",
    "people",
    "templates",
    "checklists",
    "talkingPoints",
    "notifications",
    "settings",
    "achievements",
    "focus",
  ] as const)
    tx.touch(e);
  return counts;
}

/**
 * Insert talking points from a backup (or the ones kept from before). One
 * whose person is not restored, without text, or with a repeated id is
 * dropped; a link to a task that is not restored is cleared. Open points are
 * numbered again per person in their order. Returns how many went in.
 */
function restoreTalkingPoints(
  tx: Tx,
  points: readonly TalkingPoint[],
  peopleIds: Set<string>,
  taskIds: Set<string>,
): number {
  const ids = new Set<string>();
  const kept: TalkingPoint[] = [];
  for (const p of points) {
    if (typeof p !== "object" || p === null) continue;
    if (typeof p.personId !== "string" || !peopleIds.has(p.personId)) continue;
    const text = parseTalkingPointText(p.text);
    if ("error" in text) continue;
    const id = typeof p.id === "string" && p.id ? p.id : tx.newId();
    if (ids.has(id)) continue;
    ids.add(id);
    const done = p.done === true;
    const createdAt = typeof p.createdAt === "string" ? p.createdAt : tx.nowIso;
    kept.push({
      id,
      personId: p.personId,
      text: text.text,
      taskId:
        typeof p.taskId === "string" && taskIds.has(p.taskId) ? p.taskId : null,
      done,
      doneAt: done
        ? typeof p.doneAt === "string"
          ? p.doneAt
          : createdAt
        : null,
      sortOrder: Number(p.sortOrder) || 0,
      createdAt,
      updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : createdAt,
    });
  }
  const next = new Map<string, number>();
  for (const p of [...kept].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const sortOrder = p.done ? 0 : (next.get(p.personId) ?? 0);
    if (!p.done) next.set(p.personId, sortOrder + 1);
    tx.db.run(TALKING_POINT_INSERT, talkingPointParams({ ...p, sortOrder }));
  }
  return kept.length;
}
