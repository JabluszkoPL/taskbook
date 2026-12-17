/**
 * Reads: plain functions of the database. The store and the mutations share
 * them (a mutation reads through the same connection, inside its
 * transaction).
 */
import type {
  AgendaView,
  HistoryPage,
  PersonDetail,
  PersonView,
  PreviousOccurrence,
  ProjectView,
  SearchResults,
  TaskDetail,
  TaskView,
  TemplateSummary,
  TimelineStage,
  TimelineView,
} from "@taskbook/contracts";
import {
  addDays,
  buildAgenda,
  compareByDue,
  countBlueprints,
  currentStageId,
  isIsoDate,
  jiraAllDone,
  jiraDoneSuggested,
  jiraProjectOf,
  matchesFilter,
  normName,
  projectHealth,
  projectReadiness,
  sortTasks,
  spanOverlaps,
  stageSpan,
  warsawToInstant,
  type Attachment,
  type DateRange,
  type HealthTaskSince,
  type ID,
  idPrefix,
  idStartsWith,
  type IsoDate,
  type Person,
  type Project,
  type ProjectHealth,
  type ReadinessTask,
  type ReadinessTaskRef,
  type Stage,
  type StageReadiness,
  type StageSpan,
  type BlockerEdge,
  type BlockerLink,
  type Task,
  type TaskFilter,
  type TaskRef,
  type TaskStatus,
  type TaskSort,
  type Template,
} from "@taskbook/core";
import { notFound } from "./context";
import type { SqliteDriver, SqlValue } from "./driver";
import {
  attachmentFromRow,
  commentFromRow,
  historyFromRow,
  personFromRow,
  projectFromRow,
  stageFromRow,
  taskFromRow,
  templateFromRow,
} from "./rows";

type Row = Record<string, SqlValue>;

const OPEN = "('todo','doing','waiting')";

/**
 * Live tasks only: a task in the trash (`deleted_at` set) is left out of
 * every list, count and lookup except the trash's own (see ./trash).
 */
export const LIVE = "deleted_at IS NULL";

/**
 * SQL over `tasks` (no alias): the task is not parked in Someday. Every read
 * about what is due (agenda, project counts and next deadline, stage spans,
 * notifications, catching up repeats) adds it; see core's someday.ts.
 */
export const NOT_SOMEDAY = "someday = 0";
/** SQL over `tasks`: the task is parked in Someday. */
export const IS_SOMEDAY = "someday = 1";

/* -------------------------------- projects -------------------------------- */

/**
 * Jira attachments, on tasks and projects, oldest first. By default only
 * those on open tasks (todo, doing, waiting) and on projects that are not
 * archived; `key` narrows to one ticket. Never those on tasks in the trash.
 */
export function jiraLinks(
  db: SqliteDriver,
  options: { key?: string; includeClosed?: boolean } = {},
): Attachment[] {
  const open = options.includeClosed
    ? "(t.id IS NULL OR t.deleted_at IS NULL)"
    : `((t.status IN ${OPEN} AND t.deleted_at IS NULL) OR (a.project_id IS NOT NULL AND p.status <> 'archived'))`;
  return db
    .all<Row>(
      `SELECT a.* FROM attachments a
         LEFT JOIN tasks t ON t.id = a.task_id
         LEFT JOIN projects p ON p.id = a.project_id
       WHERE a.kind = 'jira' AND (? IS NULL OR a.key = ?) AND ${open}
       ORDER BY a.created_at, a.id`,
      [options.key ?? null, options.key ?? null],
    )
    .map(attachmentFromRow);
}

export function getProject(db: SqliteDriver, id: ID): Project | null {
  const r = db.get<Row>("SELECT * FROM projects WHERE id = ?", [id]);
  return r ? projectFromRow(r) : null;
}

export function requireProject(db: SqliteDriver, id: ID): Project {
  const p = getProject(db, id);
  if (!p) throw notFound("project", id);
  return p;
}

export function allProjects(db: SqliteDriver): Project[] {
  return db
    .all<Row>(
      "SELECT * FROM projects ORDER BY is_inbox DESC, sort_order, created_at",
    )
    .map(projectFromRow);
}

export function inboxProject(db: SqliteDriver): Project {
  const r = db.get<Row>("SELECT * FROM projects WHERE is_inbox = 1");
  if (!r) throw new Error("The Inbox project is missing.");
  return projectFromRow(r);
}

/**
 * Every project (Inbox first, then sort order) with its stages in order,
 * and nothing derived: two queries, for callers that only resolve or name
 * projects and stages.
 */
export function projectsWithStages(
  db: SqliteDriver,
): (Project & { stages: Stage[] })[] {
  const stages = new Map<ID, Stage[]>();
  for (const r of db.all<Row>(
    "SELECT * FROM stages ORDER BY sort_order, created_at",
  )) {
    const st = stageFromRow(r);
    const list = stages.get(st.projectId);
    if (list) list.push(st);
    else stages.set(st.projectId, [st]);
  }
  return allProjects(db).map((p) => ({ ...p, stages: stages.get(p.id) ?? [] }));
}

export function stagesOf(db: SqliteDriver, projectId: ID): Stage[] {
  return db
    .all<Row>(
      "SELECT * FROM stages WHERE project_id = ? ORDER BY sort_order, created_at",
      [projectId],
    )
    .map(stageFromRow);
}

