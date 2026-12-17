import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { TaskView } from "@taskbook/contracts";
import {
  duplicateProbe,
  isQuickAddBatch,
  parseQuickAdd,
  quickAddLineDone,
  QUICK_ADD_MAX_LINES,
  similarWithin,
  splitLines,
  splitQuickAddLines,
  type ID,
  type QuickAddResult,
} from "@taskbook/core";
import { api, errorMessage } from "../../lib/api";
import { projectLabel, useAppData } from "../../lib/appData";
import { plural } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { Icon } from "../ui/Icon";
import { useToast } from "../ui/Toast";
import {
  QuickAddBatchRow,
  QuickTokens,
  SimilarNotice,
} from "./QuickAddPreview";
import { similarQuery, useSimilarTasks } from "./useSimilarTasks";

interface QuickAddProps {
  /** The list it sits in: used when the line names no `#project`. */
  projectId?: ID | null;
  stageId?: ID | null;
  parentId?: ID | null;
  placeholder?: string;
  autoFocus?: boolean;
  /**
   * The line to start with (a `taskbook://add` link): its preview shows at
   * once and Enter saves it, as if it had been typed. With `draft`, the
   * caller sets the draft to it and this only puts the caret at its end.
   */
  initialLine?: string;
  /** Called with the created tasks (e.g. to close a dialog). */
  onAdded?: (tasks: TaskView[]) => void;
  /** What the toast's Open does; default: this page's task panel. */
  onOpen?: (id: ID) => void;
  /** Focus the field from outside (Mini Today, when its window shows). */
  inputRef?: RefObject<HTMLTextAreaElement>;
  /** Escape in an empty field. */
  onCancel?: () => void;
  /** After a duplicate warning's task was opened in the panel (e.g. to close a dialog). */
  onOpenTask?: (id: ID) => void;
  /**
   * The text, when the caller keeps it (a draft that outlives this field:
   * the dialog's, a subtask list's); with `onDraftChange`. Default: own state.
   */
  draft?: string;
  onDraftChange?: (line: string) => void;
  className?: string;
  label?: string;
  /** Park what is added in Someday (the Someday view). */
  park?: boolean;
}

