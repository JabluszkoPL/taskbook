/**
 * People: create / update / delete, `@mention` resolution and task links.
 */
import type {
  CreatePersonRequest,
  UpdatePersonRequest,
} from "@taskbook/contracts";
import {
  diffPerson,
  extractMentions,
  fold,
  handleFromName,
  isValidHandle,
  nameFromHandle,
  normalizeHandle,
  type ID,
  type Person,
  type Task,
} from "@taskbook/core";
import { badRequest, conflict, type Tx } from "./context";
import type { SqlValue } from "./driver";
import {
  allPeople,
  getPerson,
  personByHandle,
  requirePerson,
  requireTask,
} from "./reads";

function text(value: unknown, field: string, max = 2000): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw badRequest(`${field} must be text.`);
  if (value.length > max)
    throw badRequest(`${field} is too long (max ${max} characters).`);
  return value.trim();
}

function takenHandles(tx: Tx): string[] {
  return tx.db
    .all<{ handle: string }>("SELECT handle FROM people")
    .map((r) => r.handle);
}

function insertPerson(tx: Tx, p: Person): void {
  tx.db.run(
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
  tx.record({
    kind: "person_created",
    entity: "person",
    entityId: p.id,
    summary: `Person ${p.name} (@${p.handle}) created`,
    after: p,
  });
  tx.touch("people");
}

export function createPerson(tx: Tx, req: CreatePersonRequest): Person {
  const name = text(req.name, "name", 200);
  if (!name) throw badRequest("A person needs a name.");
  let handle: string;
  if (req.handle !== undefined && req.handle !== "") {
    handle = normalizeHandle(text(req.handle, "handle", 60));
    if (!isValidHandle(handle))
      throw badRequest(`"${req.handle}" is not a valid handle.`);
    if (personByHandle(tx.db, handle))
      throw conflict(`@${handle} is already taken.`);
  } else {
    handle = handleFromName(name, takenHandles(tx));
  }
  const person: Person = {
    id: tx.newId(),
    name,
    handle,
    slackHandle: text(req.slackHandle, "slackHandle", 100).replace(/^@/, ""),
    email: text(req.email, "email", 200),
    note: text(req.note, "note"),
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  insertPerson(tx, person);
  return person;
}

export function updatePerson(tx: Tx, id: ID, req: UpdatePersonRequest): Person {
  const before = requirePerson(tx.db, id);
  const after: Person = { ...before };
  if (req.name !== undefined) {
    after.name = text(req.name, "name", 200);
    if (!after.name) throw badRequest("A person needs a name.");
  }
  if (req.handle !== undefined) {
    const handle = normalizeHandle(text(req.handle, "handle", 60));
    if (!isValidHandle(handle))
      throw badRequest(`"${req.handle}" is not a valid handle.`);
    const other = personByHandle(tx.db, handle);
    if (other && other.id !== id)
      throw conflict(`@${handle} is already taken.`);
    after.handle = handle;
  }
  if (req.slackHandle !== undefined)
    after.slackHandle = text(req.slackHandle, "slackHandle", 100).replace(
      /^@/,
      "",
    );
  if (req.email !== undefined) after.email = text(req.email, "email", 200);
  if (req.note !== undefined) after.note = text(req.note, "note");
  const changes = diffPerson(before, after);
  if (changes.length === 0) return before;
  after.updatedAt = tx.nowIso;
  tx.db.run(
    "UPDATE people SET name = ?, handle = ?, slack_handle = ?, email = ?, note = ?, updated_at = ? WHERE id = ?",
    [
      after.name,
      after.handle,
      after.slackHandle,
      after.email,
      after.note,
      after.updatedAt,
      id,
    ],
  );
  for (const c of changes) tx.record({ ...c, entity: "person", entityId: id });
  tx.touch("people");
  tx.touch("tasks");
  return after;
}

export function deletePerson(tx: Tx, id: ID): void {
  const person = requirePerson(tx.db, id);
  const tasks = tx.db.all<{ id: string; project_id: string; title: string }>(
    "SELECT t.id, t.project_id, t.title FROM task_people tp JOIN tasks t ON t.id = tp.task_id WHERE tp.person_id = ?",
    [id],
  );
  for (const t of tasks) {
    tx.record({
      kind: "person_removed",
      entity: "task",
      entityId: t.id,
      taskId: t.id,
      projectId: t.project_id,
      summary: `Removed @${person.handle} (person deleted)`,
      before: person.id,
    });
  }
  // Tasks waiting on them wait on nobody named (the column's foreign key
  // would clear it too; this records it).
  const waiting = tx.db.all<{ id: string; project_id: string }>(
    "SELECT id, project_id FROM tasks WHERE waiting_on = ?",
    [id],
  );
  for (const t of waiting) {
    tx.record({
      kind: "waiting_on_changed",
      entity: "task",
      entityId: t.id,
      taskId: t.id,
      projectId: t.project_id,
      summary: `No longer waiting on @${person.handle} (person deleted)`,
      before: person.id,
      after: null,
    });
  }
  tx.db.run("UPDATE tasks SET waiting_on = NULL WHERE waiting_on = ?", [id]);
  // Their 1:1 talking points go with them (ON DELETE CASCADE).
  const points = Number(
    tx.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM talking_points WHERE person_id = ?",
      [id],
    )?.n ?? 0,
  );
  tx.db.run("DELETE FROM people WHERE id = ?", [id]);
  tx.record({
    kind: "person_deleted",
    entity: "person",
    entityId: id,
    summary:
      `Person ${person.name} (@${person.handle}) deleted` +
      (points
        ? `, and their ${points} talking point${points === 1 ? "" : "s"}`
        : ""),
    before: person,
  });
  tx.touch("people");
  if (points) tx.touch("talkingPoints");
  tx.touch("tasks", {
    taskIds: [...tasks, ...waiting].map((t) => t.id),
  });
}

/**
 * The person a handle or name refers to, created when unknown. Matches the
 * handle first, then a name equal to it ignoring case and accents.
 */
export function ensurePerson(tx: Tx, handleOrName: string): Person {
  const raw = handleOrName.trim();
  const handle = normalizeHandle(raw);
  if (!handle) throw badRequest(`"${handleOrName}" is not a usable handle.`);
  const byHandle = personByHandle(tx.db, handle);
  if (byHandle) return byHandle;
  const folded = fold(raw.replace(/^@/, "")).replace(/\s+/g, " ");
  const byName = allPeople(tx.db).find(
    (p) =>
      fold(p.name) === folded || fold(p.name).replace(/\s+/g, "") === handle,
  );
  if (byName) return byName;
  // A bare handle (no spaces) keeps its spelling; a full name gets a handle made from it.
  const isName = /\s/.test(raw.replace(/^@/, ""));
  const person: Person = {
    id: tx.newId(),
    name: isName ? raw.replace(/^@/, "") : nameFromHandle(handle),
    handle: isName ? handleFromName(raw, takenHandles(tx)) : handle,
    slackHandle: "",
    email: "",
    note: "",
    createdAt: tx.nowIso,
    updatedAt: tx.nowIso,
  };
  if (!isValidHandle(person.handle))
    throw badRequest(`"${handleOrName}" is not a usable handle.`);
  insertPerson(tx, person);
  return person;
}

/** Link a person to a task; false when already linked. */
export function linkPerson(
  tx: Tx,
  task: Task,
  person: Person,
  record = true,
): boolean {
  const exists = tx.db.get(
    "SELECT 1 AS x FROM task_people WHERE task_id = ? AND person_id = ?",
    [task.id, person.id],
  );
  if (exists) return false;
  const pos = tx.db.get<{ n: SqlValue }>(
    "SELECT COALESCE(MAX(position), -1) + 1 AS n FROM task_people WHERE task_id = ?",
    [task.id],
  );
  tx.db.run(
    "INSERT INTO task_people (task_id, person_id, position) VALUES (?, ?, ?)",
    [task.id, person.id, Number(pos?.n ?? 0)],
  );
  if (record) {
    tx.record({
      kind: "person_added",
      entity: "task",
      entityId: task.id,
      taskId: task.id,
      projectId: task.projectId,
      summary: `Added @${person.handle}`,
      after: person.id,
    });
  }
  tx.touch("tasks", { taskIds: [task.id], projectIds: [task.projectId] });
  tx.touch("people");
  return true;
}

export function unlinkPerson(tx: Tx, taskId: ID, personId: ID): void {
  const task = requireTask(tx.db, taskId);
  const person = getPerson(tx.db, personId);
  const linked = tx.db.get(
    "SELECT 1 AS x FROM task_people WHERE task_id = ? AND person_id = ?",
    [taskId, personId],
  );
  if (!linked)
    throw badRequest(
      `${person ? `@${person.handle}` : personId} is not on this task.`,
    );
  tx.db.run("DELETE FROM task_people WHERE task_id = ? AND person_id = ?", [
    taskId,
    personId,
  ]);
  tx.record({
    kind: "person_removed",
    entity: "task",
    entityId: taskId,
    taskId,
    projectId: task.projectId,
    summary: `Removed @${person?.handle ?? personId}`,
    before: personId,
  });
  tx.touch("tasks", { taskIds: [taskId], projectIds: [task.projectId] });
  tx.touch("people");
}

/** Link everyone `@mentioned` in the task's title and notes (creating new people). */
export function linkMentions(
  tx: Tx,
  task: Task,
  record = true,
  titleOnly = false,
): Person[] {
  const linked: Person[] = [];
  const text = titleOnly ? task.title : `${task.title}\n${task.notes}`;
  for (const handle of extractMentions(text)) {
    const person = ensurePerson(tx, handle);
    if (linkPerson(tx, task, person, record)) linked.push(person);
  }
  return linked;
}