export function getStage(db: SqliteDriver, id: ID): Stage | null {
  const r = db.get<Row>("SELECT * FROM stages WHERE id = ?", [id]);
  return r ? stageFromRow(r) : null;
}

export function requireStage(db: SqliteDriver, id: ID): Stage {
  const s = getStage(db, id);
  if (!s) throw notFound("stage", id);
  return s;
}

/**
 * The earliest and latest due date of each stage's tasks (open and done,
 * subtasks included; cancelled and Someday ones left out), for the stages
 * of the given projects. The SQL twin of core's taskDateRanges.
 */
export function stageTaskRanges(
  db: SqliteDriver,
  projectIds: ID[],
): Map<ID, DateRange> {
  const out = new Map<ID, DateRange>();
  if (projectIds.length === 0) return out;
  for (const r of db.all<Row>(
    `SELECT stage_id, MIN(due_date) AS min, MAX(due_date) AS max FROM tasks
      WHERE stage_id IS NOT NULL AND due_date IS NOT NULL AND status <> 'cancelled' AND ${LIVE}
        AND ${NOT_SOMEDAY} AND project_id IN (SELECT value FROM json_each(?))
      GROUP BY stage_id`,
    [JSON.stringify(projectIds)],
  )) {
    out.set(String(r.stage_id), { min: String(r.min), max: String(r.max) });
  }
  return out;
}

/**
 * What core's readiness needs, for the given projects, without turning done
 * tasks into objects: the open top-level tasks in a stage, per project, and
 * the number of done top-level tasks per stage (subtasks and cancelled tasks
 * never count; tasks in the trash or open ones parked in Someday neither).
 */
export interface ReadinessInputs {
  open: Map<ID, ReadinessTask[]>;
  done: Map<ID, number>;
}

export function readinessInputs(
  db: SqliteDriver,
  projectIds: ID[],
): ReadinessInputs {
  const open = new Map<ID, ReadinessTask[]>();
  const done = new Map<ID, number>();
  if (projectIds.length === 0) return { open, done };
  const ids = JSON.stringify(projectIds);
  for (const r of db.all<Row>(
    `SELECT id, project_id, stage_id, title, status, due_date FROM tasks
      WHERE stage_id IS NOT NULL AND parent_id IS NULL AND status IN ${OPEN}
        AND ${LIVE} AND ${NOT_SOMEDAY}
        AND project_id IN (SELECT value FROM json_each(?))`,
    [ids],
  )) {
    const pid = String(r.project_id);
    const list = open.get(pid) ?? [];
    list.push({
      id: String(r.id),
      stageId: String(r.stage_id),
      parentId: null,
      title: String(r.title),
      status: String(r.status) as TaskStatus,
      dueDate: String(r.due_date),
    });
    open.set(pid, list);
  }
  for (const r of db.all<Row>(
    `SELECT stage_id, COUNT(*) AS n FROM tasks
      WHERE stage_id IS NOT NULL AND parent_id IS NULL AND status = 'done'
        AND ${LIVE} AND project_id IN (SELECT value FROM json_each(?))
      GROUP BY stage_id`,
    [ids],
  )) {
    done.set(String(r.stage_id), Number(r.n));
  }
  return { open, done };
}

/**
 * What core's project health needs beyond readiness, for the given
 * projects: open overdue tasks, open tasks blocked by an open task (with
 * when the oldest such link was made), waiting tasks (with since when), and
 * the time of the last change (the newest history event not made by the
 * system, so a recurring roll-over or a Jira status refresh does not count).
 * Tasks in the trash and tasks parked in Someday are left out. A few indexed
 * queries, so bootstrap stays cheap.
 */
export interface HealthData {
  overdue: Map<ID, ReadinessTaskRef[]>;
  blocked: Map<ID, HealthTaskSince[]>;
  waiting: Map<ID, HealthTaskSince[]>;
  lastChangeAt: Map<ID, string>;
}

export function healthData(
  db: SqliteDriver,
  projectIds: ID[],
  today: IsoDate,
): HealthData {
  const data: HealthData = {
    overdue: new Map(),
    blocked: new Map(),
    waiting: new Map(),
    lastChangeAt: new Map(),
  };
  if (projectIds.length === 0) return data;
  const ids = JSON.stringify(projectIds);
  const add = <T>(map: Map<ID, T[]>, key: ID, item: T) => {
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  };
  for (const r of db.all<Row>(
    `SELECT id, project_id, title, status, due_date, waiting_since FROM tasks
      WHERE status IN ${OPEN} AND (due_date < ? OR status = 'waiting')
        AND ${LIVE} AND ${NOT_SOMEDAY}
        AND project_id IN (SELECT value FROM json_each(?))`,
    [today, ids],
  )) {
    const pid = String(r.project_id);
    const ref = {
      id: String(r.id),
      title: String(r.title),
      dueDate: String(r.due_date),
    };
    if (ref.dueDate < today) add(data.overdue, pid, ref);
    if (r.status === "waiting")
      add(data.waiting, pid, {
        ...ref,
        since: r.waiting_since === null ? null : String(r.waiting_since),
      });
  }
  for (const r of db.all<Row>(
    `SELECT t.id, t.project_id, t.title, t.due_date, MIN(b.created_at) AS since
       FROM task_blockers b
       JOIN tasks t ON t.id = b.task_id
       JOIN tasks o ON o.id = b.blocked_by_id
      WHERE t.status IN ${OPEN} AND o.status IN ${OPEN}
        AND t.deleted_at IS NULL AND o.deleted_at IS NULL AND t.${NOT_SOMEDAY}
        AND t.project_id IN (SELECT value FROM json_each(?))
      GROUP BY t.id`,
    [ids],
  )) {
    add(data.blocked, String(r.project_id), {
      id: String(r.id),
      title: String(r.title),
      dueDate: String(r.due_date),
      since: String(r.since),
    });
  }
  for (const r of db.all<Row>(
    `SELECT value AS id,
            (SELECT at FROM history
              WHERE project_id = value AND actor <> 'system'
              ORDER BY seq DESC LIMIT 1) AS at
       FROM json_each(?)`,
    [ids],
  )) {
    if (r.at !== null) data.lastChangeAt.set(String(r.id), String(r.at));
  }
  return data;
}

