/**
 * The typed REST client. Every call goes to the host (`/api`, proxied by Vite
 * in development) and uses the request and response types from
 * @taskbook/contracts, so a contract change breaks the build here.
 *
 * After a successful write the client invalidates the data it may have
 * touched (lib/live.ts), so screens refetch at once; the host's SSE `change`
 * event does the same for writes made elsewhere (MCP, another window).
 *
 * A request that marks tasks done tells lib/celebrate.ts before it leaves,
 * so the count it changes can be told apart from someone else's, and plays
 * the done sound (lib/doneSound.ts) there and then.
 */
import type {
  AchievementList,
  AddBlockerRequest,
  AddPeopleRequest,
  AddTalkingPointRequest,
  AgendaView,
  ApiError,
  ApplyChecklistResponse,
  ApplyTemplateRequest,
  ApplyTemplateResponse,
  AttachmentInput,
  BackupFile,
  Bootstrap,
  BulkRequest,
  BulkResponse,
  ChangeEntity,
  CreateChecklistRequest,
  CreatePersonRequest,
  CreateProjectFromTemplateRequest,
  CreateProjectRequest,
  CreateStageRequest,
  CreateTaskRequest,
  CreateTemplateRequest,
  EmptyTrashResponse,
  FocusState,
  HistoryPage,
  HistoryQuery,
  ImportMarkdownRequest,
  ImportReport,
  JiraInfo,
  JiraTestResult,
  McpInfo,
  MoveTaskRequest,
  PersonDetail,
  PersonView,
  PostponeRequest,
  ProjectView,
  QuickAddBatchRequest,
  QuickAddBatchResponse,
  QuickAddRequest,
  QuickAddResponse,
  RestoreResponse,
  SaveChecklistRequest,
  SaveTemplateRequest,
  SearchResults,
  TalkingPointList,
  SettingsPatch,
  SimilarTasksRequest,
  SimilarTasksResponse,
  SnapshotInfo,
  TaskDetail,
  TaskListQuery,
  TaskView,
  TemplateSummary,
  TimelineQuery,
  TimelineView,
  TrashList,
  UpdateChecklistRequest,
  UpdatePersonRequest,
  UpdateTalkingPointRequest,
  UpdateProjectRequest,
  UpdateStageRequest,
  UpdateTaskRequest,
  UpdateTemplateRequest,
  UndoRequest,
} from "@taskbook/contracts";
import { UNDO_HEADER } from "@taskbook/contracts";
import {
  isClosed,
  type Attachment,
  type Checklist,
  type Comment,
  type ID,
  type Person,
  type TalkingPoint,
  type Settings,
  type Stage,
  type Template,
} from "@taskbook/core";
import { celebrate } from "./celebrate";
import { doneSound } from "./doneSound";
import { invalidate } from "./live";
import { markClosedHere } from "./unblocked";

/** A non-2xx answer. `message` is a sentence fit to show the user. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

function qs(query?: Query): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : "";
}

/** What a write may have changed; every screen refetches what it shows. */
const WRITE_TOUCHES: ChangeEntity[] = [
  "projects",
  "tasks",
  "people",
  "templates",
  "checklists",
  "talkingPoints",
  "history",
  "notifications",
];

/** Where {@link withUndo} collects undo tokens while its writes are sent. */
let undoSink: string[] | null = null;

/**
 * Send writes and collect the undo tokens the host hands back for them
 * (header `Taskbook-Undo`, on writes it can take back): give them to
 * `api.undo` to revert the lot. `send` must start its requests right away
 * (before any await), as every `api` call does.
 */
export async function withUndo<T>(
  send: () => Promise<T>,
): Promise<{ value: T; tokens: string[] }> {
  const tokens: string[] = [];
  const outer = undoSink;
  undoSink = tokens;
  let sent: Promise<T>;
  try {
    sent = send();
  } finally {
    undoSink = outer;
  }
  return { value: await sent, tokens };
}

/**
 * Starting or stopping a session may log one (history on its task, the
 * panel's total); pause, resume and +5 only change the session. (The host's
 * SSE change says what really changed either way.)
 */
const FOCUS_TOUCHES: ChangeEntity[] = ["focus", "tasks", "history"];

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  touches: ChangeEntity[] = WRITE_TOUCHES,
): Promise<T> {
  // Taken before the first await: the withUndo() this call was made in.
  const sink = undoSink;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers:
        body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(
      0,
      "network",
      "Taskbook's host is not reachable. Is it running?",
    );
  }
  if (!res.ok) {
    let code = "internal";
    let message = `Request failed (${res.status}).`;
    try {
      const err = (await res.json()) as ApiError;
      if (err?.error?.message) {
        message = err.error.message;
        code = err.error.code;
      }
    } catch {
      // Not JSON: keep the generic message.
    }
    throw new ApiRequestError(res.status, code, message);
  }
  const token = res.headers.get(UNDO_HEADER);
  if (token) sink?.push(token);
  if (method !== "GET") invalidate(touches);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const get = <T>(path: string, query?: Query) =>
  request<T>("GET", path + qs(query));
