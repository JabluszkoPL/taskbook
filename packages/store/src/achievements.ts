/**
 * Achievements in the store: the completion log and the unlocked badges.
 *
 * When a change marks tasks done (by the user or an AI assistant), the
 * store calls {@link recordCompletions} inside the same transaction: each
 * task's first completion goes into `completion_log` (kept forever, unlike
 * history), the facts are gathered, core's rules say which badges they
 * earn, and those go into `achievements`. The change event carries the new
 * unlocks so the page can announce them.
 */
import type {
  AchievementList,
  AchievementView,
  CompletionRecord,
} from "@taskbook/contracts";
import {
  ACHIEVEMENTS,
  achievementProgress,
  EMPTY_STATS,
  newlyUnlocked,
  streaks,
  warsawParts,
  type AchievementStats,
  type AchievementUnlock,
  type CompletionFact,
  type ID,
  type IsoDate,
} from "@taskbook/core";
import type { Tx } from "./context";
import type { SqlValue, SqliteDriver } from "./driver";
import { NOT_SOMEDAY } from "./reads";
import { getMeta, setMeta } from "./schema";

type Row = Record<string, unknown>;

const OPEN = "status NOT IN ('done', 'cancelled')";

function num(db: SqliteDriver, sql: string, params: SqlValue[] = []): number {
  const r = db.get<{ n: number | null }>(sql, params);
  return Number(r?.n ?? 0);
}

/** Totals over the completion log, as of `today`. */
export function achievementStats(
  db: SqliteDriver,
  today: IsoDate,
): AchievementStats {
  const days = db
    .all<{ day: string }>("SELECT DISTINCT day FROM completion_log")
    .map((r) => r.day);
  if (days.length === 0) return { ...EMPTY_STATS };
  const s = streaks(days, today);
  return {
    total: num(db, "SELECT COUNT(*) AS n FROM completion_log"),
    today: num(db, "SELECT COUNT(*) AS n FROM completion_log WHERE day = ?", [
      today,
    ]),
    projectsToday: num(
      db,
      "SELECT COUNT(DISTINCT project_id) AS n FROM completion_log WHERE day = ?",
      [today],
    ),
    currentStreak: s.current,
    bestStreak: s.best,
    bestDay: num(
      db,
      "SELECT MAX(c) AS n FROM (SELECT COUNT(*) AS c FROM completion_log GROUP BY day)",
    ),
    recurring: num(db, "SELECT SUM(recurring) AS n FROM completion_log"),
    byAssistant: num(
      db,
      "SELECT COUNT(*) AS n FROM completion_log WHERE actor = 'mcp'",
    ),
  };
}

export function listUnlocks(db: SqliteDriver): AchievementUnlock[] {
  return db
    .all<Row>("SELECT * FROM achievements ORDER BY unlocked_at, id")
    .map((r) => ({
      id: String(r.id),
      unlockedAt: String(r.unlocked_at),
      taskId: (r.task_id as string | null) ?? null,
    }));
}

export function listCompletions(db: SqliteDriver): CompletionRecord[] {
  return db
    .all<Row>("SELECT * FROM completion_log ORDER BY at, task_id")
    .map((r) => ({
      taskId: String(r.task_id),
      at: String(r.at),
      projectId: (r.project_id as string | null) ?? null,
      actor: String(r.actor) as CompletionRecord["actor"],
      recurring: Number(r.recurring) === 1,
    }));
}

/** Add one task's first completion; false when it was already counted. */
export function logCompletion(db: SqliteDriver, c: CompletionRecord): boolean {
  const { date, time } = warsawParts(new Date(c.at));
  const [h, m] = time.split(":").map(Number);
  if (db.get("SELECT 1 FROM completion_log WHERE task_id = ?", [c.taskId]))
    return false;
  db.run(
    "INSERT INTO completion_log (task_id, at, day, minutes, project_id, actor, recurring) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [
      c.taskId,
      c.at,
      date,
      h! * 60 + m!,
      c.projectId,
      c.actor,
      c.recurring ? 1 : 0,
    ],
  );
  return true;
}

export function insertUnlock(db: SqliteDriver, u: AchievementUnlock): void {
  db.run(
    "INSERT OR IGNORE INTO achievements (id, unlocked_at, task_id) VALUES (?, ?, ?)",
    [u.id, u.unlockedAt, u.taskId],
  );
}

/**
 * Log the first completion of each task in `ids` that is done, and unlock
 * what that earns. Returns the new unlocks (empty when none).
 */