/**
 * An active project's health (core health.ts); null for paused and
 * archived projects and the Inbox. A project without history counts from
 * its creation.
 */
function healthOf(
  p: Project,
  stages: Pick<Stage, "id" | "name" | "endDate">[],
  readiness: StageReadiness[],
  data: HealthData,
  today: IsoDate,
): ProjectHealth | null {
  if (p.isInbox || p.status !== "active") return null;
  return projectHealth(
    {
      stages,
      readiness,
      overdue: data.overdue.get(p.id) ?? [],
      blocked: data.blocked.get(p.id) ?? [],
      waiting: data.waiting.get(p.id) ?? [],
      lastChangeAt: data.lastChangeAt.get(p.id) ?? p.createdAt,
    },
    today,
  );
}

/** The projects health is worked out for: active ones, not the Inbox. */
const healthIds = (projects: Project[]) =>
  projects.filter((p) => !p.isInbox && p.status === "active").map((p) => p.id);

/** Each stage's readiness, in stage order, from spans already worked out. */
function readinessOf(
  projectId: ID,
  stages: { id: ID; startDate: IsoDate | null; endDate: IsoDate | null }[],
  spans: { id: ID; span: TimelineStage["span"] }[],
  inputs: ReadinessInputs,
  today: IsoDate,
): StageReadiness[] {
  return projectReadiness(stages, inputs.open.get(projectId) ?? [], today, {
    spans: new Map(spans.map((s) => [s.id, s.span])),
    doneCounts: inputs.done,
  });
}

/** Each stage with its span (see core timeline.ts), in stage order. */
export function spannedStages(
  stages: Stage[],
  ranges: Map<ID, DateRange>,
): (Stage & { span: StageSpan | null })[] {
  return stages.map((s) => ({ ...s, span: stageSpan(s, ranges.get(s.id)) }));
}

/**
 * One project's stages with their span and readiness (core readiness.ts),
 * in stage order. `inputs` covers the project.
 */
export function stagesWithSpans(
  projectId: ID,
  stages: Stage[],
  ranges: Map<ID, DateRange>,
  inputs: ReadinessInputs,
  today: IsoDate,
): TimelineStage[] {
  const spanned = spannedStages(stages, ranges);
  const readiness = readinessOf(projectId, stages, spanned, inputs, today);
  return spanned.map((s, i) => ({ ...s, readiness: readiness[i]! }));
}

/**
 * Active and paused projects (no Inbox, nothing archived) with their stages'
 * spans. With `from` / `to`, only stages whose span overlaps that range.
 */
export function timeline(
  db: SqliteDriver,
  today: IsoDate,
  query: { from?: IsoDate; to?: IsoDate } = {},
): TimelineView {
  const projects = allProjects(db).filter(
    (p) => !p.isInbox && p.status !== "archived",
  );
  const ids = projects.map((p) => p.id);
  const ranges = stageTaskRanges(db, ids);
  const inputs = readinessInputs(db, ids);
  const health = healthData(db, healthIds(projects), today);
  const stages = new Map<ID, Stage[]>();
  for (const r of db.all<Row>(
    "SELECT * FROM stages WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order, created_at",
    [JSON.stringify(ids)],
  )) {
    const st = stageFromRow(r);
    stages.set(st.projectId, [...(stages.get(st.projectId) ?? []), st]);
  }
  const ranged = query.from !== undefined || query.to !== undefined;
  return {
    today,
    from: query.from ?? null,
    to: query.to ?? null,
    projects: projects.map((p) => {
      const all = stagesWithSpans(
        p.id,
        stages.get(p.id) ?? [],
        ranges,
        inputs,
        today,
      );
      return {
        id: p.id,
        name: p.name,
        emoji: p.emoji,
        color: p.color,
        status: p.status,
        health: healthOf(
          p,
          all,
          all.map((s) => s.readiness),
          health,
          today,
        ),
        currentStageId: currentStageId(all, today),
        stages: ranged
          ? all.filter((s) => spanOverlaps(s.span, query.from, query.to))
          : all,
      };
    }),
  };
}