const post = <T>(path: string, body?: unknown, touches?: ChangeEntity[]) =>
  request<T>("POST", path, body ?? {}, touches);
const patch = <T>(path: string, body: unknown, touches?: ChangeEntity[]) =>
  request<T>("PATCH", path, body, touches);
const del = (path: string) => request<void>("DELETE", path);

const enc = encodeURIComponent;

/**
 * Send a request that marks tasks done. The mark goes up before `send`
 * calls fetch: the host's SSE `change`, and the bootstrap refetch it
 * starts, can arrive while the answer is still on its way. A request that
 * fails takes its mark back. The done sound plays now, with the click, not
 * when the answer lands.
 */
function completing<T>(send: () => Promise<T>): Promise<T> {
  const undo = celebrate.markLocalCompletion();
  doneSound.completed();
  return send().catch((err: unknown) => {
    undo();
    throw err;
  });
}

export const api = {
  /* general */
  bootstrap: () => get<Bootstrap>("/api/bootstrap"),
  agenda: (days = 7) => get<AgendaView>("/api/agenda", { days }),
  search: (q: string, limit = 8) =>
    get<SearchResults>("/api/search", { q, limit }),

  /* projects and stages */
  projects: (includeArchived = true) =>
    get<ProjectView[]>("/api/projects", { includeArchived }),
  project: (id: ID) => get<ProjectView>(`/api/projects/${enc(id)}`),
  createProject: (req: CreateProjectRequest) =>
    post<ProjectView>("/api/projects", req),
  reorderProjects: (ids: ID[]) =>
    post<ProjectView[]>("/api/projects/reorder", { ids }),
  updateProject: (id: ID, req: UpdateProjectRequest) =>
    patch<ProjectView>(`/api/projects/${enc(id)}`, req),
  deleteProject: (id: ID) => del(`/api/projects/${enc(id)}`),
  projectHistory: (id: ID, query: HistoryQuery = {}) =>
    get<HistoryPage>(`/api/projects/${enc(id)}/history`, { ...query }),
  createStage: (projectId: ID, req: CreateStageRequest) =>
    post<Stage>(`/api/projects/${enc(projectId)}/stages`, req),
  reorderStages: (projectId: ID, ids: ID[]) =>
    post<Stage[]>(`/api/projects/${enc(projectId)}/stages/reorder`, { ids }),
  updateStage: (id: ID, req: UpdateStageRequest) =>
    patch<Stage>(`/api/stages/${enc(id)}`, req),
  deleteStage: (id: ID) => del(`/api/stages/${enc(id)}`),
  timeline: (query: TimelineQuery = {}) =>
    get<TimelineView>("/api/timeline", { ...query }),
  addProjectLink: (projectId: ID, input: AttachmentInput) =>
    post<Attachment>(`/api/projects/${enc(projectId)}/links`, input),
  saveAsTemplate: (projectId: ID, req: SaveTemplateRequest) =>
    post<Template>(`/api/projects/${enc(projectId)}/save-as-template`, req),

  /* tasks */
  tasks: (query: TaskListQuery = {}) =>
    get<TaskView[]>("/api/tasks", { ...query }),
  createTask: (req: CreateTaskRequest) => post<TaskView>("/api/tasks", req),
  quickAdd: (req: QuickAddRequest) =>
    post<QuickAddResponse>("/api/tasks/quick-add", req),
  quickAddBatch: (req: QuickAddBatchRequest) =>
    post<QuickAddBatchResponse>("/api/tasks/quick-add/batch", req),
  /** Reads only: nothing to refetch after it. */
  similarTasks: (req: SimilarTasksRequest) =>
    post<SimilarTasksResponse>("/api/tasks/similar", req, []),
  bulk: (req: BulkRequest) => {
    if (req.action === "status" && isClosed(req.status))
      markClosedHere(req.ids);
    const send = () => post<BulkResponse>("/api/tasks/bulk", req);
    return req.action === "status" && req.status === "done"
      ? completing(send)
      : send();
  },
  task: (id: ID) => get<TaskDetail>(`/api/tasks/${enc(id)}`),
  updateTask: (id: ID, req: UpdateTaskRequest) => {
    if (req.status && isClosed(req.status)) markClosedHere([id]);
    const send = () => patch<TaskView>(`/api/tasks/${enc(id)}`, req);
    return req.status === "done" ? completing(send) : send();
  },
  /** Move a task (and its subtasks) to the trash. */
  deleteTask: (id: ID) => del(`/api/tasks/${enc(id)}`),
  /** Fire-and-forget save while the page unloads (survives the unload). */
  updateTaskOnUnload: (id: ID, req: UpdateTaskRequest): void => {
    try {
      void fetch(`/api/tasks/${enc(id)}`, {
        method: "PATCH",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(req),
      }).catch(() => {});
    } catch {
      // The page is going away; nothing else to do.
    }
  },
  completeTask: (id: ID) => {
    markClosedHere([id]);
    return completing(() => post<TaskView>(`/api/tasks/${enc(id)}/complete`));
  },
  reopenTask: (id: ID) => post<TaskView>(`/api/tasks/${enc(id)}/reopen`),
  /** Show the task in the app's window (the Mac app brings it up). */
  showTask: (id: ID) => post<void>(`/api/tasks/${enc(id)}/open`, {}, []),
  postpone: (id: ID, req: PostponeRequest) =>
    post<TaskView>(`/api/tasks/${enc(id)}/postpone`, req),
  /** A waiting task: comment "Nudged" and move the follow-up date on. */
  nudge: (id: ID) => post<TaskView>(`/api/tasks/${enc(id)}/nudge`),
  /** Hide "Jira done - Complete" until one of its Jira statuses changes. */
  dismissJiraDone: (id: ID) =>
    post<TaskView>(`/api/tasks/${enc(id)}/jira-done/dismiss`),
  moveTask: (id: ID, req: MoveTaskRequest) =>
    post<TaskView>(`/api/tasks/${enc(id)}/move`, req),
  addPeople: (id: ID, req: AddPeopleRequest) =>
    post<TaskView>(`/api/tasks/${enc(id)}/people`, req),
  removePerson: (taskId: ID, personId: ID) =>
    request<TaskView>(
      "DELETE",
      `/api/tasks/${enc(taskId)}/people/${enc(personId)}`,
    ),
  addAttachment: (taskId: ID, input: AttachmentInput) =>
    post<Attachment>(`/api/tasks/${enc(taskId)}/attachments`, input),
  removeAttachment: (id: ID) => del(`/api/attachments/${enc(id)}`),
  /** A Jira attachment's ticket status; "" clears it. */
  setAttachmentStatus: (id: ID, status: string) =>
    patch<Attachment>(`/api/attachments/${enc(id)}`, { status }),
  /** Mark `taskId` blocked by `blockedById` (an existing link is a no-op). */
  addBlocker: (taskId: ID, blockedById: ID) =>
    post<TaskView>(`/api/tasks/${enc(taskId)}/blockers`, {
      blockedById,
    } satisfies AddBlockerRequest),
  removeBlocker: (taskId: ID, blockedById: ID) =>
    request<TaskView>(
      "DELETE",
      `/api/tasks/${enc(taskId)}/blockers/${enc(blockedById)}`,
    ),
  addComment: (taskId: ID, text: string) =>
    post<Comment>(`/api/tasks/${enc(taskId)}/comments`, { text }),

  /* people */
  people: () => get<PersonView[]>("/api/people"),
  createPerson: (req: CreatePersonRequest) => post<Person>("/api/people", req),
  person: (id: ID) => get<PersonDetail>(`/api/people/${enc(id)}`),
  updatePerson: (id: ID, req: UpdatePersonRequest) =>
    patch<Person>(`/api/people/${enc(id)}`, req),
  deletePerson: (id: ID) => del(`/api/people/${enc(id)}`),

  /* 1:1 talking points */
  talkingPoints: (personId: ID) =>
    get<TalkingPointList>(`/api/people/${enc(personId)}/talking-points`),
  addTalkingPoint: (personId: ID, req: AddTalkingPointRequest) =>
    post<TalkingPoint>(`/api/people/${enc(personId)}/talking-points`, req),
  updateTalkingPoint: (id: ID, req: UpdateTalkingPointRequest) =>
    patch<TalkingPoint>(`/api/talking-points/${enc(id)}`, req),
  deleteTalkingPoint: (id: ID) => del(`/api/talking-points/${enc(id)}`),
  reorderTalkingPoints: (personId: ID, ids: ID[]) =>
    post<TalkingPointList>(
      `/api/people/${enc(personId)}/talking-points/reorder`,
      { ids },
    ),

  /* templates */
  templates: () => get<TemplateSummary[]>("/api/templates"),
  createTemplate: (req: CreateTemplateRequest) =>
    post<Template>("/api/templates", req),
  template: (id: ID) => get<Template>(`/api/templates/${enc(id)}`),
  updateTemplate: (id: ID, req: UpdateTemplateRequest) =>
    patch<Template>(`/api/templates/${enc(id)}`, req),
  deleteTemplate: (id: ID) => del(`/api/templates/${enc(id)}`),
  applyTemplate: (id: ID, req: ApplyTemplateRequest) =>
    post<ApplyTemplateResponse>(`/api/templates/${enc(id)}/apply`, req),
  createProjectFromTemplate: (id: ID, req: CreateProjectFromTemplateRequest) =>
    post<ApplyTemplateResponse>(
      `/api/templates/${enc(id)}/create-project`,
      req,
    ),

  /* trash */
  trash: () => get<TrashList>("/api/trash"),
  restoreTask: (id: ID) => post<TaskView>(`/api/trash/${enc(id)}/restore`),
  deleteForever: (id: ID) =>
    request<EmptyTrashResponse>("DELETE", `/api/trash/${enc(id)}`),
  emptyTrash: () => request<EmptyTrashResponse>("DELETE", "/api/trash"),
  /* checklists */
  checklists: () => get<Checklist[]>("/api/checklists"),
  checklist: (id: ID) => get<Checklist>(`/api/checklists/${enc(id)}`),
  createChecklist: (req: CreateChecklistRequest) =>
    post<Checklist>("/api/checklists", req),
  updateChecklist: (id: ID, req: UpdateChecklistRequest) =>
    patch<Checklist>(`/api/checklists/${enc(id)}`, req),
  deleteChecklist: (id: ID) => del(`/api/checklists/${enc(id)}`),
  applyChecklist: (id: ID, taskId: ID) =>
    post<ApplyChecklistResponse>(`/api/checklists/${enc(id)}/apply`, {
      taskId,
    }),
  saveAsChecklist: (taskId: ID, req: SaveChecklistRequest) =>
    post<Checklist>(`/api/tasks/${enc(taskId)}/save-as-checklist`, req),

  /* history and notifications */
  achievements: () => get<AchievementList>("/api/achievements"),
  history: (query: HistoryQuery = {}) =>
    get<HistoryPage>("/api/history", { ...query }),
  undoHistory: (id: ID) => post<void>(`/api/history/${enc(id)}/undo`),
  /** Take back the writes behind tokens from {@link withUndo}. */
  undo: (tokens: string[]) =>
    post<void>("/api/undo", { tokens } satisfies UndoRequest),
  markRead: (id: ID) =>
    post<void>(`/api/notifications/${enc(id)}/read`, undefined, [
      "notifications",
    ]),

  /* focus (one session at a time, kept by the host) */
  focus: () => get<FocusState>("/api/focus"),
  startFocus: (taskId: ID, minutes?: number) =>
    post<FocusState>("/api/focus", { taskId, minutes }, FOCUS_TOUCHES),
  pauseFocus: () => post<FocusState>("/api/focus/pause", {}, ["focus"]),
  resumeFocus: () => post<FocusState>("/api/focus/resume", {}, ["focus"]),
  stopFocus: () => post<FocusState>("/api/focus/stop", {}, FOCUS_TOUCHES),
  /** "+5 min": the active session, or a new one after a finished one. */
  extendFocus: (minutes?: number) =>
    post<FocusState>("/api/focus/extend", { minutes }, ["focus"]),
  dismissFocus: () => post<FocusState>("/api/focus/dismiss", {}, ["focus"]),

  /* settings and MCP */
  settings: () => get<Settings>("/api/settings"),
  patchSettings: (req: SettingsPatch) =>
    patch<Settings>("/api/settings", req, ["settings"]),
  jira: () => get<JiraInfo>("/api/jira"),
  setJiraToken: (token: string) =>
    post<JiraInfo>("/api/jira/token", { token }, ["settings"]),
  clearJiraToken: () =>
    request<JiraInfo>("DELETE", "/api/jira/token", undefined, ["settings"]),
  refreshJira: () => post<JiraInfo>("/api/jira/refresh"),
  /** Try the site and email with `token`, or the saved token; stores nothing. */
  testJira: (token?: string) =>
    post<JiraTestResult>("/api/jira/test", token ? { token } : {}, []),
  mcp: () => get<McpInfo>("/api/mcp"),
  newMcpToken: () => post<McpInfo>("/api/mcp/token", undefined, ["settings"]),

  /* import and backup */
  importMarkdown: (req: ImportMarkdownRequest) =>
    post<ImportReport>(
      "/api/import/markdown",
      req,
      req.dryRun === false ? WRITE_TOUCHES : [],
    ),
  backup: () => get<BackupFile>("/api/backup"),
  restore: (file: BackupFile) =>
    post<RestoreResponse>("/api/backup/restore", file, [
      ...WRITE_TOUCHES,
      "settings",
    ]),
  snapshots: () => get<SnapshotInfo[]>("/api/backup/snapshots"),
  takeSnapshot: () => post<SnapshotInfo>("/api/backup/snapshots", {}, []),
};

export type Api = typeof api;

/** The message to show for anything a call threw. */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
