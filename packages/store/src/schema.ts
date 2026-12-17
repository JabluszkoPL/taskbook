/**
 * Schema and migrations.
 *
 * Migrations are append-only and driven by SQLite's `user_version`. Never
 * edit a shipped migration: a database created by an older build replays
 * exactly these statements in order. Add a new entry instead.
 *
 * Conventions: ids are TEXT, calendar dates `YYYY-MM-DD` TEXT, instants ISO
 * TEXT, booleans INTEGER 0/1, nested values (recurrence, template stages,
 * history before/after) JSON TEXT.
 */
import type { SqliteDriver } from "./driver";

export interface Migration {
  version: number;
  name: string;
  up: string;
}

const V1 = `
CREATE TABLE meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE projects (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  color       TEXT NOT NULL DEFAULT '',
  emoji       TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'active',
  is_inbox    INTEGER NOT NULL DEFAULT 0,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_projects_one_inbox ON projects(is_inbox) WHERE is_inbox = 1;

CREATE TABLE stages (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_stages_project ON stages(project_id);

CREATE TABLE tasks (
  id                 TEXT PRIMARY KEY,
  project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stage_id           TEXT REFERENCES stages(id) ON DELETE SET NULL,
  parent_id          TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  title              TEXT NOT NULL,
  notes              TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'todo',
  due_date           TEXT,
  due_time           TEXT,
  reminder_at        TEXT,
  recurrence         TEXT,
  next_occurrence_id TEXT,
  sort_order         INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  completed_at       TEXT
);
CREATE INDEX idx_tasks_project ON tasks(project_id);
CREATE INDEX idx_tasks_stage ON tasks(stage_id);
CREATE INDEX idx_tasks_parent ON tasks(parent_id);
CREATE INDEX idx_tasks_due ON tasks(due_date);

CREATE TABLE people (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  handle       TEXT NOT NULL UNIQUE,
  slack_handle TEXT NOT NULL DEFAULT '',
  email        TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE task_people (
  task_id   TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id, person_id)
);
CREATE INDEX idx_task_people_person ON task_people(person_id);

CREATE TABLE attachments (
  id         TEXT PRIMARY KEY,
  task_id    TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  url        TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL DEFAULT '',
  channel    TEXT NOT NULL DEFAULT '',
  author     TEXT NOT NULL DEFAULT '',
  quote      TEXT NOT NULL DEFAULT '',
  key        TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  CHECK ((task_id IS NULL) <> (project_id IS NULL))
);
CREATE INDEX idx_attachments_task ON attachments(task_id);
CREATE INDEX idx_attachments_project ON attachments(project_id);

CREATE TABLE comments (
  id         TEXT PRIMARY KEY,
  task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  actor      TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_comments_task ON comments(task_id);

-- Append-only. No foreign keys: history outlives what it describes.
CREATE TABLE history (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT NOT NULL UNIQUE,
  at          TEXT NOT NULL,
  actor       TEXT NOT NULL,
  kind        TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   TEXT,
  project_id  TEXT,
  task_id     TEXT,
  summary     TEXT NOT NULL,
  before_json TEXT,
  after_json  TEXT
);
CREATE INDEX idx_history_project ON history(project_id, seq);
CREATE INDEX idx_history_task ON history(task_id, seq);
CREATE INDEX idx_history_at ON history(at);

CREATE TABLE templates (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL,
  stages_json TEXT NOT NULL DEFAULT '[]',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- One row per notification that fired or will fire. dedupe_key makes a
-- restart (or two ticks) unable to create the same notification twice.
CREATE TABLE notifications (
  id           TEXT PRIMARY KEY,
  task_id      TEXT,
  kind         TEXT NOT NULL,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL DEFAULT '',
  fire_at      TEXT NOT NULL,
  delivered_at TEXT,
  read_at      TEXT,
  created_at   TEXT NOT NULL,
  dedupe_key   TEXT NOT NULL UNIQUE
);
CREATE INDEX idx_notifications_fire ON notifications(fire_at);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/**
 * When a task's due moment and reminder were last set, so the scheduler can
 * skip a moment that had already passed then - without an unrelated edit
 * (notes, title) cancelling a notification. Older rows count from creation.
 */
const V2 = `
ALTER TABLE tasks ADD COLUMN due_changed_at TEXT;
ALTER TABLE tasks ADD COLUMN reminder_changed_at TEXT;
UPDATE tasks SET due_changed_at = created_at, reminder_changed_at = created_at;
`;

/** Text prepared ahead to copy from the task's row (Task.draft). */
const V3 = `
ALTER TABLE tasks ADD COLUMN draft TEXT NOT NULL DEFAULT '';
`;

/**
 * A Jira attachment's ticket status, set from outside (an LLM over MCP, or by
 * hand): free text such as "In Progress", and when it was last set.
 */
const V4 = `
ALTER TABLE attachments ADD COLUMN status TEXT NOT NULL DEFAULT '';
ALTER TABLE attachments ADD COLUMN status_updated_at TEXT;
`;

/**
 * Achievements: every task's first completion by the user or an AI assistant
 * (kept forever, unlike history), and the badges unlocked from them.
 */
const V5 = `
CREATE TABLE completion_log (
  task_id    TEXT PRIMARY KEY,
  at         TEXT NOT NULL,
  day        TEXT NOT NULL,
  minutes    INTEGER NOT NULL,
  project_id TEXT,
  actor      TEXT NOT NULL,
  recurring  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_completion_log_day ON completion_log(day);

CREATE TABLE achievements (
  id          TEXT PRIMARY KEY,
  unlocked_at TEXT NOT NULL,
  task_id     TEXT
);
`;

/**
 * Who a waiting task waits on (Task.waitingOn) and since when. Deleting the
 * person clears it. Tasks already waiting count from their last change.
 */
const V6 = `
ALTER TABLE tasks ADD COLUMN waiting_on TEXT REFERENCES people(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN waiting_since TEXT;
UPDATE tasks SET waiting_since = updated_at WHERE status = 'waiting';
CREATE INDEX idx_tasks_waiting_on ON tasks(waiting_on);
`;

/**
 * When a stage is planned to run (Stage.startDate / endDate), inclusive
 * `YYYY-MM-DD` days; NULL = not set. Without them the timeline derives a
 * span from the stage's tasks.
 */
const V7 = `
ALTER TABLE stages ADD COLUMN start_date TEXT;
ALTER TABLE stages ADD COLUMN end_date TEXT;
`;

/**
 * "Blocked by" links between tasks: `task_id` waits for `blocked_by_id`.
 * Either task going deletes the link. Loops are refused by the store.
 */
const V8 = `
CREATE TABLE task_blockers (
  task_id       TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  blocked_by_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (task_id, blocked_by_id),
  CHECK (task_id <> blocked_by_id)
);
CREATE INDEX idx_task_blockers_blocked_by ON task_blockers(blocked_by_id);
`;

/**
 * Trash (soft delete): when a task was moved to the trash, NULL while it is
 * live. Trashed tasks are left out of every list and count; the host deletes
 * them for good 30 days later.
 */
const V_TRASH = `
ALTER TABLE tasks ADD COLUMN deleted_at TEXT;
CREATE INDEX idx_tasks_deleted ON tasks(deleted_at);
`;

/** The priority star (Task.starred). */
const V_STARRED = `
ALTER TABLE tasks ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
`;

/**
 * "Jira done - complete?": on a task's Jira link, the done-like status for
 * which Taskbook suggested completing the task ("" = no suggestion: none
 * made, dismissed, the status changed since, or the task was closed).
 */
const V_JIRA_DONE = `
ALTER TABLE attachments ADD COLUMN done_suggested_for TEXT NOT NULL DEFAULT '';
`;

/**
 * Focus sessions on tasks. The one with no `ended_at` is the active session
 * (at most one: the partial unique index); `seconds` holds what was focused
 * before its running stretch (`resumed_at`), and the total once ended.
 * `prompt` marks a session whose time ran out and that the window still
 * asks about. Deleting the task deletes its sessions.
 */
const V_FOCUS = `
CREATE TABLE focus_sessions (
  id              TEXT PRIMARY KEY,
  task_id         TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  started_at      TEXT NOT NULL,
  ended_at        TEXT,
  seconds         INTEGER NOT NULL DEFAULT 0,
  planned_minutes INTEGER NOT NULL,
  resumed_at      TEXT,
  paused_at       TEXT,
  completed       INTEGER NOT NULL DEFAULT 0,
  prompt          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_focus_sessions_task ON focus_sessions(task_id);
CREATE UNIQUE INDEX idx_focus_sessions_active ON focus_sessions((ended_at IS NULL)) WHERE ended_at IS NULL;
`;

/**
 * Checklists: reusable lists of subtasks (Checklist). Items are a JSON list
 * of { title, notes? }.
 */
const V_CHECKLISTS = `
CREATE TABLE checklists (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  items_json  TEXT NOT NULL DEFAULT '[]',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
`;

/**
 * 1:1 talking points (TalkingPoint): what to raise with a person, optionally
 * linked to a task. They go with their person; a deleted task only unlinks.
 */
const V_TALKING_POINTS = `
CREATE TABLE talking_points (
  id          TEXT PRIMARY KEY,
  person_id   TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  task_id     TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  done        INTEGER NOT NULL DEFAULT 0,
  done_at     TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX idx_talking_points_person ON talking_points(person_id, done, sort_order);
CREATE INDEX idx_talking_points_task ON talking_points(task_id);
`;

/**
 * Someday / Maybe (Task.someday): a parked task keeps its due date but is
 * left out of what is due. 0/1.
 */
const V_SOMEDAY = `
ALTER TABLE tasks ADD COLUMN someday INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_tasks_someday ON tasks(someday) WHERE someday = 1;
`;

export const MIGRATIONS: Migration[] = [
  { version: 1, name: "initial", up: V1 },
  { version: 2, name: "due and reminder change times", up: V2 },
  { version: 3, name: "task drafts", up: V3 },
  { version: 4, name: "jira attachment status", up: V4 },
  { version: 5, name: "achievements", up: V5 },
  { version: 6, name: "waiting on a person", up: V6 },
  { version: 7, name: "stage dates", up: V7 },
  { version: 8, name: "task blockers", up: V8 },
  { version: 9, name: "task trash", up: V_TRASH },
  { version: 10, name: "task star", up: V_STARRED },
  { version: 11, name: "jira done suggestion", up: V_JIRA_DONE },
  { version: 12, name: "focus sessions", up: V_FOCUS },
  { version: 13, name: "checklists", up: V_CHECKLISTS },
  { version: 14, name: "talking points", up: V_TALKING_POINTS },
  { version: 15, name: "someday", up: V_SOMEDAY },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** Bring the database up to {@link SCHEMA_VERSION}. Returns the version. */
export function migrate(
  db: SqliteDriver,
  migrations: readonly Migration[] = MIGRATIONS,
): number {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  const row = db.get<{ user_version: number }>("PRAGMA user_version;");
  let current = Number(row?.user_version ?? 0);
  const latest = migrations[migrations.length - 1]?.version ?? 0;
  if (current > latest) {
    throw new Error(
      `This database was written by a newer Taskbook (schema ${current}, this build knows ${latest}).`,
    );
  }
  for (const m of migrations) {
    if (m.version <= current) continue;
    db.transaction(() => {
      db.exec(m.up);
      // PRAGMA can't be parameterised, and m.version is a literal from this file.
      db.exec(`PRAGMA user_version = ${Number(m.version)};`);
    });
    current = m.version;
  }
  return current;
}

export function getMeta(db: SqliteDriver, key: string): string | null {
  const row = db.get<{ v: string }>("SELECT v FROM meta WHERE k = ?", [key]);
  return row?.v ?? null;
}

export function setMeta(db: SqliteDriver, key: string, value: string): void {
  db.run(
    "INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
    [key, value],
  );
}