export function projectViews(
  db: SqliteDriver,
  projects: Project[],
  today: IsoDate,
): ProjectView[] {
  if (projects.length === 0) return [];
  const ids = JSON.stringify(projects.map((p) => p.id));
  const counts = new Map<string, Row>();
  for (const r of db.all<Row>(
    `SELECT project_id,
            COUNT(*) AS total,
            SUM(status IN ${OPEN}) AS open,
            SUM(status IN ${OPEN} AND ${NOT_SOMEDAY} AND due_date < ?) AS overdue,
            SUM(status IN ${OPEN} AND ${NOT_SOMEDAY} AND due_date = ?) AS due_today,
            SUM(status IN ${OPEN} AND ${IS_SOMEDAY}) AS someday,
            SUM(status = 'done') AS done
       FROM tasks WHERE project_id IN (SELECT value FROM json_each(?)) AND ${LIVE}
      GROUP BY project_id`,
    [today, today, ids],
  )) {
    counts.set(String(r.project_id), r);
  }
  const next = new Map<string, Row>();
  for (const r of db.all<Row>(
    `SELECT id, project_id, title, due_date, due_time FROM tasks
      WHERE status IN ${OPEN} AND ${LIVE} AND ${NOT_SOMEDAY} AND due_date >= ? AND project_id IN (SELECT value FROM json_each(?))
      ORDER BY due_date, COALESCE(due_time, '99:99'), sort_order`,
    [today, ids],
  )) {
    const key = String(r.project_id);
    if (!next.has(key)) next.set(key, r);
  }
  const stages = new Map<string, Stage[]>();
  for (const r of db.all<Row>(
    "SELECT * FROM stages WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order, created_at",
    [ids],
  )) {
    const s = stageFromRow(r);
    stages.set(s.projectId, [...(stages.get(s.projectId) ?? []), s]);
  }
  const ranges = stageTaskRanges(
    db,
    projects.map((p) => p.id),
  );
  // Archived projects get no readiness: nothing there is due any more.
  const inputs = readinessInputs(
    db,
    projects.filter((p) => p.status !== "archived").map((p) => p.id),
  );
  const health = healthData(db, healthIds(projects), today);
  const links = new Map<string, ReturnType<typeof attachmentFromRow>[]>();
  for (const r of db.all<Row>(
    "SELECT * FROM attachments WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order, created_at",
    [ids],
  )) {
    const a = attachmentFromRow(r);
    links.set(a.projectId!, [...(links.get(a.projectId!) ?? []), a]);
  }
  return projects.map((p) => {
    const c = counts.get(p.id);
    const nd = next.get(p.id);
    const own = stages.get(p.id) ?? [];
    const spanned = own.map((s) => ({
      id: s.id,
      span: stageSpan(s, ranges.get(s.id)),
    }));
    const readiness =
      p.status === "archived"
        ? []
        : readinessOf(p.id, own, spanned, inputs, today);
    return {
      ...p,
      stages: own,
      links: links.get(p.id) ?? [],
      counts: {
        total: Number(c?.total ?? 0),
        open: Number(c?.open ?? 0),
        overdue: Number(c?.overdue ?? 0),
        dueToday: Number(c?.due_today ?? 0),
        someday: Number(c?.someday ?? 0),
        done: Number(c?.done ?? 0),
      },
      nextDue: nd
        ? {
            taskId: String(nd.id),
            title: String(nd.title),
            dueDate: String(nd.due_date),
            dueTime: nd.due_time === null ? null : String(nd.due_time),
          }
        : null,
      currentStageId: currentStageId(spanned, today),
      readiness,
      health: healthOf(p, own, readiness, health, today),
    };
  });
}

/* --------------------------------- tasks ---------------------------------- */

/** A live task (not in the trash), or null. */
export function getTask(db: SqliteDriver, id: ID): Task | null {
  const r = db.get<Row>(`SELECT * FROM tasks WHERE id = ? AND ${LIVE}`, [id]);
  return r ? taskFromRow(r) : null;
}

/**
 * A task whether live or in the trash, with when it was trashed (null while
 * live). For the trash itself and for naming a trashed task in a message.
 */
export function getTaskAny(
  db: SqliteDriver,
  id: ID,
): { task: Task; deletedAt: string | null } | null {
  const r = db.get<Row>("SELECT * FROM tasks WHERE id = ?", [id]);
  if (!r) return null;
  return {
    task: taskFromRow(r),
    deletedAt: r.deleted_at === null ? null : String(r.deleted_at),
  };
}

/** A task's title for a message; a trashed one says so. */
export function taskTitleAny(db: SqliteDriver, id: ID): string {
  const t = getTaskAny(db, id);
  if (!t) return id;
  return t.deletedAt ? `${t.task.title} (in the trash)` : t.task.title;
}

export function requireTask(db: SqliteDriver, id: ID): Task {
  const t = getTask(db, id);
  if (!t) throw notFound("task", id);
  return t;
}

/**
 * Open tasks parked in Someday, as the Someday view lists them: a subtask
 * parked with its parent counts with the parent, not on its own.
 */
export function somedayCount(db: SqliteDriver): number {
  const r = db.get<Row>(
    `SELECT COUNT(*) AS n FROM tasks t WHERE t.status IN ${OPEN} AND t.${IS_SOMEDAY}
       AND t.deleted_at IS NULL
       AND (t.parent_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM tasks p WHERE p.id = t.parent_id AND p.${IS_SOMEDAY}
           AND p.deleted_at IS NULL))`,
  );
  return Number(r?.n ?? 0);
}

