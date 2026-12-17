/**
 * 1:1 talking points ("Talk about" a person): add (optionally linked to a
 * task), edit, check off (discussed) or reopen, reorder and delete. Text
 * rules and "recently discussed" come from core's talkingPoints.ts. Points go
 * with their person (ON DELETE CASCADE); a deleted task only unlinks them.
 */
import type {
  AddTalkingPointRequest,
  TalkingPointList,
  TalkingPointView,
  UpdateTalkingPointRequest,
} from "@taskbook/contracts";
import {
  TALKING_POINT_LIMITS,
  isRecentlyDiscussed,
  parseTalkingPointText,
  type ID,
  type IsoDate,
  type Person,
  type TalkingPoint,
  type TaskRef,
  type TaskStatus,
} from "@taskbook/core";
import { badRequest, conflict, notFound, type Tx } from "./context";
import type { SqliteDriver, SqlValue } from "./driver";
import { getTask, requirePerson, requireTask } from "./reads";
import {
  TALKING_POINT_INSERT,
  talkingPointFromRow,
  talkingPointParams,
} from "./rows";

type Row = Record<string, SqlValue>;

/* --------------------------------- reads --------------------------------- */

export function getTalkingPoint(db: SqliteDriver, id: ID): TalkingPoint | null {
  const r = db.get<Row>("SELECT * FROM talking_points WHERE id = ?", [id]);
  return r ? talkingPointFromRow(r) : null;
}

export function requireTalkingPoint(db: SqliteDriver, id: ID): TalkingPoint {
  const p = getTalkingPoint(db, id);
  if (!p) throw notFound("talking point", id);
  return p;
}

/** A person's open points in order, then checked ones newest first. */
function pointsOf(db: SqliteDriver, personId: ID): TalkingPoint[] {
  return db
    .all<Row>(
      `SELECT * FROM talking_points WHERE person_id = ?
        ORDER BY done, CASE WHEN done = 1 THEN done_at END DESC, sort_order, created_at, id`,
      [personId],
    )
    .map(talkingPointFromRow);
}

function views(db: SqliteDriver, points: TalkingPoint[]): TalkingPointView[] {
  const ids = [...new Set(points.map((p) => p.taskId).filter(Boolean))];
  const refs = new Map<string, TaskRef>();
  if (ids.length) {
    for (const r of db.all<Row>(
      // A task in the trash shows as no link until it is restored.
      `SELECT id, title, status FROM tasks WHERE deleted_at IS NULL AND id IN (${ids.map(() => "?").join(", ")})`,
      ids as string[],
    ))
      refs.set(String(r.id), {
        id: String(r.id),
        title: String(r.title),
        status: String(r.status) as TaskStatus,
      });
  }
  return points.map((p) => {
    const task = p.taskId ? (refs.get(p.taskId) ?? null) : null;
    return { ...p, taskId: task ? p.taskId : null, task };
  });
}

/**
 * A person's points: open ones in order, and checked ones newest first
 * (those checked within the last 30 days unless `allDiscussed`).
 */
export function talkingPointList(
  db: SqliteDriver,
  personId: ID,
  today: IsoDate,
  allDiscussed = false,
): TalkingPointList {
  requirePerson(db, personId);
  const all = views(db, pointsOf(db, personId));
  return {
    personId,
    open: all.filter((p) => !p.done),
    discussed: all.filter(
      (p) => p.done && (allDiscussed || isRecentlyDiscussed(p, today)),
    ),
  };
}

/* -------------------------------- writes --------------------------------- */

function cleanText(value: unknown): string {
  const res = parseTalkingPointText(value);
  if ("error" in res) throw badRequest(res.error);
  return res.text;
}

