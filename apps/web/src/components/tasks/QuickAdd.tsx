import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { TaskView } from "@taskbook/contracts";
import {
  isQuickAddBatch,
  parseQuickAdd,
  quickAddLineDone,
  QUICK_ADD_MAX_LINES,
  splitLines,
  splitQuickAddLines,
  type ID,
} from "@taskbook/core";
import { api, errorMessage } from "../../lib/api";
import { projectLabel, useAppData } from "../../lib/appData";
import { plural } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { Icon } from "../ui/Icon";
import { useToast } from "../ui/Toast";
import { QuickAddBatchRow, QuickTokens } from "./QuickAddPreview";

interface QuickAddProps {
  /** The list it sits in: used when the line names no `#project`. */
  projectId?: ID | null;
  stageId?: ID | null;
  parentId?: ID | null;
  placeholder?: string;
  autoFocus?: boolean;
  /** Called with the created tasks (e.g. to close a dialog). */
  onAdded?: (tasks: TaskView[]) => void;
  /** Escape in an empty field. */
  onCancel?: () => void;
  className?: string;
  label?: string;
}

/**
 * One line, parsed as you type (core's quick-add parser, the same one the
 * host uses): `@name` people, `#project`, `/stage`, dates like `tomorrow`,
 * `fri`, `+3d`, `15.12`, a time, a repeat (`every monday`, `co 2 tygodnie`,
 * shown in the words task rows use) and URLs as attachments. The preview shows
 * what was understood before Enter saves it.
 *
 * Several lines (a pasted list, or Shift+Enter) are a batch: one task per
 * non-empty line, list markers stripped and `[x]` read as done (core
 * `quickAddLines.ts`). The preview lists them, each removable, with a
 * project for the lines that name none; Enter creates them all in one
 * request.
 *
 * In a subtask list (`parentId`) the subtask lives in its parent's project
 * and stage, so `#project` and `/stage` are not read there: the line is
 * parsed without them and saved with exactly what the preview shows.
 */