export function allTasks(db: SqliteDriver): Task[] {
  return db.all<Row>(`SELECT * FROM tasks WHERE ${LIVE}`).map(taskFromRow);
}

/** An open task as duplicate warnings compare it (core `similar.ts`). */
export interface OpenTaskForDuplicates {
  id: ID;
  title: string;
  status: TaskStatus;
  projectId: ID;
  parentId: ID | null;
  dueDate: IsoDate;
  dueTime: string | null;
  /** An open occurrence of a repeating series. */
  repeats: boolean;
  /** Parked in Someday: still named, marked so. */
  someday: boolean;
  links: Pick<Attachment, "kind" | "url" | "key">[];
}

/**
 * Every open task (todo, doing, waiting) with its attachments' kind, URL
 * and key, soonest due first: what a new task is checked against for
 * duplicates. The one query that says which tasks count as open here; a
 * rule that hides more tasks (the trash) belongs in its WHERE. Tasks parked
 * in Someday count: they are the same work, set aside.
 */
export function openTasksForDuplicates(
  db: SqliteDriver,
): OpenTaskForDuplicates[] {
  const rows = db.all<Row>(
    `SELECT t.id, t.title, t.status, t.project_id, t.parent_id, t.due_date,
            t.due_time, t.recurrence IS NOT NULL AS repeats, t.someday,
            a.kind AS a_kind, a.url AS a_url, a.key AS a_key
       FROM tasks t
       LEFT JOIN attachments a ON a.task_id = t.id
      WHERE t.status IN ${OPEN} AND t.deleted_at IS NULL
      ORDER BY t.due_date, t.created_at, t.id, a.sort_order, a.created_at`,
  );
  const out: OpenTaskForDuplicates[] = [];
  const byId = new Map<ID, OpenTaskForDuplicates>();
  for (const r of rows) {
    const id = String(r.id);
    let t = byId.get(id);
    if (!t) {
      t = {
        id,
        title: String(r.title),
        status: String(r.status) as TaskStatus,
        projectId: String(r.project_id),
        parentId: r.parent_id == null ? null : String(r.parent_id),
        dueDate: String(r.due_date ?? ""),
        dueTime: r.due_time == null ? null : String(r.due_time),
        repeats: Boolean(Number(r.repeats)),
        someday: Number(r.someday) === 1,
        links: [],
      };
      byId.set(id, t);
      out.push(t);
    }
    if (r.a_kind != null)
      t.links.push({
        kind: String(r.a_kind) as Attachment["kind"],
        url: String(r.a_url ?? ""),
        key: String(r.a_key ?? ""),
      });
  }
  return out;
}

/**
 * The Jira projects (`ABC` of `ABC-12`) any stored Jira link uses, on any
 * task or project, open or not: a key of one of them written in a title is
 * read as that ticket by duplicate warnings.
 */
export function jiraProjects(db: SqliteDriver): Set<string> {
  const out = new Set<string>();
  for (const r of db.all<Row>(
    `SELECT DISTINCT key FROM attachments
      WHERE kind = 'jira' AND key <> ''
        AND (task_id IS NULL OR task_id IN (SELECT id FROM tasks WHERE ${LIVE}))`,
  )) {
    out.add(jiraProjectOf(String(r.key).toUpperCase()));
  }
  return out;
}

export function subtasksOf(db: SqliteDriver, parentId: ID): Task[] {
  return db
    .all<Row>(
      `SELECT * FROM tasks WHERE parent_id = ? AND ${LIVE} ORDER BY sort_order, created_at`,
      [parentId],
    )
    .map(taskFromRow);
}

export function personIdsOf(db: SqliteDriver, taskId: ID): ID[] {
  return db
    .all<Row>(
      "SELECT person_id FROM task_people WHERE task_id = ? ORDER BY position, rowid",
      [taskId],
    )
    .map((r) => String(r.person_id));
}

/* -------------------------------- blockers -------------------------------- */

function refFromRow(r: Row): TaskRef {
  return {
    id: String(r.id),
    title: String(r.title),
    status: String(r.status) as TaskStatus,
  };
}

/** Every "blocked by" link, oldest first. */
export function blockerLinks(db: SqliteDriver): BlockerLink[] {
  return db
    .all<Row>(
      "SELECT task_id, blocked_by_id, created_at FROM task_blockers ORDER BY created_at, rowid",
    )
    .map((r) => ({
      taskId: String(r.task_id),
      blockedById: String(r.blocked_by_id),
      createdAt: String(r.created_at),
    }));
}

/** The links as the loop check sees them. */
export function blockerEdges(db: SqliteDriver): BlockerEdge[] {
  return db
    .all<Row>("SELECT task_id, blocked_by_id FROM task_blockers")
    .map((r) => ({
      taskId: String(r.task_id),
      blockedById: String(r.blocked_by_id),
    }));
}

