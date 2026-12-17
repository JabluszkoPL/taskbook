import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import type {
  TaskDetail,
  TaskView,
  UpdateTaskRequest,
} from "@taskbook/contracts";
import {
  dateParts,
  detectAttachment,
  isClosed,
  isoWeekday,
  nameFromHandle,
  shortId,
  takeLinks,
  TASK_STATUSES,
  waitingDays,
  type ID,
  type Person,
} from "@taskbook/core";
import { api } from "../../lib/api";
import {
  onApplyChecklistRequest,
  takeApplyChecklistRequest,
} from "../../lib/checklists";
import { useCopyText } from "../../lib/clipboard";
import { projectLabel, useAppData } from "../../lib/appData";
import { isEditable } from "../../lib/dom";
import {
  formatInstant,
  plural,
  relativeTime,
  shortDate,
  STATUS_LABEL,
} from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { useTaskActions, wasDeletedHere } from "../../lib/taskActions";
import { useQuery } from "../../lib/useQuery";
import { FocusField } from "../focus/FocusField";
import {
  ChecklistPicker,
  SaveChecklistModal,
} from "../checklists/ChecklistModals";
import { HistoryList } from "../history/HistoryList";
import { Button } from "../ui/Button";
import {
  checkDate,
  checkDateTime,
  DraftInput,
  MAX_YEAR,
  MIN_YEAR,
} from "../ui/DraftField";
import { useToast } from "../ui/Toast";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { AttachmentsField } from "./AttachmentsField";
import { BlockersSection } from "./BlockersField";
import {
  DueBadge,
  JiraDoneSuggestion,
  previousDate,
  SomedayBadge,
  StarButton,
  TaskCheck,
} from "./bits";
import { DatePickModal } from "./DatePickModal";
import { MentionTextarea } from "./MentionTextarea";
import { PeopleField } from "./PeopleField";
import {
  postponeChoices,
  scheduleChoices,
  scheduleLabel,
} from "./PostponeMenu";
import { QuickAdd } from "./QuickAdd";
import { RecurrenceField } from "./RecurrenceField";

/** Renders the side panel for `?task=<id>`, if any. */
export function TaskPanelHost() {
  const { taskId, closeTask } = useTaskPanel();
  // Subtask quick-add text per parent, kept while the panel shows another
  // task (a duplicate warning's match, say) and brought back on return.
  const [drafts, setDrafts] = useState<Record<ID, string>>({});
  const setDraft = useCallback(
    (parentId: ID, line: string) =>
      setDrafts((d) => {
        if ((d[parentId] ?? "") === line) return d;
        const next = { ...d };
        if (line) next[parentId] = line;
        else delete next[parentId];
        return next;
      }),
    [],
  );
  if (!taskId) return null;
  return (
    <TaskPanel
      key={taskId}
      taskId={taskId}
      onClose={closeTask}
      subtaskDraft={drafts[taskId] ?? ""}
      onSubtaskDraftChange={(line) => setDraft(taskId, line)}
    />
  );
}

/**
 * The task detail panel: a Notion-style peek on the right. Every field saves
 * on change (text fields on blur or Enter). Pasting a link anywhere in the
 * panel outside a text field adds it as an attachment.
 */
