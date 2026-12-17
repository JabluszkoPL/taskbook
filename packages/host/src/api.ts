/**
 * The REST API (`/api/...`). docs/API.md lists every endpoint; the request
 * and response types are in @taskbook/contracts. All writes from here are
 * made as actor `user` (imports as `import`).
 */
import type {
  AddBlockerRequest,
  AddCommentRequest,
  AttachmentInput,
  SetJiraTokenRequest,
  TestJiraRequest,
  UpdateAttachmentRequest,
  BulkRequest,
  BulkResponse,
  EmptyTrashResponse,
  CreatePersonRequest,
  CreateProjectRequest,
  CreateStageRequest,
  CreateTaskRequest,
  CreateTemplateRequest,
  CreateChecklistRequest,
  UpdateChecklistRequest,
  ApplyChecklistRequest,
  SaveChecklistRequest,
  AddTalkingPointRequest,
  ReorderTalkingPointsRequest,
  UpdateTalkingPointRequest,
  Health,
  ImportMarkdownRequest,
  McpInfo,
  MoveTaskRequest,
  PostponeRequest,
  QuickAddBatchRequest,
  QuickAddRequest,
  ReorderRequest,
  SaveTemplateRequest,
  SimilarTasksRequest,
  SettingsPatch,
  UpdatePersonRequest,
  UpdateProjectRequest,
  UpdateStageRequest,
  UpdateTaskRequest,
  UpdateTemplateRequest,
  UndoRequest,
  ApplyTemplateRequest,
  CreateProjectFromTemplateRequest,
  AddPeopleRequest,
  ExtendFocusRequest,
  FocusState,
  StartFocusRequest,
} from "@taskbook/contracts";
import { UNDO_HEADER } from "@taskbook/contracts";
import {
  TASK_SORTS,
  TASK_STATUSES,
  isIsoDate,
  type TaskFilter,
  type TaskSort,
  type TaskStatus,
} from "@taskbook/core";
import { PROMPT_DEFINITIONS } from "@taskbook/mcp";
import type { HistoryFilter, Store } from "@taskbook/store";
import type { JiraSync } from "./jira";
import { mcpSetup, type McpTokenFile } from "./mcpToken";
import {
  HANDLED,
  HttpError,
  Router,
  badRequest,
  created,
  type RouteContext,
} from "./router";
import type { Snapshots } from "./snapshots";
import type { SseHub } from "./sse";

export interface ApiDeps {
  store: Store;
  version: string;
  hub: SseHub;
  token: McpTokenFile;
  /** `http://127.0.0.1:5291/mcp` */
  mcpUrl(): string;
  snapshots: Snapshots;
  openTask(taskId: string): void;
  jira: JiraSync;
}

function qBool(q: URLSearchParams, name: string): boolean | undefined {
  const v = q.get(name);
  if (v === null || v === "") return undefined;
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  throw badRequest(`${name} must be true or false.`);
}