/** The tasks `taskId` is blocked by, open or closed, oldest link first. */
export function blockersOf(db: SqliteDriver, taskId: ID): TaskRef[] {
  return db
    .all<Row>(
      `SELECT t.id, t.title, t.status FROM task_blockers b JOIN tasks t ON t.id = b.blocked_by_id
        WHERE b.task_id = ? AND t.deleted_at IS NULL ORDER BY b.created_at, b.rowid`,
      [taskId],
    )
    .map(refFromRow);
}

/** The tasks blocked by `taskId`, oldest link first. */
export function blockingOf(db: SqliteDriver, taskId: ID): TaskRef[] {
  return db
    .all<Row>(
      `SELECT t.id, t.title, t.status FROM task_blockers b JOIN tasks t ON t.id = b.task_id
        WHERE b.blocked_by_id = ? AND t.deleted_at IS NULL ORDER BY b.created_at, b.rowid`,
      [taskId],
    )
    .map(refFromRow);
}

/** Whether `taskId` is blocked by `blockedById`. */
export function hasBlocker(
  db: SqliteDriver,
  taskId: ID,
  blockedById: ID,
): boolean {
  return !!db.get<Row>(
    "SELECT 1 AS x FROM task_blockers WHERE task_id = ? AND blocked_by_id = ?",
    [taskId, blockedById],
  );
}

/** Ids of the tasks with at least one open blocker. */
export function blockedTaskIds(db: SqliteDriver): Set<ID> {
  return new Set(
    db
      .all<Row>(
        `SELECT DISTINCT b.task_id FROM task_blockers b JOIN tasks t ON t.id = b.blocked_by_id
          WHERE t.status IN ${OPEN} AND t.deleted_at IS NULL`,
      )
      .map((r) => String(r.task_id)),
  );
}

/** Tasks with their people, attachments and counts. */
export function taskViews(db: SqliteDriver, tasks: Task[]): TaskView[] {
  if (tasks.length === 0) return [];
  const ids = JSON.stringify(tasks.map((t) => t.id));
  const people = new Map<string, ID[]>();
  for (const r of db.all<Row>(
    "SELECT task_id, person_id FROM task_people WHERE task_id IN (SELECT value FROM json_each(?)) ORDER BY position, rowid",
    [ids],
  )) {
    const k = String(r.task_id);
    people.set(k, [...(people.get(k) ?? []), String(r.person_id)]);
  }
  const atts = new Map<string, ReturnType<typeof attachmentFromRow>[]>();
  for (const r of db.all<Row>(
    "SELECT * FROM attachments WHERE task_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order, created_at",
    [ids],
  )) {
    const a = attachmentFromRow(r);
    atts.set(a.taskId!, [...(atts.get(a.taskId!) ?? []), a]);
  }
  const subs = new Map<string, { total: number; done: number }>();
  for (const r of db.all<Row>(
    `SELECT parent_id, COUNT(*) AS total, SUM(status = 'done') AS done FROM tasks WHERE parent_id IN (SELECT value FROM json_each(?)) AND ${LIVE} GROUP BY parent_id`,
    [ids],
  )) {
    subs.set(String(r.parent_id), {
      total: Number(r.total),
      done: Number(r.done ?? 0),
    });
  }
  const comments = new Map<string, number>();
  for (const r of db.all<Row>(
    "SELECT task_id, COUNT(*) AS n FROM comments WHERE task_id IN (SELECT value FROM json_each(?)) GROUP BY task_id",
    [ids],
  )) {
    comments.set(String(r.task_id), Number(r.n));
  }
  const previous = new Map<string, PreviousOccurrence>();
  for (const r of db.all<Row>(
    `SELECT id, next_occurrence_id, due_date, completed_at FROM tasks WHERE status = 'done' AND ${LIVE} AND next_occurrence_id IN (SELECT value FROM json_each(?))`,
    [ids],
  )) {
    previous.set(String(r.next_occurrence_id), {
      id: String(r.id),
      dueDate: r.due_date === null ? null : String(r.due_date),
      completedAt: r.completed_at === null ? null : String(r.completed_at),
    });
  }
  const blockers = new Map<string, TaskRef[]>();
  for (const r of db.all<Row>(
    `SELECT b.task_id AS for_id, t.id, t.title, t.status FROM task_blockers b JOIN tasks t ON t.id = b.blocked_by_id
      WHERE b.task_id IN (SELECT value FROM json_each(?)) AND t.status IN ${OPEN} AND t.deleted_at IS NULL
      ORDER BY b.created_at, b.rowid`,
    [ids],
  )) {
    const k = String(r.for_id);
    blockers.set(k, [...(blockers.get(k) ?? []), refFromRow(r)]);
  }
  return tasks.map((t) => ({
    ...t,
    personIds: people.get(t.id) ?? [],
    attachments: atts.get(t.id) ?? [],
    subtaskCount: subs.get(t.id)?.total ?? 0,
    subtaskDoneCount: subs.get(t.id)?.done ?? 0,
    commentCount: comments.get(t.id) ?? 0,
    previous: previous.get(t.id) ?? null,
    openBlockers: blockers.get(t.id) ?? [],
    jiraDoneSuggested: jiraDoneSuggested(t, atts.get(t.id) ?? []),
  }));
}