export function QuickAdd({
  projectId = null,
  stageId = null,
  parentId = null,
  placeholder = "Add a task: Send deck @jess #alpha tomorrow 15:00",
  autoFocus = false,
  onAdded,
  onCancel,
  className,
  label = "Quick add a task",
}: QuickAddProps) {
  const app = useAppData();
  const toast = useToast();
  const { openTask } = useTaskPanel();
  const previewId = useId();
  const projectFieldId = useId();
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const subtask = parentId !== null;
  const batch = isQuickAddBatch(line);
  // Line breaks with nothing to add ("-\n-"): no preview, no button.
  const empty = !line.trim() || (!batch && /[\r\n]/.test(line));

  // The project for batch lines without `#project`: the list's, by default.
  const [batchProject, setBatchProject] = useState<ID | "">(projectId ?? "");
  useEffect(() => setBatchProject(projectId ?? ""), [projectId]);
  const listProject = subtask ? null : batchProject || null;
  // The list's stage only goes with the list's own project.
  const listStage = listProject === projectId ? stageId : null;

  const parsed = useMemo(() => {
    if (batch || empty) return null;
    const ctx = app.quickAddContext(projectId);
    return parseQuickAdd(
      line,
      subtask ? { ...ctx, projects: [], stages: [] } : ctx,
    );
  }, [batch, empty, line, app, projectId, subtask]);
  const impliedProject =
    parsed && !subtask && !parsed.projectId && projectId
      ? app.project(projectId)
      : null;
  const impliedStage =
    parsed &&
    !subtask &&
    !parsed.stageId &&
    stageId &&
    (!parsed.projectId || parsed.projectId === projectId)
      ? app.stage(stageId)
      : undefined;

  const rows = useMemo(() => {
    if (!batch) return null;
    const ctx = app.quickAddContext(listProject);
    const c = subtask ? { ...ctx, projects: [], stages: [] } : ctx;
    return splitQuickAddLines(line).map((l) => {
      const parsed = parseQuickAdd(l.text, c);
      // A ticked line that repeats starts open (as the host creates it).
      return { ...l, done: quickAddLineDone(l, parsed), parsed };
    });
  }, [batch, line, app, listProject, subtask]);
  const tooMany = rows !== null && rows.length > QUICK_ADD_MAX_LINES;
  const batchProjects = useMemo(
    () =>
      app.projects.filter(
        (p) => !p.isInbox && (p.status !== "archived" || p.id === batchProject),
      ),
    [app.projects, batchProject],
  );

  // The field grows with its content (wrapped lines too), up to 8 lines.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "";
    if (!line || !el.scrollHeight) return;
    const css = getComputedStyle(el);
    const lineHeight = parseFloat(css.lineHeight) || 20;
    const padding =
      (parseFloat(css.paddingTop) || 0) + (parseFloat(css.paddingBottom) || 0);
    el.style.height = `${Math.min(el.scrollHeight, lineHeight * 8 + padding)}px`;
  }, [line]);

  const focusField = () => {
    // Focus must never fall to <body>, where the next "n" would open the
    // quick-add dialog.
    if (inputRef.current?.isConnected) inputRef.current.focus();
  };

  const added = (tasks: TaskView[]) => {
    setLine("");
    const [first] = tasks;
    if (tasks.length === 1 && first) {
      toast(`Added "${first.title}"`, {
        action: { label: "Open", onClick: () => openTask(first.id) },
      });
    } else if (tasks.length > 1) {
      toast(`Added ${plural(tasks.length, "task")}`);
    }
    if (tasks.length) onAdded?.(tasks);
  };

  const submitBatch = async () => {
    if (!rows || rows.length === 0) return;
    if (tooMany) {
      toast(
        `At most ${QUICK_ADD_MAX_LINES} tasks at once: remove ${rows.length - QUICK_ADD_MAX_LINES} lines.`,
        { isError: true },
      );
      return;
    }
    const untitled = rows.findIndex((r) => !r.parsed.title);
    if (untitled >= 0) {
      toast(`Line ${untitled + 1} has nothing left for a title.`, {
        isError: true,
      });
      return;
    }
    const source = splitLines(line);
    const res = await api.quickAddBatch({
      lines: rows.map((r) => source[r.index] ?? r.text),
      projectId: listProject ?? undefined,
      stageId: listStage,
      parentId,
    });
    added(res.tasks ?? []);
  };

  const submitOne = async () => {
    if (!parsed) return;
    const task = subtask
      ? await api.createTask({
          title: parsed.title,
          parentId,
          dueDate: parsed.dueDate,
          dueTime: parsed.dueTime,
          recurrence: parsed.recurrence,
          handles: parsed.people.map((p) => p.handle),
          attachments: parsed.attachments,
        })
      : (
          await api.quickAdd({
            line,
            projectId: projectId ?? undefined,
            stageId,
            parentId,
          })
        ).task;
    added(task ? [task] : []);
  };

  const submit = async () => {
    if (empty || busy) return;
    setBusy(true);
    try {
      await (batch ? submitBatch() : submitOne());
    } catch (err) {
      toast(errorMessage(err), { isError: true });
    } finally {
      setBusy(false);
      focusField();
    }
  };

  /** Take source line `index` out; a list stays a list down to one row. */
  const removeLine = (index: number) => {
    let next = splitLines(line)
      .filter((_, i) => i !== index)
      .join("\n");
    if (splitQuickAddLines(next).length === 0) next = "";
    else if (!isQuickAddBatch(next)) next += "\n";
    setLine(next);
    focusField();
  };

  return (
    <div className={"quick-add" + (className ? ` ${className}` : "")}>
      <div className="quick-add-row">
        <Icon name="plus" size={16} className="quick-add-icon" />
        <textarea
          ref={inputRef}
          rows={1}
          aria-label={label}
          aria-busy={busy || undefined}
          aria-describedby={parsed || rows ? previewId : undefined}
          placeholder={placeholder}
          value={line}
          autoFocus={autoFocus}
          readOnly={busy}
          spellCheck={false}
          onChange={(e) => setLine(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              // Still composing (an IME); Safari reports keyCode 229.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              void submit();
            } else if (e.key === "Escape") {
              if (line) {
                e.stopPropagation();
                setLine("");
              } else onCancel?.();
            }
          }}
        />
        {!empty && (
          <button
            type="button"
            className="btn primary small"
            onClick={() => void submit()}
            disabled={busy || tooMany}
          >
            {rows ? `Add ${plural(rows.length, "task")}` : "Add"}
          </button>
        )}
      </div>
      {parsed && (
        <div className="quick-preview" id={previewId} aria-live="polite">
          <span className="quick-preview-title">
            {parsed.title || <em className="muted">No title</em>}
          </span>
          <QuickTokens
            parsed={parsed}
            impliedProject={impliedProject}
            impliedStage={impliedStage}
          />
        </div>
      )}
      {rows && rows.length > 0 && (
        <div className="quick-batch" id={previewId}>
          <div className="quick-batch-head">
            <strong aria-live="polite">{plural(rows.length, "task")}</strong>
            {!subtask && (
              <label className="quick-batch-project" htmlFor={projectFieldId}>
                Project for lines without <code>#project</code>
                <select
                  id={projectFieldId}
                  value={batchProject}
                  onChange={(e) => setBatchProject(e.target.value)}
                >
                  <option value="">
                    {app.inbox ? projectLabel(app.inbox) : "Inbox"}
                  </option>
                  {batchProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {projectLabel(p)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {tooMany && (
            <p className="quick-batch-error" role="alert">
              At most {QUICK_ADD_MAX_LINES} tasks at once: this list has{" "}
              {rows.length}. Remove{" "}
              {plural(rows.length - QUICK_ADD_MAX_LINES, "line")} to add it.
            </p>
          )}
          <ul className="quick-batch-rows" aria-label="Tasks to add">
            {rows.map((r, i) => (
              <QuickAddBatchRow
                key={r.index}
                number={i + 1}
                title={r.parsed.title}
                done={r.done}
                parsed={r.parsed}
                impliedProject={
                  !subtask && !r.parsed.projectId && listProject
                    ? app.project(listProject)
                    : null
                }
                impliedStage={
                  !subtask &&
                  listStage &&
                  !r.parsed.stageId &&
                  (!r.parsed.projectId || r.parsed.projectId === listProject)
                    ? app.stage(listStage)
                    : null
                }
                onRemove={() => removeLine(r.index)}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