function qInt(
  q: URLSearchParams,
  name: string,
  min: number,
  max: number,
): number | undefined {
  const v = q.get(name);
  if (v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max)
    throw badRequest(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
}

function qDate(q: URLSearchParams, name: string): string | undefined {
  const v = q.get(name);
  if (v === null || v === "") return undefined;
  if (!isIsoDate(v)) throw badRequest(`${name} must be a date as YYYY-MM-DD.`);
  return v;
}

function qStr(q: URLSearchParams, name: string): string | undefined {
  const v = q.get(name);
  return v === null || v === "" ? undefined : v;
}

function body<T>(c: RouteContext): T {
  if (typeof c.body !== "object" || c.body === null || Array.isArray(c.body)) {
    throw badRequest("Body must be a JSON object.");
  }
  return c.body as T;
}

export function taskFilterFromQuery(q: URLSearchParams): {
  filter: TaskFilter;
  sort: TaskSort;
  limit?: number;
} {
  const filter: TaskFilter = {};
  const project = qStr(q, "project");
  if (project) filter.projectId = project;
  const stage = qStr(q, "stage");
  if (stage) filter.stageId = stage === "none" ? null : stage;
  const parent = qStr(q, "parent");
  if (parent) filter.parentId = parent === "none" ? null : parent;
  const status = qStr(q, "status");
  if (status) {
    const list = status.split(",").map((s) => s.trim());
    for (const s of list) {
      if (!TASK_STATUSES.includes(s as TaskStatus))
        throw badRequest(`Unknown status "${s}".`);
    }
    filter.status = list as TaskStatus[];
  }
  const person = qStr(q, "person");
  if (person) filter.personId = person;
  const waitingOn = qStr(q, "waitingOn");
  if (waitingOn) filter.waitingOn = waitingOn;
  const dueBefore = qDate(q, "dueBefore");
  if (dueBefore) filter.dueBefore = dueBefore;
  const dueAfter = qDate(q, "dueAfter");
  if (dueAfter) filter.dueAfter = dueAfter;
  const overdue = qBool(q, "overdue");
  if (overdue !== undefined) filter.overdue = overdue;
  const hasDue = qBool(q, "hasDue");
  if (hasDue !== undefined) filter.hasDue = hasDue;
  const text = qStr(q, "text");
  if (text) filter.text = text;
  const includeDone = qBool(q, "includeDone");
  if (includeDone !== undefined) filter.includeDone = includeDone;
  const blocked = qBool(q, "blocked");
  if (blocked !== undefined) filter.blocked = blocked;
  const starred = qBool(q, "starred");
  if (starred !== undefined) filter.starred = starred;
  const jiraDone = qBool(q, "jiraDone");
  if (jiraDone !== undefined) filter.jiraDone = jiraDone;
  const someday = qBool(q, "someday");
  if (someday !== undefined) filter.someday = someday;
  const sort = (qStr(q, "sort") ?? "due") as TaskSort;
  if (!TASK_SORTS.includes(sort))
    throw badRequest(`sort must be one of: ${TASK_SORTS.join(", ")}.`);
  return { filter, sort, limit: qInt(q, "limit", 0, 10_000) };
}

function historyFilter(q: URLSearchParams): HistoryFilter {
  const f: HistoryFilter = {};
  const project = qStr(q, "project");
  if (project) f.projectId = project;
  const task = qStr(q, "task");
  if (task) f.taskId = task;
  for (const key of ["since", "until"] as const) {
    const v = qStr(q, key);
    if (v) {
      if (!isIsoDate(v) && Number.isNaN(Date.parse(v)))
        throw badRequest(`${key} must be YYYY-MM-DD or an ISO time.`);
      f[key] = v;
    }
  }
  const before = qInt(q, "before", 1, Number.MAX_SAFE_INTEGER);
  if (before !== undefined) f.before = before;
  f.limit = qInt(q, "limit", 1, 1000) ?? 100;
  return f;
}

export function mcpInfo(deps: ApiDeps): McpInfo {
  const settings = deps.store.settings().mcp;
  const url = deps.mcpUrl();
  const token = deps.token.get();
  return {
    ...settings,
    url,
    token,
    setup: mcpSetup(url, token),
    prompts: PROMPT_DEFINITIONS.map((p) => ({
      name: p.name,
      title: p.title,
      description: p.description,
      arguments: p.arguments.map((a) => ({
        name: a.name,
        required: a.required ?? false,
      })),
    })),
  };
}

export function buildApi(deps: ApiDeps): Router {
  const { store } = deps;
  const r = new Router();

  /**
   * A write the page can take back: its undo token goes out in the
   * `Taskbook-Undo` header (when what it changed can be undone).
   */
  const undoable = <T>(c: RouteContext, write: () => T): T => {
    const { result, token } = store.undoable(write);
    if (token) c.res.setHeader(UNDO_HEADER, token);
    return result;
  };

  /* ------------------------------- general ------------------------------ */
  r.get("/api/health", (): Health => ({
    ok: true,
    version: deps.version,
    schemaVersion: store.schemaVersion,
  }));
  r.get("/api/bootstrap", () => store.bootstrap(deps.version));
  r.get("/api/events", (c) => {
    deps.hub.add(c.res, {
      type: "hello",
      version: deps.version,
      at: store.now().toISOString(),
    });
    return HANDLED;
  });
  r.get("/api/agenda", (c) => store.agenda(qInt(c.query, "days", 0, 60) ?? 7));
  r.get("/api/search", (c) =>
    store.search(qStr(c.query, "q") ?? "", qInt(c.query, "limit", 1, 200)),
  );

  /* ------------------------------ projects ------------------------------ */
  r.get("/api/projects", (c) =>
    store.listProjects({
      includeArchived: qBool(c.query, "includeArchived") ?? false,
    }),
  );
  r.post("/api/projects", (c) =>
    created(store.createProject(body<CreateProjectRequest>(c))),
  );
  r.post("/api/projects/reorder", (c) =>
    store.reorderProjects(body<ReorderRequest>(c).ids),
  );
  r.get("/api/projects/:id", (c) => store.getProject(c.params.id));
  r.patch("/api/projects/:id", (c) =>
    store.updateProject(c.params.id, body<UpdateProjectRequest>(c)),
  );
  r.delete("/api/projects/:id", (c) => {
    store.deleteProject(c.params.id);
    return undefined;
  });
  r.get("/api/projects/:id/history", (c) => {
    store.getProject(c.params.id);
    return store.history({ ...historyFilter(c.query), projectId: c.params.id });
  });
  r.post("/api/projects/:id/stages", (c) =>
    created(store.createStage(c.params.id, body<CreateStageRequest>(c))),
  );
  r.post("/api/projects/:id/stages/reorder", (c) =>
    store.reorderStages(c.params.id, body<ReorderRequest>(c).ids),
  );
  r.post("/api/projects/:id/links", (c) =>
    created(store.addProjectLink(c.params.id, body<AttachmentInput>(c))),
  );
  r.post("/api/projects/:id/save-as-template", (c) =>
    created(
      store.saveTemplateFromProject(c.params.id, body<SaveTemplateRequest>(c)),
    ),
  );
  r.patch("/api/stages/:id", (c) =>
    store.updateStage(c.params.id, body<UpdateStageRequest>(c)),
  );
  r.delete("/api/stages/:id", (c) => {
    store.deleteStage(c.params.id);
    return undefined;
  });
  r.get("/api/timeline", (c) => {
    const from = qDate(c.query, "from");
    const to = qDate(c.query, "to");
    if (from && to && to < from)
      throw badRequest("to must be on or after from.");
    return store.timeline({
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
  });

  /* -------------------------------- tasks ------------------------------- */
  r.get("/api/tasks", (c) => {
    const { filter, sort, limit } = taskFilterFromQuery(c.query);
    return store.listTasks(filter, sort, limit);
  });
  r.post("/api/tasks", (c) =>
    created(store.createTask(body<CreateTaskRequest>(c))),
  );
  r.post("/api/tasks/quick-add", (c) => {
    const req = body<QuickAddRequest>(c);
    const res = store.quickAdd(req);
    return req.dryRun ? res : created(res);
  });
  r.post("/api/tasks/quick-add/batch", (c) => {
    const req = body<QuickAddBatchRequest>(c);
    const res = store.quickAddBatch(req);
    return req.dryRun ? res : created(res);
  });
  // Reads only: open tasks like the ones about to be added.
  r.post("/api/tasks/similar", (c) =>
    store.similarTasks(body<SimilarTasksRequest>(c)),
  );
  r.post("/api/tasks/bulk", (c): BulkResponse =>
    undoable(c, () => ({ ids: store.bulk(body<BulkRequest>(c)) })),
  );
  r.get("/api/tasks/:id", (c) => store.getTask(c.params.id));
  r.patch("/api/tasks/:id", (c) =>
    undoable(c, () =>
      store.updateTask(c.params.id, body<UpdateTaskRequest>(c)),
    ),
  );
  r.delete("/api/tasks/:id", (c) => {
    undoable(c, () => store.deleteTask(c.params.id));
    return undefined;
  });
  /* -------------------------------- trash ------------------------------- */
  r.get("/api/trash", () => store.trash());
  r.delete("/api/trash", (): EmptyTrashResponse => ({
    deleted: store.emptyTrash(),
  }));
  r.post("/api/trash/:id/restore", (c) => store.restoreTask(c.params.id));
  r.delete("/api/trash/:id", (c): EmptyTrashResponse => ({
    deleted: store.deleteTaskForever(c.params.id),
  }));
  r.get("/api/tasks/:id/history", (c) => {
    store.taskView(c.params.id);
    return store.history({ ...historyFilter(c.query), taskId: c.params.id });
  });
  r.post("/api/tasks/:id/complete", (c) =>
    undoable(c, () => store.completeTask(c.params.id)),
  );
  r.post("/api/tasks/:id/reopen", (c) =>
    undoable(c, () => store.reopenTask(c.params.id)),
  );
  r.post("/api/tasks/:id/postpone", (c) =>
    undoable(c, () =>
      store.postponeTask(c.params.id, body<PostponeRequest>(c)),
    ),
  );
  r.post("/api/tasks/:id/nudge", (c) => store.nudgeTask(c.params.id));
  r.post("/api/tasks/:id/jira-done/dismiss", (c) =>
    store.dismissJiraDone(c.params.id),
  );
  r.post("/api/tasks/:id/move", (c) =>
    undoable(c, () => store.moveTask(c.params.id, body<MoveTaskRequest>(c))),
  );
  /* -------------------------------- undo -------------------------------- */
  r.post("/api/undo", (c) => {
    store.undo(body<UndoRequest>(c).tokens);
    return undefined;
  });
  r.post("/api/tasks/:id/people", (c) =>
    store.addPeople(c.params.id, body<AddPeopleRequest>(c)),
  );
  r.delete("/api/tasks/:id/people/:personId", (c) =>
    store.removePerson(c.params.id, c.params.personId),
  );
  r.post("/api/tasks/:id/attachments", (c) =>
    created(store.addTaskAttachment(c.params.id, body<AttachmentInput>(c))),
  );
  r.post("/api/tasks/:id/blockers", (c) =>
    store.addBlocker(c.params.id, body<AddBlockerRequest>(c).blockedById),
  );
  r.delete("/api/tasks/:id/blockers/:blockerId", (c) =>
    store.removeBlocker(c.params.id, c.params.blockerId),
  );
  r.post("/api/tasks/:id/comments", (c) =>
    created(store.addComment(c.params.id, body<AddCommentRequest>(c).text)),
  );
  r.post("/api/tasks/:id/open", (c) => {
    store.taskView(c.params.id);
    deps.openTask(c.params.id);
    return undefined;
  });
  /* -------------------------------- focus ------------------------------- */
  r.get("/api/focus", (): FocusState => store.focusState());
  r.post("/api/focus", (c) => {
    const req = body<StartFocusRequest>(c);
    return store.startFocus(req.taskId, req.minutes);
  });
  r.post("/api/focus/pause", () => store.pauseFocus());
  r.post("/api/focus/resume", () => store.resumeFocus());
  r.post("/api/focus/stop", (): FocusState => {
    store.stopFocus();
    return store.focusState();
  });
  r.post("/api/focus/extend", (c) =>
    store.extendFocus(body<ExtendFocusRequest>(c).minutes),
  );
  r.post("/api/focus/dismiss", () => store.dismissFocus());

  r.patch("/api/attachments/:id", (c) => {
    const req = body<UpdateAttachmentRequest>(c);
    if (!("status" in req))
      throw badRequest("Give status (text, or null to clear it).");
    return store.setAttachmentStatus(c.params.id, req.status);
  });
  r.delete("/api/attachments/:id", (c) => {
    store.removeAttachment(c.params.id);
    return undefined;
  });

  /* -------------------------------- people ------------------------------ */
  r.get("/api/people", () => store.listPeople());
  r.post("/api/people", (c) =>
    created(store.createPerson(body<CreatePersonRequest>(c))),
  );
  r.get("/api/people/:id", (c) => store.getPerson(c.params.id));
  r.patch("/api/people/:id", (c) =>
    store.updatePerson(c.params.id, body<UpdatePersonRequest>(c)),
  );
  r.delete("/api/people/:id", (c) => {
    store.deletePerson(c.params.id);
    return undefined;
  });

  /* ------------------------- 1:1 talking points ------------------------- */
  r.get("/api/people/:id/talking-points", (c) =>
    store.talkingPoints(c.params.id, qStr(c.query, "discussed") === "all"),
  );
  r.post("/api/people/:id/talking-points", (c) =>
    created(
      store.addTalkingPoint(c.params.id, body<AddTalkingPointRequest>(c)),
    ),
  );
  r.post("/api/people/:id/talking-points/reorder", (c) => {
    store.reorderTalkingPoints(
      c.params.id,
      body<ReorderTalkingPointsRequest>(c).ids,
    );
    return store.talkingPoints(c.params.id);
  });
  r.patch("/api/talking-points/:id", (c) =>
    store.updateTalkingPoint(c.params.id, body<UpdateTalkingPointRequest>(c)),
  );
  r.delete("/api/talking-points/:id", (c) => {
    store.deleteTalkingPoint(c.params.id);
    return undefined;
  });

  /* ------------------------------ templates ----------------------------- */
  r.get("/api/templates", () => store.listTemplates());
  r.post("/api/templates", (c) =>
    created(store.createTemplate(body<CreateTemplateRequest>(c))),
  );
  r.get("/api/templates/:id", (c) => store.getTemplate(c.params.id));
  r.patch("/api/templates/:id", (c) =>
    store.updateTemplate(c.params.id, body<UpdateTemplateRequest>(c)),
  );
  r.delete("/api/templates/:id", (c) => {
    store.deleteTemplate(c.params.id);
    return undefined;
  });
  r.post("/api/templates/:id/apply", (c) =>
    created(store.applyTemplate(c.params.id, body<ApplyTemplateRequest>(c))),
  );
  r.post("/api/templates/:id/create-project", (c) =>
    created(
      store.createProjectFromTemplate(
        c.params.id,
        body<CreateProjectFromTemplateRequest>(c),
      ),
    ),
  );

  /* ------------------------------ checklists ---------------------------- */
  r.get("/api/checklists", () => store.listChecklists());
  r.post("/api/checklists", (c) =>
    created(store.createChecklist(body<CreateChecklistRequest>(c))),
  );
  r.get("/api/checklists/:id", (c) => store.getChecklist(c.params.id));
  r.patch("/api/checklists/:id", (c) =>
    store.updateChecklist(c.params.id, body<UpdateChecklistRequest>(c)),
  );
  r.delete("/api/checklists/:id", (c) => {
    store.deleteChecklist(c.params.id);
    return undefined;
  });
  r.post("/api/checklists/:id/apply", (c) =>
    created(
      store.applyChecklist(c.params.id, body<ApplyChecklistRequest>(c).taskId),
    ),
  );
  r.post("/api/tasks/:id/save-as-checklist", (c) =>
    created(
      store.saveChecklistFromTask(c.params.id, body<SaveChecklistRequest>(c)),
    ),
  );

  /* ------------------------------- history ------------------------------ */
  r.get("/api/history", (c) => store.history(historyFilter(c.query)));
  r.get("/api/achievements", () => store.achievements());
  r.post("/api/history/:id/undo", (c) => {
    store.undoHistory(c.params.id);
    return undefined;
  });

  /* ---------------------------- notifications --------------------------- */
  r.get("/api/notifications", (c) =>
    store.notifications({
      unreadOnly: qBool(c.query, "unread") ?? false,
      limit: qInt(c.query, "limit", 1, 1000),
    }),
  );
  r.post("/api/notifications/read-all", () => ({
    marked: store.markAllNotificationsRead(),
  }));
  r.post("/api/notifications/:id/read", (c) => {
    if (!store.markNotificationRead(c.params.id)) {
      throw new HttpError(
        404,
        "not_found",
        `No notification with id "${c.params.id}".`,
      );
    }
    return undefined;
  });

  /* ------------------------------- settings ----------------------------- */
  r.get("/api/settings", () => store.settings());
  r.patch("/api/settings", (c) => {
    const patch = body<SettingsPatch>(c);
    const settings = store.updateSettings(patch);
    // New Jira details: try them at once rather than at the next interval.
    if ("jira" in patch && deps.jira.active()) void deps.jira.refresh();
    return settings;
  });
  r.get("/api/jira", () => deps.jira.info());
  r.post("/api/jira/token", (c) => {
    const { token } = body<SetJiraTokenRequest>(c);
    if (typeof token !== "string" || !token.trim())
      throw badRequest("Give the API token.");
    if (/\s/.test(token.trim()) || token.trim().length > 1000)
      throw badRequest("That does not look like an API token.");
    deps.jira.setToken(token.trim());
    if (deps.jira.active()) void deps.jira.refresh();
    return deps.jira.info();
  });
  r.delete("/api/jira/token", () => {
    deps.jira.clearToken();
    return deps.jira.info();
  });
  r.post("/api/jira/test", async (c) => {
    // No body tries the saved token.
    const { token } = (c.body ?? {}) as TestJiraRequest;
    if (token !== undefined && typeof token !== "string")
      throw badRequest("The token is text.");
    return deps.jira.test(token);
  });
  r.post("/api/jira/refresh", async () => {
    const result = await deps.jira.refresh();
    return { ...deps.jira.info(), lastSync: result };
  });
  r.get("/api/mcp", () => mcpInfo(deps));
  r.post("/api/mcp/token", () => {
    deps.token.regenerate();
    return mcpInfo(deps);
  });

  /* ---------------------------- import, backup -------------------------- */
  r.post("/api/import/markdown", (c) => {
    const req = body<ImportMarkdownRequest>(c);
    return store.importMarkdown(req.markdown, {
      dryRun: req.dryRun ?? true,
      actor: "import",
    });
  });
  r.get("/api/backup", (c) => {
    const file = store.exportBackup(deps.version);
    const payload = JSON.stringify(file, null, 2);
    c.res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(payload),
      "content-disposition": `attachment; filename="taskbook-backup-${file.exportedAt.slice(0, 10)}.json"`,
      "cache-control": "no-store",
    });
    c.res.end(payload);
    return HANDLED;
  });
  r.post("/api/backup/restore", (c) => {
    // Keep a copy of what is about to be replaced.
    deps.snapshots.take(true);
    return { counts: store.restoreBackup(c.body) };
  });
  r.get("/api/backup/snapshots", () => deps.snapshots.list());
  r.post("/api/backup/snapshots", () => created(deps.snapshots.take(true)));

  return r;
}