/** Tasks with at least one Jira link, every one of them done-like. */
export function jiraAllDoneTaskIds(db: SqliteDriver): Set<ID> {
  const byTask = new Map<string, Attachment[]>();
  for (const r of db.all<Row>(
    `SELECT a.* FROM attachments a JOIN tasks t ON t.id = a.task_id
      WHERE a.kind = 'jira' AND t.deleted_at IS NULL`,
  )) {
    const a = attachmentFromRow(r);
    byTask.set(a.taskId!, [...(byTask.get(a.taskId!) ?? []), a]);
  }
  return new Set(
    [...byTask].filter(([, links]) => jiraAllDone(links)).map(([id]) => id),
  );
}

export function listTasks(
  db: SqliteDriver,
  today: IsoDate,
  filter: TaskFilter = {},
  sort: TaskSort = "due",
  limit?: number,
): TaskView[] {
  const people = new Map<string, ID[]>();
  if (filter.personId !== undefined) {
    for (const r of db.all<Row>(
      "SELECT task_id, person_id FROM task_people WHERE person_id = ?",
      [filter.personId],
    )) {
      people.set(String(r.task_id), [String(r.person_id)]);
    }
  }
  const blocked = filter.blocked === undefined ? undefined : blockedTaskIds(db);
  const jiraDone =
    filter.jiraDone === undefined ? undefined : jiraAllDoneTaskIds(db);
  let tasks = allTasks(db).filter((t) =>
    matchesFilter(t, people.get(t.id) ?? [], filter, today, blocked, jiraDone),
  );
  tasks = sortTasks(tasks, sort);
  if (limit !== undefined && limit >= 0) tasks = tasks.slice(0, limit);
  return taskViews(db, tasks);
}

export function taskDetail(
  db: SqliteDriver,
  id: ID,
  today: IsoDate,
): TaskDetail {
  const task = requireTask(db, id);
  const [view] = taskViews(db, [task]);
  const parent = task.parentId ? getTask(db, task.parentId) : null;
  const project = requireProject(db, task.projectId);
  return {
    task: view,
    project,
    stage: task.stageId ? getStage(db, task.stageId) : null,
    parent: parent ? taskViews(db, [parent])[0] : null,
    subtasks: taskViews(db, subtasksOf(db, id)),
    people: view.personIds
      .map((pid) => getPerson(db, pid))
      .filter((p): p is Person => p !== null),
    comments: db
      .all<Row>(
        "SELECT * FROM comments WHERE task_id = ? ORDER BY created_at, rowid",
        [id],
      )
      .map(commentFromRow),
    history: queryHistory(db, { taskId: id, limit: 200 }, today).events,
    blockedBy: blockersOf(db, id),
    blocking: blockingOf(db, id),
    focusedSeconds: Number(
      db.get<{ s: number | null }>(
        "SELECT SUM(seconds) AS s FROM focus_sessions WHERE task_id = ? AND ended_at IS NOT NULL",
        [id],
      )?.s ?? 0,
    ),
  };
}

export function agenda(db: SqliteDriver, today: IsoDate, days = 7): AgendaView {
  const tasks = db
    .all<Row>(
      `SELECT * FROM tasks WHERE status IN ${OPEN} AND ${LIVE} AND ${NOT_SOMEDAY}`,
    )
    .map(taskFromRow);
  const a = buildAgenda(taskViews(db, tasks), today, days);
  return { ...a, days };
}

/* --------------------------------- people --------------------------------- */

export function getPerson(db: SqliteDriver, id: ID): Person | null {
  const r = db.get<Row>("SELECT * FROM people WHERE id = ?", [id]);
  return r ? personFromRow(r) : null;
}

export function requirePerson(db: SqliteDriver, id: ID): Person {
  const p = getPerson(db, id);
  if (!p) throw notFound("person", id);
  return p;
}

export function personByHandle(
  db: SqliteDriver,
  handle: string,
): Person | null {
  const r = db.get<Row>("SELECT * FROM people WHERE handle = ?", [handle]);
  return r ? personFromRow(r) : null;
}

export function allPeople(db: SqliteDriver): Person[] {
  return db
    .all<Row>("SELECT * FROM people ORDER BY name COLLATE NOCASE")
    .map(personFromRow);
}

export function peopleViews(db: SqliteDriver, people: Person[]): PersonView[] {
  const counts = new Map<string, number>();
  for (const r of db.all<Row>(
    `SELECT tp.person_id, COUNT(*) AS n FROM task_people tp JOIN tasks t ON t.id = tp.task_id
      WHERE t.status IN ${OPEN} AND t.deleted_at IS NULL GROUP BY tp.person_id`,
  )) {
    counts.set(String(r.person_id), Number(r.n));
  }
  const points = new Map<string, number>();
  for (const r of db.all<Row>(
    "SELECT person_id, COUNT(*) AS n FROM talking_points WHERE done = 0 GROUP BY person_id",
  )) {
    points.set(String(r.person_id), Number(r.n));
  }
  return people.map((p) => ({
    ...p,
    openTaskCount: counts.get(p.id) ?? 0,
    openPointCount: points.get(p.id) ?? 0,
  }));
}

export function personDetail(
  db: SqliteDriver,
  id: ID,
  today: IsoDate,
): PersonDetail {
  const person = requirePerson(db, id);
  return {
    person: peopleViews(db, [person])[0],
    openTasks: listTasks(db, today, { personId: id }, "due"),
    waitingOn: listTasks(
      db,
      today,
      { waitingOn: id, status: ["waiting"] },
      "due",
    ),
  };
}