/**
 * One line, parsed as you type (core's quick-add parser, the same one the
 * host uses): `@name` people, `#project`, `/stage`, dates like `tomorrow`,
 * `fri`, `+3d`, `15.12`, a time, a repeat (`every monday`, `co 2 tygodnie`,
 * shown in the words task rows use), a standalone `!` for the star and URLs
 * as attachments; `someday` / `kiedyś` as the last word parks it in
 * Someday. The preview shows what was understood before Enter saves it; a
 * parked task shows "Someday" instead of the implied date.
 *
 * Several lines (a pasted list, or Shift+Enter) are a batch: one task per
 * non-empty line, list markers stripped and `[x]` read as done (core
 * `quickAddLines.ts`). The preview lists them, each removable, with a
 * project for the lines that name none; Enter creates them all in one
 * request.
 *
 * While typing (and for every batch row), open tasks that look like the
 * same work show under the preview - same Jira key, same link or a similar
 * title (core `similar.ts`, asked of the host once typing pauses) - and a
 * batch row that repeats an earlier row says so. Each match opens in the
 * panel; none stops Enter from adding.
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
  initialLine = "",
  onAdded,
  onOpen,
  inputRef: outerRef,
  onCancel,
  onOpenTask,
  draft,
  onDraftChange,
  className,
  label = "Quick add a task",
  park = false,
}: QuickAddProps) {
  const app = useAppData();
  const toast = useToast();
  const { openTask } = useTaskPanel();
  const previewId = useId();
  const projectFieldId = useId();
  const similarId = useId();
  const [ownLine, setOwnLine] = useState(initialLine);
  const line = draft ?? ownLine;
  const setLine = (next: string) => {
    if (draft === undefined) setOwnLine(next);
    onDraftChange?.(next);
  };
  const [busy, setBusy] = useState(false);
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const inputRef = outerRef ?? ownRef;
  // A prefilled line gets the caret at its end, ready for more or Enter.
  useEffect(() => {
    const input = inputRef.current;
    if (!initialLine || !input) return;
    input.setSelectionRange(input.value.length, input.value.length);
  }, [initialLine, inputRef]);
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

  // What is sent and how it reads: with `park`, a line not already ending
  // in "someday" gets it, so the preview and the host agree.
  const parkedLine = useCallback(
    (l: string, read: (l: string) => QuickAddResult) => {
      const first = read(l);
      if (!park || first.someday) return { parsed: first, sent: l };
      const parked = `${l} someday`;
      return { parsed: read(parked), sent: parked };
    },
    [park],
  );
  const { parsed, sent } = useMemo(() => {
    if (batch || empty) return { parsed: null, sent: line };
    const ctx = app.quickAddContext(projectId);
    return parkedLine(line, (l) =>
      parseQuickAdd(l, subtask ? { ...ctx, projects: [], stages: [] } : ctx),
    );
  }, [batch, empty, line, app, projectId, subtask, parkedLine]);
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
      const { parsed, sent } = parkedLine(l.text, (t) => parseQuickAdd(t, c));
      // A ticked line that repeats starts open (as the host creates it).
      return {
        ...l,
        done: quickAddLineDone(l, parsed),
        parsed,
        parked: sent !== l.text,
      };
    });
  }, [batch, line, app, listProject, subtask, parkedLine]);
  const tooMany = rows !== null && rows.length > QUICK_ADD_MAX_LINES;

  // Duplicate warnings: open tasks like each line, and earlier batch rows.
  const queries = useMemo(
    () =>
      parsed
        ? [similarQuery(parsed)]
        : rows && !tooMany
          ? rows.map((r) => similarQuery(r.parsed))
          : null,
    [parsed, rows, tooMany],
  );
  const similarTo = useSimilarTasks(queries);
  const sameAs = useMemo(
    () =>
      rows && !tooMany
        ? similarWithin(
            rows.map((r) =>
              duplicateProbe(r.parsed.title, r.parsed.attachments),
            ),
          )
        : [],
    [rows, tooMany],
  );
  const rowWarnings = (rows ?? []).map((_, i) => ({
    similar: queries?.[i] ? similarTo(queries[i]) : [],
    sameAsLines: (sameAs[i] ?? []).map((j) => j + 1),
  }));
  const flagged = rowWarnings.filter(
    (w) => w.similar.length > 0 || w.sameAsLines.length > 0,
  ).length;
  const openMatch = (id: ID) => {
    openTask(id);
    onOpenTask?.(id);
  };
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
  }, [line, inputRef]);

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
        action: {
          label: "Open",
          onClick: () => (onOpen ?? openTask)(first.id),
        },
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
      lines: rows.map((r) => {
        const l = source[r.index] ?? r.text;
        return r.parked ? `${l} someday` : l;
      }),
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
          starred: parsed.starred,
          // Absent: a subtask of a parked task is parked with it.
          ...(parsed.someday ? { someday: true } : {}),
          handles: parsed.people.map((p) => p.handle),
          attachments: parsed.attachments,
        })
      : (
          await api.quickAdd({
            line: sent,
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
          aria-describedby={
            parsed ? `${previewId} ${similarId}` : rows ? previewId : undefined
          }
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
      {parsed && queries?.[0] && (
        <div id={similarId} role="status">
          <SimilarNotice similar={similarTo(queries[0])} onOpen={openMatch} />
        </div>
      )}
      {rows && rows.length > 0 && (
        <div className="quick-batch" id={previewId}>
          <div className="quick-batch-head">
            <span className="quick-batch-count">
              <strong aria-live="polite">{plural(rows.length, "task")}</strong>
              <span role="status" className="quick-batch-flagged">
                {flagged > 0 && ` · ${plural(flagged, "possible duplicate")}`}
              </span>
            </span>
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
            {rows.map((r, i) => {
              const { similar, sameAsLines } = rowWarnings[i]!;
              return (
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
                >
                  {(similar.length > 0 || sameAsLines.length > 0) && (
                    <SimilarNotice
                      similar={similar}
                      sameAsLines={sameAsLines}
                      onOpen={openMatch}
                    />
                  )}
                </QuickAddBatchRow>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
