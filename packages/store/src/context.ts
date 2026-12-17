/**
 * The transaction context every mutation runs in, and the store's errors.
 *
 * A mutation receives a {@link Tx}: the database, the actor, one clock
 * reading, an id factory, `record` to append a history event and `touch` to
 * note what changed. The store opens the transaction, runs the mutation,
 * commits, and only then tells its listeners (the host's SSE hub) what
 * changed - so a history event is never written without its change, nor a
 * change broadcast that was rolled back.
 */
import type { ChangeEntity } from "@taskbook/contracts";
import type {
  AchievementUnlock,
  Actor,
  HistoryEntity,
  HistoryKind,
  ID,
  IsoDate,
} from "@taskbook/core";
import type { SqliteDriver } from "./driver";
import { toJson } from "./rows";

export type StoreErrorCode = "not_found" | "bad_request" | "conflict";

/**
 * A request the store refuses (unknown id, invalid value, a rule broken). Its
 * message is meant for the person or model that made the request.
 */
export class StoreError extends Error {
  constructor(
    readonly code: StoreErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "StoreError";
  }
}

export const notFound = (what: string, id: string) =>
  new StoreError("not_found", `No ${what} with id "${id}".`);
export const badRequest = (message: string) =>
  new StoreError("bad_request", message);
export const conflict = (message: string) =>
  new StoreError("conflict", message);

export interface RecordInput {
  /** When it happened, if not now (an ISO instant). */
  at?: string;
  kind: HistoryKind;
  entity: HistoryEntity;
  entityId?: ID | null;
  projectId?: ID | null;
  taskId?: ID | null;
  summary: string;
  before?: unknown;
  after?: unknown;
}

export interface Tx {
  db: SqliteDriver;
  actor: Actor;
  /** One reading of the clock for the whole mutation. */
  now: Date;
  nowIso: string;
  /** Today in Europe/Warsaw. */
  today: IsoDate;
  newId(): string;
  /** Append a history event (same transaction). */
  record(event: RecordInput): void;
  /**
   * A `task_completed` this change recorded for `id` puts back an earlier
   * completion (an undone reopen): it earns no badge and is not announced
   * as a completion.
   */
  notCompleted(id: ID): void;
  /** Note what changed, for the live-update broadcast after commit. */
  touch(
    entity: ChangeEntity,
    ids?: { taskIds?: ID[]; projectIds?: ID[] },
  ): void;
}

export interface ChangeSet {
  actor: Actor;
  entities: Set<ChangeEntity>;
  taskIds: Set<ID>;
  projectIds: Set<ID>;
  /** Tasks marked done (a `task_completed` event), for ChangeEvent.completed. */
  completedTaskIds: Set<ID>;
  /** Badges the change unlocked, for ChangeEvent.achievements. */
  unlocked: AchievementUnlock[];
  /**
   * Tasks a closed blocker left unblocked (a `task_unblocked` event), with
   * that blocker, for ChangeEvent.unblocked.
   */
  unblocked: Map<ID, ID | null>;
}

export function createTx(
  db: SqliteDriver,
  actor: Actor,
  now: Date,
  today: IsoDate,
  newId: () => string,
): { tx: Tx; changes: ChangeSet } {
  const changes: ChangeSet = {
    actor,
    entities: new Set(),
    taskIds: new Set(),
    projectIds: new Set(),
    completedTaskIds: new Set(),
    unlocked: [],
    unblocked: new Map(),
  };
  const nowIso = now.toISOString();
  const tx: Tx = {
    db,
    actor,
    now,
    nowIso,
    today,
    newId,
    record(e) {
      db.run(
        "INSERT INTO history (id, at, actor, kind, entity, entity_id, project_id, task_id, summary, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          newId(),
          e.at ?? nowIso,
          actor,
          e.kind,
          e.entity,
          e.entityId ?? null,
          e.projectId ?? null,
          e.taskId ?? null,
          e.summary,
          toJson(e.before),
          toJson(e.after),
        ],
      );
      changes.entities.add("history");
      const done = e.kind === "task_completed" && (e.taskId ?? e.entityId);
      if (done) changes.completedTaskIds.add(done);
      if (e.kind === "task_unblocked" && e.taskId) {
        const by = (e.after as { blockerId?: unknown } | null)?.blockerId;
        changes.unblocked.set(e.taskId, typeof by === "string" ? by : null);
      }
    },
    notCompleted(id) {
      changes.completedTaskIds.delete(id);
    },
    touch(entity, ids) {
      changes.entities.add(entity);
      for (const id of ids?.taskIds ?? []) changes.taskIds.add(id);
      for (const id of ids?.projectIds ?? []) changes.projectIds.add(id);
    },
  };
  return { tx, changes };
}