/* -------------------------------- templates ------------------------------- */

export function getTemplate(db: SqliteDriver, id: ID): Template | null {
  const r = db.get<Row>("SELECT * FROM templates WHERE id = ?", [id]);
  return r ? templateFromRow(r) : null;
}

export function requireTemplate(db: SqliteDriver, id: ID): Template {
  const t = getTemplate(db, id);
  if (!t) throw notFound("template", id);
  return t;
}

export function allTemplates(db: SqliteDriver): Template[] {
  return db
    .all<Row>("SELECT * FROM templates ORDER BY name COLLATE NOCASE")
    .map(templateFromRow);
}

export function templateSummary(t: Template): TemplateSummary {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    kind: t.kind,
    stageCount: t.stages.length,
    taskCount: countBlueprints(t.stages),
    updatedAt: t.updatedAt,
  };
}

/* --------------------------------- history -------------------------------- */

export interface HistoryFilter {
  projectId?: ID;
  taskId?: ID;
  /** ISO instant or a Warsaw date (from its start). */
  since?: string;
  /** ISO instant or a Warsaw date (to its end). */
  until?: string;
  /** Events with seq lower than this. */
  before?: number;
  limit?: number;
}

function boundary(value: string, endOfDay: boolean): string {
  if (isIsoDate(value)) {
    // The next day's midnight, not +24 h: DST days are 23 or 25 hours long.
    return (
      endOfDay
        ? warsawToInstant(addDays(value, 1), "00:00")
        : warsawToInstant(value, "00:00")
    ).toISOString();
  }
  return new Date(value).toISOString();
}

export function queryHistory(
  db: SqliteDriver,
  f: HistoryFilter,
  _today?: IsoDate,
): HistoryPage {
  const where: string[] = [];
  const params: SqlValue[] = [];
  if (f.projectId) {
    where.push("project_id = ?");
    params.push(f.projectId);
  }
  if (f.taskId) {
    where.push("task_id = ?");
    params.push(f.taskId);
  }
  if (f.since) {
    where.push("at >= ?");
    params.push(boundary(f.since, false));
  }
  if (f.until) {
    where.push(isIsoDate(f.until) ? "at < ?" : "at <= ?");
    params.push(boundary(f.until, true));
  }
  if (f.before !== undefined) {
    where.push("seq < ?");
    params.push(f.before);
  }
  const limit = Math.max(1, Math.min(f.limit ?? 100, 1000));
  const rows = db.all<Row>(
    `SELECT * FROM history ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const events = rows.slice(0, limit).map(historyFromRow);
  return {
    events,
    nextBefore: rows.length > limit ? events[events.length - 1].seq : null,
  };
}

/**
 * How many tasks the user (or an AI assistant over MCP, on their behalf)
 * marked done on `day` (Europe/Warsaw), each once.
 * Counted from history, not from the tasks table, so within a day it only
 * grows: reopening, cancelling or deleting a task afterwards does not lower
 * it, and completing the same task twice counts once. Tasks created already
 * done (an import) and completions by the system do not count. A restore
 * replaces history, so the count then follows the backup's.
 */
export function doneOn(db: SqliteDriver, day: IsoDate): number {
  const r = db.get<Row>(
    `SELECT COUNT(DISTINCT task_id) AS n FROM history
      WHERE kind = 'task_completed' AND actor IN ('user', 'mcp')
        AND at >= ? AND at < ?`,
    [boundary(day, false), boundary(day, true)],
  );
  return Number(r?.n ?? 0);
}

/* --------------------------------- search --------------------------------- */

export function search(
  db: SqliteDriver,
  query: string,
  today: IsoDate,
  limit = 20,
): SearchResults {
  const q = normName(query);
  if (!q) return { tasks: [], projects: [], people: [] };
  // A short id (the panel's `#3f9c2a71`) finds its task first.
  const prefix = idPrefix(query);
  const byId = (t: Task) => (prefix && idStartsWith(t.id, prefix) ? 0 : 1);
  const tasks = allTasks(db)
    .filter(
      (t) =>
        byId(t) === 0 ||
        t.title.toLowerCase().includes(q) ||
        t.notes.toLowerCase().includes(q),
    )
    .sort((a, b) => {
      if (byId(a) !== byId(b)) return byId(a) - byId(b);
      // Open before closed, title hits before notes hits, then by due.
      const ao = a.status === "done" || a.status === "cancelled" ? 1 : 0;
      const bo = b.status === "done" || b.status === "cancelled" ? 1 : 0;
      if (ao !== bo) return ao - bo;
      const at = a.title.toLowerCase().includes(q) ? 0 : 1;
      const bt = b.title.toLowerCase().includes(q) ? 0 : 1;
      return at - bt || compareByDue(a, b);
    })
    .slice(0, limit);
  const projects = allProjects(db).filter((p) =>
    p.name.toLowerCase().includes(q),
  );
  const people = allPeople(db).filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.handle.includes(q.replace(/^@/, "")),
  );
  return {
    tasks: taskViews(db, tasks),
    projects: projectViews(db, projects.slice(0, limit), today),
    people: peopleViews(db, people.slice(0, limit)),
  };
}
