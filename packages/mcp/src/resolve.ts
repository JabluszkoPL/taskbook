/**
 * Finding things by what a person (or a model) would call them.
 *
 * Every argument that names an entity takes its id or its name. Ids win; a
 * name matches ignoring case and extra spaces, and must be unique - an
 * ambiguous name is refused with the candidates' ids rather than guessed.
 * People also match by handle, with or without `@`.
 */
import {
  idPrefix,
  idStartsWith,
  normName,
  normalizeHandle,
  type Checklist,
  type ID,
  type TalkingPoint,
} from "@taskbook/core";
import type {
  ProjectView,
  TaskView,
  TemplateSummary,
  TrashItem,
} from "@taskbook/contracts";
import type { Store } from "@taskbook/store";
import { ToolError } from "./context";

function pick<T extends { id: string }>(
  items: readonly T[],
  ref: string,
  kind: string,
  nameOf: (item: T) => string,
  describe: (item: T) => string = (i) => `${i.id} ("${nameOf(i)}")`,
  where = "",
): T {
  const byId = items.find((i) => i.id === ref);
  if (byId) return byId;
  const key = normName(ref);
  const hits = items.filter((i) => normName(nameOf(i)) === key);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) {
    throw new ToolError(
      `${hits.length} ${kind}s${where} are named "${ref}". Pass one of these ids instead: ${hits
        .slice(0, 20)
        .map(describe)
        .join(", ")}.`,
    );
  }
  const known = items.slice(0, 25).map((i) => `"${nameOf(i)}"`);
  throw new ToolError(
    `No ${kind}${where} matches "${ref}".${
      known.length
        ? ` Known: ${known.join(", ")}${items.length > 25 ? ", ..." : ""}.`
        : " There are none."
    }`,
  );
}

/**
 * The project `ref` names (id or exact name). Matches against the plain
 * projects, then builds the view (counts, readiness, health) of that one.
 */
export function findProject(store: Store, ref: string): ProjectView {
  const p = pick(store.projectsWithStages(), ref, "project", (x) => x.name);
  return store.getProject(p.id);
}

export function findStage(
  project: ProjectView,
  ref: string,
): ProjectView["stages"][number] {
  return pick(
    project.stages,
    ref,
    "stage",
    (s) => s.name,
    undefined,
    ` in "${project.name}"`,
  );
}

export function findTemplate(store: Store, ref: string): TemplateSummary {
  return pick(store.listTemplates(), ref, "template", (t) => t.name);
}

export function findChecklist(store: Store, ref: string): Checklist {
  return pick(store.listChecklists(), ref, "checklist", (c) => c.name);
}

/** A person by id, handle (`jess` / `@jess`) or exact name. */
export function findPerson(store: Store, ref: string): ProjectPerson {
  const people = store.listPeople();
  const handle = normalizeHandle(ref);
  const byHandle =
    ref.trim().startsWith("@") || !/\s/.test(ref.trim())
      ? people.find((p) => p.handle === handle)
      : undefined;
  if (byHandle) return byHandle;
  return pick(
    people,
    ref,
    "person",
    (p) => p.name,
    (p) => `${p.id} (@${p.handle})`,
  );
}

type ProjectPerson = ReturnType<Store["listPeople"]>[number];

/**
 * A talking point by id, or by its exact text among one person's points
 * (open ones first; then every discussed one).
 */
export function findTalkingPoint(
  store: Store,
  ref: string,
  personRef?: string,
): TalkingPoint {
  if (!personRef) {
    try {
      return store.getTalkingPoint(ref);
    } catch {
      throw new ToolError(
        `No talking point with id "${ref}". Pass its id from list_talking_points, or the person and its exact text.`,
      );
    }
  }
  const person = findPerson(store, personRef);
  const list = store.talkingPoints(person.id, true);
  const key = normName(ref);
  const openHit = list.open.some((p) => normName(p.text) === key);
  return pick(
    openHit ? list.open : [...list.open, ...list.discussed],
    ref,
    "talking point",
    (p) => p.text,
    undefined,
    ` with ${person.name}`,
  );
}

/**
 * A task by id, short id (a unique id prefix like the panel's `#3f9c2a71`)
 * or exact title, optionally within one project. Closed tasks
 * count too, but (unless preferOpen is false) an open task wins over closed
 * ones with the same title.
 */
export function findTask(
  store: Store,
  ref: string,
  projectRef?: string,
  /** Prefer an open task over closed ones of the same title. Off for reopen and delete. */
  preferOpen = true,
): TaskView {
  const projectId: ID | undefined = projectRef
    ? findProject(store, projectRef).id
    : undefined;
  const all = store.listTasks({
    includeDone: true,
    ...(projectId ? { projectId } : {}),
  });
  const byId = all.find((t) => t.id === ref);
  if (byId) return byId;
  const prefix = idPrefix(ref);
  const byPrefix = prefix ? all.filter((t) => idStartsWith(t.id, prefix)) : [];
  if (byPrefix.length === 1) return byPrefix[0];
  const key = normName(ref);
  let hits = all.filter((t) => normName(t.title) === key);
  const open = hits.filter(
    (t) => t.status !== "done" && t.status !== "cancelled",
  );
  if (preferOpen && open.length >= 1 && open.length < hits.length) hits = open;
  if (hits.length === 1) return hits[0];
  const projects = store.projectNames();
  if (hits.length > 1) {
    throw new ToolError(
      `${hits.length} tasks are titled "${ref}". Pass one of these ids instead: ${hits
        .slice(0, 20)
        .map(
          (t) =>
            `${t.id} (${projects.get(t.projectId)}, ${t.status}${t.dueDate ? `, due ${t.dueDate}` : ""})`,
        )
        .join(", ")}.`,
    );
  }
  if (byPrefix.length > 1) {
    throw new ToolError(
      `${byPrefix.length} task ids start with "${ref}". Pass more of the id: ${byPrefix
        .slice(0, 20)
        .map((t) => `${t.id} ("${t.title}")`)
        .join(", ")}.`,
    );
  }
  throw new ToolError(
    `No task${projectId ? ` in "${projects.get(projectId)}"` : ""} has the id, short id or exact title "${ref}". Use list_tasks with text to search.`,
  );
}

/**
 * A task in the trash by id, short id or exact title. An ambiguous title is
 * refused with the candidates (newest first).
 */
export function findTrashed(store: Store, ref: string): TrashItem {
  const items = store.trash().items;
  const byId = items.find((i) => i.task.id === ref);
  if (byId) return byId;
  const prefix = idPrefix(ref);
  const byPrefix = prefix
    ? items.filter((i) => idStartsWith(i.task.id, prefix))
    : [];
  if (byPrefix.length === 1) return byPrefix[0];
  const key = normName(ref);
  const hits = items.filter((i) => normName(i.task.title) === key);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) {
    throw new ToolError(
      `${hits.length} tasks in the trash are titled "${ref}". Pass one of these ids instead: ${hits
        .slice(0, 20)
        .map((i) => `${i.task.id} (trashed ${i.deletedAt})`)
        .join(", ")}.`,
    );
  }
  if (byPrefix.length > 1) {
    throw new ToolError(
      `${byPrefix.length} task ids in the trash start with "${ref}". Pass more of the id: ${byPrefix
        .slice(0, 20)
        .map((i) => `${i.task.id} ("${i.task.title}")`)
        .join(", ")}.`,
    );
  }
  throw new ToolError(
    `No task in the trash has the id, short id or exact title "${ref}". Use list_trash to see what is there.`,
  );
}