export function TaskPanel({
  taskId,
  onClose,
  subtaskDraft,
  onSubtaskDraftChange,
}: {
  taskId: ID;
  onClose: () => void;
  /** The subtask quick add's text, when the caller keeps it. */
  subtaskDraft?: string;
  onSubtaskDraftChange?: (line: string) => void;
}) {
  const q = useQuery<TaskDetail>(`task:${taskId}`, () => api.task(taskId), [
    "tasks",
    "people",
    "history",
    "projects",
  ]);
  const act = useTaskActions();
  const toast = useToast();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  // Deleted here (row menu, bulk bar, the panel's own button) or elsewhere
  // (MCP, another window): the task went to the trash, so the panel goes.
  // Undo restores it (a task deleted forever just says it cannot).
  const gone = q.errorStatus === 404;
  useEffect(() => {
    if (!gone) return;
    if (!wasDeletedHere(taskId))
      toast("Task was moved to the trash", {
        action: {
          label: "Undo",
          onClick: () => void act.run(api.restoreTask(taskId), "Restored"),
        },
      });
    onClose();
  }, [gone, taskId, toast, onClose, act]);

  const onPaste = (e: ClipboardEvent<HTMLElement>) => {
    if (isEditable(e.target)) return;
    const text = (
      e.clipboardData.getData("text/plain") || e.clipboardData.getData("text")
    ).trim();
    if (q.data && detectAttachment(text)) {
      e.preventDefault();
      void act.run(api.addAttachment(taskId, { text }), "Attachment added");
    }
  };

  return (
    <aside
      ref={ref}
      className="task-panel"
      role="dialog"
      aria-modal="false"
      aria-label="Task details"
      tabIndex={-1}
      onPaste={onPaste}
    >
      {q.data ? (
        <TaskDetailView
          detail={q.data}
          onClose={onClose}
          subtaskDraft={subtaskDraft}
          onSubtaskDraftChange={onSubtaskDraftChange}
        />
      ) : (
        <div className="task-panel-empty">
          <div className="task-panel-head">
            <span className="spacer" />
            <IconButton label="Close panel (Esc)" onClick={onClose}>
              <Icon name="x" size={16} />
            </IconButton>
          </div>
          <p className="muted">
            {gone ? "This task no longer exists." : (q.error ?? "Loading…")}
          </p>
        </div>
      )}
    </aside>
  );
}

/**
 * A local draft of a server value. While the field is being edited, updates
 * from the server (an MCP edit, our own save coming back) leave the draft
 * alone; otherwise the draft follows the server. Committing keeps the draft
 * as typed, so it never flashes back to the old value before the save lands.
 */
function useDraft(value: string): {
  draft: string;
  setDraft: (v: string) => void;
  setEditing: (b: boolean) => void;
  editing: { readonly current: boolean };
} {
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setDraft(value);
  }, [value]);
  const setEditing = useCallback((b: boolean) => {
    editing.current = b;
  }, []);
  return { draft, setDraft, setEditing, editing };
}

function Prop({
  label,
  htmlFor,
  icon,
  children,
}: {
  label: string;
  htmlFor?: string;
  icon: Parameters<typeof Icon>[0]["name"];
  children: ReactNode;
}) {
  return (
    <div className="prop-row">
      {htmlFor ? (
        <label className="prop-label" htmlFor={htmlFor}>
          <Icon name={icon} size={14} />
          {label}
        </label>
      ) : (
        <span className="prop-label">
          <Icon name={icon} size={14} />
          {label}
        </span>
      )}
      <div className="prop-value">{children}</div>
    </div>
  );
}