export function recordCompletions(
  tx: Tx,
  ids: ReadonlySet<ID>,
): AchievementUnlock[] {
  const actor = tx.actor;
  if (actor !== "user" && actor !== "mcp") return [];
  const { db } = tx;
  const completions: CompletionFact[] = [];
  const stages = new Set<ID>();
  for (const id of ids) {
    const t = db.get<Row>("SELECT * FROM tasks WHERE id = ?", [id]);
    if (!t || t.status !== "done") continue;
    const fact: CompletionFact = {
      taskId: id,
      at: String(t.completed_at ?? tx.nowIso),
      actor,
      createdAt: String(t.created_at),
      dueDate: String(t.due_date ?? tx.today),
      projectId: String(t.project_id),
      recurring: t.recurrence !== null && t.recurrence !== "",
      people: num(
        db,
        "SELECT COUNT(*) AS n FROM task_people WHERE task_id = ?",
        [id],
      ),
      subtasks: num(
        db,
        "SELECT COUNT(*) AS n FROM tasks WHERE parent_id = ? AND deleted_at IS NULL",
        [id],
      ),
      subtasksDone: num(
        db,
        "SELECT COUNT(*) AS n FROM tasks WHERE parent_id = ? AND status = 'done' AND deleted_at IS NULL",
        [id],
      ),
    };
    const fresh = logCompletion(db, {
      taskId: id,
      at: fact.at,
      projectId: fact.projectId,
      actor,
      recurring: fact.recurring,
    });
    if (!fresh) continue;
    completions.push(fact);
    if (t.stage_id) stages.add(String(t.stage_id));
  }
  if (completions.length === 0) return [];

  const stageCleared = [...stages].some((stageId) => {
    const r = db.get<{ total: number; open: number | null }>(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN ${OPEN} THEN 1 ELSE 0 END) AS open
         FROM tasks WHERE stage_id = ? AND parent_id IS NULL AND deleted_at IS NULL`,
      [stageId],
    );
    return Number(r?.total ?? 0) >= 5 && Number(r?.open ?? 0) === 0;
  });
  const inbox = db.get<{ id: string }>(
    "SELECT id FROM projects WHERE is_inbox = 1",
  );
  const inboxEmptied =
    !!inbox &&
    completions.some((c) => c.projectId === inbox.id) &&
    num(
      db,
      `SELECT COUNT(*) AS n FROM tasks WHERE project_id = ? AND ${OPEN} AND deleted_at IS NULL`,
      [inbox.id],
    ) === 0;
  // Tasks parked in Someday are never due, so they never block it.
  const agendaCleared =
    num(
      db,
      `SELECT COUNT(*) AS n FROM tasks WHERE ${OPEN} AND deleted_at IS NULL AND ${NOT_SOMEDAY} AND due_date <= ?`,
      [tx.today],
    ) === 0;
  const todayMinutes = db
    .all<{ minutes: number }>(
      "SELECT minutes FROM completion_log WHERE day = ?",
      [tx.today],
    )
    .map((r) => Number(r.minutes));

  const have = new Set(
    db.all<{ id: string }>("SELECT id FROM achievements").map((r) => r.id),
  );
  const earned = newlyUnlocked(
    {
      today: tx.today,
      completions,
      stats: achievementStats(db, tx.today),
      stageCleared,
      inboxEmptied,
      agendaCleared,
      todayMinutes,
    },
    have,
  );
  const taskId = completions.length === 1 ? completions[0]!.taskId : null;
  const unlocks = earned.map((a) => ({
    id: a.id,
    unlockedAt: tx.nowIso,
    taskId,
  }));
  for (const u of unlocks) insertUnlock(db, u);
  if (unlocks.length) tx.touch("achievements");
  return unlocks;
}

const BACKFILLED = "completion_log_backfilled";

/**
 * Once, after the achievements migration: count the completions history
 * still remembers (its last 14 days), so streaks and totals do not start
 * from nothing. Unlocks only come with the next completion.
 */
export function backfillCompletionLog(db: SqliteDriver): void {
  if (getMeta(db, BACKFILLED) !== null) return;
  db.transaction(() => {
    const rows = db.all<Row>(
      `SELECT h.task_id, MIN(h.at) AS at, h.actor, t.project_id, t.recurrence
         FROM history h LEFT JOIN tasks t ON t.id = h.task_id
        WHERE h.kind = 'task_completed' AND h.actor IN ('user', 'mcp')
          AND h.task_id IS NOT NULL
        GROUP BY h.task_id`,
    );
    for (const r of rows) {
      logCompletion(db, {
        taskId: String(r.task_id),
        at: String(r.at),
        projectId: (r.project_id as string | null) ?? null,
        actor: r.actor === "mcp" ? "mcp" : "user",
        recurring: r.recurrence !== null && r.recurrence !== undefined,
      });
    }
    setMeta(db, BACKFILLED, new Date().toISOString());
  });
}

/** Every badge with its state, for the Achievements page. */
export function achievementList(
  db: SqliteDriver,
  today: IsoDate,
): AchievementList {
  const stats = achievementStats(db, today);
  const unlocked = new Map(listUnlocks(db).map((u) => [u.id, u]));
  const achievements: AchievementView[] = ACHIEVEMENTS.map((a) => {
    const u = unlocked.get(a.id);
    const hidden = !!a.secret && !u;
    return {
      id: a.id,
      title: hidden ? "???" : a.title,
      description: hidden ? "A secret. Keep finishing tasks." : a.description,
      emoji: hidden ? "❔" : a.emoji,
      category: a.category,
      secret: !!a.secret,
      unlockedAt: u?.unlockedAt ?? null,
      progress: u || hidden ? null : achievementProgress(a, stats),
    };
  });
  return { achievements, stats };
}