function short(text: string): string {
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

function nextOrder(db: SqliteDriver, personId: ID): number {
  const r = db.get<{ n: number | null }>(
    "SELECT MAX(sort_order) AS n FROM talking_points WHERE person_id = ? AND done = 0",
    [personId],
  );
  return r?.n == null ? 0 : Number(r.n) + 1;
}

function record(
  tx: Tx,
  kind:
    | "talking_point_added"
    | "talking_point_changed"
    | "talking_point_discussed"
    | "talking_point_reopened"
    | "talking_point_deleted",
  person: Person,
  point: TalkingPoint,
  summary: string,
  extra: { before?: unknown; after?: unknown } = {},
): void {
  const task = point.taskId ? getTask(tx.db, point.taskId) : null;
  tx.record({
    kind,
    entity: "person",
    entityId: person.id,
    taskId: task?.id ?? null,
    projectId: task?.projectId ?? null,
    summary,
    ...extra,
  });
  tx.touch("talkingPoints", task ? { taskIds: [task.id] } : undefined);
}

/** A task may be on a person's open list once (`except`: the point itself). */
function refuseOpenDuplicate(
  tx: Tx,
  person: Person,
  taskId: ID,
  except: ID | null = null,
): void {
  const dup = tx.db.get<Row>(
    "SELECT 1 AS x FROM talking_points WHERE person_id = ? AND task_id = ? AND done = 0 AND id IS NOT ?",
    [person.id, taskId, except],
  );
  if (!dup) return;
  const title = getTask(tx.db, taskId)?.title ?? "That task";
  throw conflict(
    `"${short(title)}" is already on the 1:1 list with ${person.name}.`,
  );
}

/**
 * Add a point to a person's 1:1 list, last of the open ones. With a task,
 * the text defaults to its title; a task already on their open list is
 * refused.
 */
export function addTalkingPoint(
  tx: Tx,
  personId: ID,
  req: AddTalkingPointRequest,
): TalkingPoint {
  if (typeof req !== "object" || req === null)
    throw badRequest("Body must be an object.");
  const person = requirePerson(tx.db, personId);
  if (req.taskId !== undefined && typeof req.taskId !== "string")
    throw badRequest("taskId must be a task id.");
  const task = req.taskId ? requireTask(tx.db, req.taskId) : null;
  const text =
    req.text === undefined && task
      ? cleanText(task.title)
      : cleanText(req.text);
  if (task) refuseOpenDuplicate(tx, person, task.id);
  const open = tx.db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM talking_points WHERE person_id = ? AND done = 0",
    [person.id],
  );
  if (Number(open?.n ?? 0) >= TALKING_POINT_LIMITS.open)
    throw badRequest(
      `The 1:1 list with ${person.name} holds at most ${TALKING_POINT_LIMITS.open} open points.`,
    );
  const point: TalkingPoint = {
    id: tx.newId(),
    personId: person.id,
    text,
    taskId: task?.id ?? null,
    done: false,
    doneAt: null,
    sortOrder: nextOrder(tx.db, person.id),
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  tx.db.run(TALKING_POINT_INSERT, talkingPointParams(point));
  record(
    tx,
    "talking_point_added",
    person,
    point,
    `Added "${short(text)}" to the 1:1 with ${person.name}`,
    { after: { id: point.id, text, taskId: point.taskId } },
  );
  return point;
}

/**
 * Edit, check off (discussed) or reopen a point, or change its task link.
 * A reopened point goes last of the open ones.
 */
export function updateTalkingPoint(
  tx: Tx,
  id: ID,
  patch: UpdateTalkingPointRequest,
): TalkingPoint {
  if (typeof patch !== "object" || patch === null)
    throw badRequest("Body must be an object.");
  const before = requireTalkingPoint(tx.db, id);
  const person = requirePerson(tx.db, before.personId);
  const after: TalkingPoint = { ...before };
  if (patch.text !== undefined) after.text = cleanText(patch.text);
  if (patch.taskId !== undefined) {
    if (patch.taskId !== null && typeof patch.taskId !== "string")
      throw badRequest("taskId must be a task id or null.");
    after.taskId = patch.taskId ? requireTask(tx.db, patch.taskId).id : null;
  }
  if (patch.done !== undefined) {
    if (typeof patch.done !== "boolean")
      throw badRequest("done must be true or false.");
    if (patch.done !== before.done) {
      after.done = patch.done;
      after.doneAt = patch.done ? tx.nowIso : null;
      if (!patch.done) after.sortOrder = nextOrder(tx.db, person.id);
    }
  }
  const textChanged = after.text !== before.text;
  const linkChanged = after.taskId !== before.taskId;
  const doneChanged = after.done !== before.done;
  // Linking (or reopening) an open point: its task may be there once.
  if (after.taskId && !after.done && (linkChanged || doneChanged))
    refuseOpenDuplicate(tx, person, after.taskId, id);
  if (!textChanged && !linkChanged && !doneChanged) return before;
  after.updatedAt = tx.nowIso;
  tx.db.run(
    "UPDATE talking_points SET text = ?, task_id = ?, done = ?, done_at = ?, sort_order = ?, updated_at = ? WHERE id = ?",
    [
      after.text,
      after.taskId,
      after.done ? 1 : 0,
      after.doneAt,
      after.sortOrder,
      after.updatedAt,
      id,
    ],
  );
  if (textChanged || linkChanged)
    record(
      tx,
      "talking_point_changed",
      person,
      after,
      textChanged
        ? `1:1 point with ${person.name} changed to "${short(after.text)}"`
        : after.taskId
          ? `1:1 point "${short(after.text)}" with ${person.name} linked to a task`
          : `1:1 point "${short(after.text)}" with ${person.name} unlinked from its task`,
      {
        before: { text: before.text, taskId: before.taskId },
        after: { text: after.text, taskId: after.taskId },
      },
    );
  if (doneChanged)
    record(
      tx,
      after.done ? "talking_point_discussed" : "talking_point_reopened",
      person,
      after,
      after.done
        ? `Discussed "${short(after.text)}" with ${person.name}`
        : `"${short(after.text)}" is back on the 1:1 with ${person.name}`,
      { before: before.done, after: after.done },
    );
  return after;
}

export function deleteTalkingPoint(tx: Tx, id: ID): void {
  const point = requireTalkingPoint(tx.db, id);
  const person = requirePerson(tx.db, point.personId);
  tx.db.run("DELETE FROM talking_points WHERE id = ?", [id]);
  record(
    tx,
    "talking_point_deleted",
    person,
    point,
    `Removed "${short(point.text)}" from the 1:1 with ${person.name}`,
    { before: point },
  );
}

/** Put a person's open points in the given order (every open id, once). */
export function reorderTalkingPoints(
  tx: Tx,
  personId: ID,
  ids: unknown,
): TalkingPoint[] {
  const person = requirePerson(tx.db, personId);
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string"))
    throw badRequest("ids must be a list of talking point ids.");
  const open = pointsOf(tx.db, person.id).filter((p) => !p.done);
  const known = new Set(open.map((p) => p.id));
  if (
    ids.length !== open.length ||
    new Set(ids).size !== ids.length ||
    ids.some((x) => !known.has(x as string))
  )
    throw badRequest(
      `ids must list each open talking point of ${person.name} once.`,
    );
  const before = open.map((p) => p.id);
  if (before.every((x, i) => x === ids[i])) return open;
  const order = new Map(open.map((p) => [p.id, p.sortOrder]));
  (ids as string[]).forEach((pid, i) => {
    if (order.get(pid) === i) return;
    tx.db.run(
      "UPDATE talking_points SET sort_order = ?, updated_at = ? WHERE id = ?",
      [i, tx.nowIso, pid],
    );
  });
  tx.record({
    kind: "talking_points_reordered",
    entity: "person",
    entityId: person.id,
    summary: `Reordered the 1:1 points with ${person.name}`,
    before,
    after: ids,
  });
  tx.touch("talkingPoints");
  return pointsOf(tx.db, person.id).filter((p) => !p.done);
}