function TaskDetailView({
  detail,
  onClose,
  subtaskDraft,
  onSubtaskDraftChange,
}: {
  detail: TaskDetail;
  onClose: () => void;
  subtaskDraft?: string;
  onSubtaskDraftChange?: (line: string) => void;
}) {
  const { task, project, stage, parent, subtasks, people, comments, history } =
    detail;
  const app = useAppData();
  const act = useTaskActions();
  const toast = useToast();
  const { openTask } = useTaskPanel();
  const id = useId();
  const closed = isClosed(task.status);
  // Parked in Someday: its date stays, but it is not due until scheduled.
  const parked = !closed && task.someday;
  const [picking, setPicking] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [savingChecklist, setSavingChecklist] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const title = useDraft(task.title);
  const notes = useDraft(task.notes);
  // The task's prepared text to paste elsewhere (Task.draft).
  const pasteText = useDraft(task.draft);
  const copyText = useCopyText();
  const [comment, setComment] = useState("");
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const talkAbout = useTalkAbout();

  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [title.draft]);

  const update = (req: UpdateTaskRequest) =>
    act.run(api.updateTask(task.id, req));

  // "Apply checklist to task" from the command palette: asked before this
  // detail loaded (a pending request) or while it shows.
  const isSubtask = !!parent;
  useEffect(() => {
    const answer = () => {
      if (!takeApplyChecklistRequest(task.id)) return;
      if (isSubtask)
        toast(
          "A subtask cannot have subtasks: open its parent to add a checklist.",
        );
      else setChecklistOpen(true);
    };
    answer();
    return onApplyChecklistRequest(answer);
  }, [task.id, isSubtask, toast]);
  const canSaveChecklist = subtasks.some((s) => s.status !== "cancelled");

  // Links in the title (pasted or typed) become attachments.
  const addLinks = (urls: string[]) => {
    if (!urls.length) return;
    void act.run(
      Promise.all(urls.map((text) => api.addAttachment(task.id, { text }))),
      urls.length === 1 ? "Link added" : `${plural(urls.length, "link")} added`,
    );
  };
  const pasteIntoTitle = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const { text, urls } = takeLinks(e.clipboardData.getData("text/plain"));
    if (!urls.length) return;
    e.preventDefault();
    addLinks(urls);
    if (!text) return;
    const el = e.currentTarget;
    const start = el.selectionStart;
    const caret = start + text.length;
    title.setDraft(
      el.value.slice(0, start) + text + el.value.slice(el.selectionEnd),
    );
    requestAnimationFrame(() => el.setSelectionRange(caret, caret));
  };

  const cancelTitle = useRef(false);
  const commitTitle = () => {
    title.setEditing(false);
    if (cancelTitle.current) {
      cancelTitle.current = false;
      return;
    }
    const { text: t, urls } = takeLinks(title.draft);
    addLinks(urls);
    title.setDraft(t || task.title);
    if (t && t !== task.title) void update({ title: t });
  };
  const commitNotes = () => {
    notes.setEditing(false);
    if (notes.draft !== task.notes) void update({ notes: notes.draft });
  };
  const commitPasteText = () => {
    pasteText.setEditing(false);
    if (pasteText.draft !== task.draft) void update({ draft: pasteText.draft });
  };
  // Typed but not yet saved (no blur happened): the panel switching to
  // another task, closing, or the window going away must not lose it.
  const latest = useRef({
    task,
    title: title.draft,
    notes: notes.draft,
    draft: pasteText.draft,
  });
  latest.current = {
    task,
    title: title.draft,
    notes: notes.draft,
    draft: pasteText.draft,
  };
  const titleEditing = title.editing;
  const notesEditing = notes.editing;
  const draftEditing = pasteText.editing;
  useEffect(() => {
    // Closing the window cannot add attachments, so links stay in the title.
    const pendingChanges = (withLinks: boolean): UpdateTaskRequest | null => {
      const { task: t, title: tt, notes: nn, draft: dd } = latest.current;
      const req: UpdateTaskRequest = {};
      const cleanTitle = withLinks
        ? tt.replace(/\s+/g, " ").trim()
        : takeLinks(tt).text;
      if (titleEditing.current && cleanTitle && cleanTitle !== t.title)
        req.title = cleanTitle;
      if (notesEditing.current && nn !== t.notes) req.notes = nn;
      if (draftEditing.current && dd !== t.draft) req.draft = dd;
      return Object.keys(req).length ? req : null;
    };
    const pendingLinks = () =>
      titleEditing.current ? takeLinks(latest.current.title).urls : [];
    const onUnload = () => {
      const req = pendingChanges(true);
      if (req) api.updateTaskOnUnload(latest.current.task.id, req);
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      const req = pendingChanges(false);
      const taskId = latest.current.task.id;
      if (req) void api.updateTask(taskId, req).catch(() => {});
      for (const text of pendingLinks())
        void api.addAttachment(taskId, { text }).catch(() => {});
    };
  }, [titleEditing, notesEditing, draftEditing]);

  const sendComment = async () => {
    const text = comment.trim();
    if (!text) return;
    if (await act.run(api.addComment(task.id, text))) setComment("");
  };

  const projects = app.projects.filter(
    (p) => p.status !== "archived" || p.id === task.projectId,
  );
  const projectStages = app.project(task.projectId)?.stages ?? [];
  const dueParts = task.dueDate ? dateParts(task.dueDate) : null;
  const shownHistory = showAllHistory ? history : history.slice(0, 8);

  return (
    <>
      <div className="task-panel-head">
        <nav className="task-crumbs" aria-label="Task location">
          <Link to={project.isInbox ? "/projects" : `/projects/${project.id}`}>
            {projectLabel(project)}
          </Link>
          {stage && (
            <>
              <Icon name="chevronRight" size={12} />
              <span>{stage.name}</span>
            </>
          )}
          {parent && (
            <>
              <Icon name="chevronRight" size={12} />
              <button
                type="button"
                className="link-btn"
                onClick={() => openTask(parent.id)}
              >
                {parent.title}
              </button>
            </>
          )}
        </nav>
        <span className="spacer" />
        <StarButton
          task={task}
          size={16}
          className="panel-star"
          onToggle={() => void act.toggleStar(task)}
        />
        <button
          type="button"
          className="task-id"
          title="Copy the task's id, to name it to Claude or in search"
          aria-label={`Copy task id ${shortId(task.id)}`}
          onClick={() =>
            void copyText(`#${shortId(task.id)}`, "Task id copied")
          }
        >
          #{shortId(task.id)}
        </button>
        <IconButton
          label="Delete task"
          danger
          onClick={async () => {
            if (await act.remove(task)) onClose();
          }}
        >
          <Icon name="trash" size={15} />
        </IconButton>
        <IconButton label="Close panel (Esc)" onClick={onClose}>
          <Icon name="x" size={16} />
        </IconButton>
      </div>

      <div className="task-panel-body">
        <div className="task-panel-title">
          <TaskCheck
            status={task.status}
            title={task.title}
            repeating={task.recurrence !== null}
            onToggle={() => void act.toggleDone(task)}
          />
          <textarea
            ref={titleRef}
            className={"title-input" + (closed ? " closed" : "")}
            aria-label="Title"
            rows={1}
            value={title.draft}
            onFocus={() => title.setEditing(true)}
            onChange={(e) => title.setDraft(e.target.value)}
            onPaste={pasteIntoTitle}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                cancelTitle.current = true;
                title.setDraft(task.title);
                e.currentTarget.blur();
              }
            }}
          />
        </div>

        <JiraDoneSuggestion task={task} variant="banner" />

        <div className="props">
          <Prop label="Status" icon="checkCircle" htmlFor={`${id}-status`}>
            <select
              id={`${id}-status`}
              value={task.status}
              onChange={(e) =>
                void act.setStatus(
                  task.id,
                  e.target.value as (typeof TASK_STATUSES)[number],
                )
              }
            >
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Prop>

          {!closed && (
            <Prop label="Waiting on" icon="hourglass" htmlFor={`${id}-waiting`}>
              <WaitingOnField task={task} id={`${id}-waiting`} />
            </Prop>
          )}

          <Prop label="Focus" icon="timer">
            <FocusField
              id={`${id}-focus`}
              taskId={task.id}
              open={!closed}
              focusedSeconds={detail.focusedSeconds}
            />
          </Prop>

          <Prop label="Due" icon="calendar" htmlFor={`${id}-due`}>
            <div className="due-edit">
              <DraftInput
                id={`${id}-due`}
                type="date"
                aria-label="Due date"
                min={`${MIN_YEAR}-01-01`}
                max={`${MAX_YEAR}-12-31`}
                value={task.dueDate}
                // Every task has a due date: it can be moved, not cleared.
                validate={(v) =>
                  v ? checkDate(v) : "Every task needs a due date."
                }
                onReject={(m) => toast(m, { isError: true })}
                onCommit={(v) => void act.setDue(task.id, v)}
              />
              <DraftInput
                type="time"
                aria-label="Due time"
                value={task.dueTime ?? ""}
                onReject={(m) => toast(m, { isError: true })}
                onCommit={(v) => void update({ dueTime: v || null })}
              />
              {parked ? (
                <SomedayBadge date={task.dueDate} />
              ) : (
                <DueBadge date={task.dueDate} time={null} closed={closed} />
              )}
            </div>
            {parked && (
              <div className="postpone-row" role="group" aria-label="Schedule">
                <span className="someday-note muted">
                  In Someday: not due until scheduled.
                </span>
                {scheduleChoices(app.today).map((c) => (
                  <Button
                    key={c.label}
                    small
                    variant="ghost"
                    aria-label={scheduleLabel(c)}
                    onClick={() => void act.schedule(task.id, c.date)}
                  >
                    {c.label}
                  </Button>
                ))}
                <Button
                  small
                  variant="ghost"
                  icon="calendar"
                  onClick={() => setScheduling(true)}
                >
                  Schedule…
                </Button>
              </div>
            )}
            {!closed && !parked && (
              <div className="postpone-row" role="group" aria-label="Postpone">
                {postponeChoices(app.today).map((c) => (
                  <Button
                    key={c.label}
                    small
                    variant="ghost"
                    onClick={() => void act.postpone(task.id, c.by)}
                  >
                    {c.label}
                  </Button>
                ))}
                <Button
                  small
                  variant="ghost"
                  icon="calendar"
                  onClick={() => setPicking(true)}
                >
                  Pick date
                </Button>
                <Button
                  small
                  variant="ghost"
                  icon="cloud"
                  title="Park it: keep it, but not due until scheduled"
                  onClick={() => void act.moveToSomeday(task.id)}
                >
                  Someday
                </Button>
              </div>
            )}
          </Prop>

          <Prop label="Reminder" icon="bell" htmlFor={`${id}-reminder`}>
            <div className="due-edit">
              <DraftInput
                id={`${id}-reminder`}
                type="datetime-local"
                min={`${MIN_YEAR}-01-01T00:00`}
                max={`${MAX_YEAR}-12-31T23:59`}
                value={task.reminderAt ?? ""}
                validate={checkDateTime}
                onReject={(m) => toast(m, { isError: true })}
                onCommit={(v) =>
                  void update({ reminderAt: v ? v.slice(0, 16) : null })
                }
              />
              {task.reminderAt && (
                <IconButton
                  label="Clear reminder"
                  onClick={() => void update({ reminderAt: null })}
                >
                  <Icon name="x" size={14} />
                </IconButton>
              )}
            </div>
          </Prop>

          <Prop label="Project" icon="folder" htmlFor={`${id}-project`}>
            <select
              id={`${id}-project`}
              value={task.projectId}
              disabled={!!parent}
              title={
                parent ? "Subtasks live in their parent's project" : undefined
              }
              onChange={(e) =>
                void act.move(task.id, {
                  projectId: e.target.value,
                  stageId: null,
                })
              }
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectLabel(p)}
                </option>
              ))}
            </select>
          </Prop>

          <Prop label="Stage" icon="layers" htmlFor={`${id}-stage`}>
            <select
              id={`${id}-stage`}
              value={task.stageId ?? ""}
              disabled={!!parent || projectStages.length === 0}
              onChange={(e) =>
                void act.move(task.id, { stageId: e.target.value || null })
              }
            >
              <option value="">
                {projectStages.length ? "No stage" : "No stages"}
              </option>
              {projectStages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Prop>

          <Prop label="People" icon="users" htmlFor={`${id}-people`}>
            <PeopleField
              id={`${id}-people`}
              people={people}
              onAdd={(pick) =>
                void act.run(
                  api.addPeople(task.id, {
                    personIds: pick.personId ? [pick.personId] : undefined,
                    handles: pick.handle ? [pick.handle] : undefined,
                  }),
                )
              }
              onRemove={(p) => void act.run(api.removePerson(task.id, p.id))}
              onTalkAbout={(p) => void talkAbout(task, p)}
            />
          </Prop>

          <Prop label="Repeat" icon="repeat">
            <RecurrenceField
              value={task.recurrence}
              defaultWeekday={task.dueDate ? isoWeekday(task.dueDate) : 1}
              defaultDay={dueParts?.day ?? 1}
              onChange={(recurrence) => void update({ recurrence })}
              onReject={(m) => toast(m, { isError: true })}
            />
            {task.recurrence && task.previous && (
              <p className="repeat-previous">
                <Icon name="checkCircle" size={12} />
                Previous occurrence
                {previousDate(task.previous) &&
                  ` (${shortDate(previousDate(task.previous)!, app.today)})`}{" "}
                done
                {task.previous.completedAt &&
                  ` ${relativeTime(task.previous.completedAt)}`}
                .{" "}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => openTask(task.previous!.id)}
                >
                  Open
                </button>
              </p>
            )}
          </Prop>

          <Prop label="Links" icon="paperclip" htmlFor={`${id}-att`}>
            <AttachmentsField
              id={`${id}-att`}
              attachments={task.attachments}
              onAdd={(input) => act.run(api.addAttachment(task.id, input))}
              onRemove={(a) => void act.run(api.removeAttachment(a.id))}
              onSetStatus={(a, status) =>
                act.run(api.setAttachmentStatus(a.id, status))
              }
            />
          </Prop>
        </div>

        <BlockersSection detail={detail} />

        <section className="panel-section" aria-labelledby={`${id}-notes-h`}>
          <h3 id={`${id}-notes-h`} className="panel-section-title">
            Notes
          </h3>
          <MentionTextarea
            className="notes-input"
            aria-labelledby={`${id}-notes-h`}
            placeholder="Add notes… (@ to mention someone)"
            value={notes.draft}
            onFocus={() => notes.setEditing(true)}
            onChange={notes.setDraft}
            onBlur={commitNotes}
          />
        </section>

        <section className="panel-section" aria-labelledby={`${id}-draft-h`}>
          <div className="panel-section-head">
            <h3 id={`${id}-draft-h`} className="panel-section-title">
              Draft
            </h3>
            {pasteText.draft.trim() && (
              <Button
                small
                variant="ghost"
                icon="copy"
                onClick={() => void copyText(pasteText.draft, "Draft copied")}
              >
                Copy
              </Button>
            )}
          </div>
          <textarea
            className="notes-input draft-input"
            aria-labelledby={`${id}-draft-h`}
            placeholder="Prepare text to paste later (a message, a reply)… It shows on the task's row with a copy button."
            value={pasteText.draft}
            onFocus={() => pasteText.setEditing(true)}
            onChange={(e) => pasteText.setDraft(e.target.value)}
            onBlur={commitPasteText}
          />
        </section>

        {!parent && (
          <section className="panel-section" aria-labelledby={`${id}-sub-h`}>
            <h3 id={`${id}-sub-h`} className="panel-section-title">
              Subtasks
              {subtasks.length > 0 && (
                <span className="muted">
                  {" "}
                  {subtasks.filter((s) => s.status === "done").length}/
                  {subtasks.length}
                </span>
              )}
            </h3>
            {subtasks.length > 0 && (
              <ul className="subtask-list">
                {subtasks.map((s) => (
                  <li
                    key={s.id}
                    className={
                      "subtask" + (isClosed(s.status) ? " closed" : "")
                    }
                  >
                    <TaskCheck
                      status={s.status}
                      title={s.title}
                      onToggle={() => void act.toggleDone(s)}
                    />
                    <button
                      type="button"
                      className="subtask-title"
                      onClick={() => openTask(s.id)}
                    >
                      {s.title}
                    </button>
                    <DueBadge
                      date={s.dueDate}
                      time={s.dueTime}
                      closed={isClosed(s.status)}
                    />
                  </li>
                ))}
              </ul>
            )}
            <QuickAdd
              className="quick-add-inline"
              projectId={task.projectId}
              parentId={task.id}
              label="Add a subtask"
              placeholder="Add a subtask"
              draft={subtaskDraft}
              onDraftChange={onSubtaskDraftChange}
            />
            <div className="subtask-tools">
              <Button
                small
                variant="ghost"
                icon="list"
                onClick={() => setChecklistOpen(true)}
              >
                Add checklist…
              </Button>
              {canSaveChecklist && (
                <Button
                  small
                  variant="ghost"
                  icon="download"
                  onClick={() => setSavingChecklist(true)}
                >
                  Save subtasks as checklist
                </Button>
              )}
            </div>
            <ChecklistPicker
              open={checklistOpen}
              taskId={task.id}
              taskTitle={task.title}
              onClose={() => setChecklistOpen(false)}
            />
            <SaveChecklistModal
              open={savingChecklist}
              taskId={task.id}
              taskTitle={task.title}
              onClose={() => setSavingChecklist(false)}
            />
          </section>
        )}

        <section className="panel-section" aria-labelledby={`${id}-com-h`}>
          <h3 id={`${id}-com-h`} className="panel-section-title">
            Comments
          </h3>
          {comments.length > 0 && (
            <ul className="comment-list">
              {comments.map((c) => (
                <li key={c.id} className="comment">
                  <div className="comment-meta">
                    <strong>
                      {c.actor === "mcp"
                        ? "AI (MCP)"
                        : c.actor === "import"
                          ? "Import"
                          : "You"}
                    </strong>
                    <time
                      dateTime={c.createdAt}
                      title={formatInstant(c.createdAt)}
                    >
                      {relativeTime(c.createdAt)}
                    </time>
                  </div>
                  <div className="comment-text">{c.text}</div>
                </li>
              ))}
            </ul>
          )}
          <div className="comment-add">
            <MentionTextarea
              aria-label="Add a comment"
              placeholder="Write a comment… (⌘Enter to send)"
              value={comment}
              onChange={setComment}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void sendComment();
                }
              }}
            />
            <Button
              small
              variant="primary"
              disabled={!comment.trim()}
              onClick={() => void sendComment()}
            >
              Comment
            </Button>
          </div>
        </section>

        <section className="panel-section" aria-labelledby={`${id}-hist-h`}>
          <h3 id={`${id}-hist-h`} className="panel-section-title">
            History
          </h3>
          <HistoryList events={shownHistory} />
          {history.length > shownHistory.length && (
            <Button
              small
              variant="ghost"
              onClick={() => setShowAllHistory(true)}
            >
              Show all {history.length}
            </Button>
          )}
          <p className="task-stamps muted">
            Created {formatInstant(task.createdAt)} · Updated{" "}
            {relativeTime(task.updatedAt)}
            {task.completedAt &&
              ` · Completed ${formatInstant(task.completedAt)}`}
          </p>
        </section>
      </div>

      <DatePickModal
        open={picking}
        title="Postpone to"
        initial={task.dueDate}
        onClose={() => setPicking(false)}
        onPick={(to) => void act.postpone(task.id, { to })}
      />
      <DatePickModal
        open={scheduling}
        title="Schedule for"
        initial={app.today}
        confirmLabel="Schedule"
        onClose={() => setScheduling(false)}
        onPick={(date) => void act.schedule(task.id, date)}
      />
    </>
  );
}

/** Add a task to the 1:1 list with a person (a talking point linked to it). */
function useTalkAbout() {
  const act = useTaskActions();
  return (task: Pick<TaskView, "id">, person: Pick<Person, "id" | "name">) =>
    act.run(
      api.addTalkingPoint(person.id, { taskId: task.id }),
      `Added to the 1:1 with ${person.name}`,
    );
}

/**
 * Who a task waits on: one person picked with the `@` autocomplete (a new
 * name creates them). Picking someone makes the task waiting; removing them
 * keeps it waiting on nobody named. Says how long it has waited.
 */
function WaitingOnField({ task, id }: { task: TaskView; id: string }) {
  const app = useAppData();
  const act = useTaskActions();
  const talkAbout = useTalkAbout();
  const current = task.waitingOn ? app.person(task.waitingOn) : undefined;
  const days =
    task.status === "waiting"
      ? waitingDays(task.waitingSince, app.today)
      : null;
  const setWaitingOn = (waitingOn: ID | null) =>
    act.run(api.updateTask(task.id, { waitingOn }));
  return (
    <div className="waiting-edit">
      <PeopleField
        id={id}
        people={current ? [current] : []}
        inputLabel="Waiting on"
        placeholder="@ Someone to wait on"
        morePlaceholder="Change…"
        removeLabel={(p) => `Stop waiting on ${p.name}`}
        onAdd={async (pick) => {
          let personId = pick.personId;
          if (!personId && pick.handle) {
            const created = await act.run(
              api.createPerson({
                name: nameFromHandle(pick.handle),
                handle: pick.handle,
              }),
            );
            personId = created?.id;
          }
          if (personId) await setWaitingOn(personId);
        }}
        onRemove={() => void setWaitingOn(null)}
        onTalkAbout={(p) => void talkAbout(task, p)}
      />
      {days !== null && (
        <span className="waiting-since">
          {days === 0
            ? "Waiting since today"
            : `Waiting for ${plural(days, "day")}`}
        </span>
      )}
    </div>
  );
}
