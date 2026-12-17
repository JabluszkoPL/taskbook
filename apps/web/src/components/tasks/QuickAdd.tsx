import { useId, useMemo, useRef, useState } from "react";
import type { TaskView } from "@taskbook/contracts";
import {
  parseQuickAdd,
  type AttachmentKind,
  type ID,
  type QuickAddTokenKind,
} from "@taskbook/core";
import { api, errorMessage } from "../../lib/api";
import { projectLabel, useAppData } from "../../lib/appData";
import { dueLabel } from "../../lib/format";
import { useTaskPanel } from "../../lib/panel";
import { Icon, type IconName } from "../ui/Icon";
import { useToast } from "../ui/Toast";
import { ATTACHMENT_KIND_LABEL } from "./bits";

const TOKEN_ICON: Record<QuickAddTokenKind, IconName> = {
  project: "folder",
  stage: "layers",
  date: "calendar",
  time: "clock",
  repeat: "repeat",
  someday: "cloud",
  person: "user",
  attachment: "paperclip",
};

interface QuickAddProps {
  /** The list it sits in: used when the line names no `#project`. */
  projectId?: ID | null;
  stageId?: ID | null;
  parentId?: ID | null;
  placeholder?: string;
  autoFocus?: boolean;
  /** Called with the created task (e.g. to close a dialog). */
  onAdded?: (task: TaskView) => void;
  /** Escape in an empty field. */
  onCancel?: () => void;
  className?: string;
  label?: string;
  /** Park what is added in Someday (the Someday view). */
  park?: boolean;
}

/**
 * One line, parsed as you type (core's quick-add parser, the same one the
 * host uses): `@name` people, `#project`, `/stage`, dates like `tomorrow`,
 * `fri`, `+3d`, `15.12`, a time, a repeat (`every monday`, `co 2 tygodnie`,
 * shown in the words task rows use), `someday` / `kiedyś` as the last word
 * (parks it in Someday) and URLs as attachments. The preview shows what was
 * understood before Enter saves it; a parked task shows "Someday" instead
 * of the implied date.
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
  park = false,
}: QuickAddProps) {
  const app = useAppData();
  const toast = useToast();
  const { openTask } = useTaskPanel();
  const previewId = useId();
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const subtask = parentId !== null;

  // What is sent and how it reads: with `park`, a line not already ending
  // in "someday" gets it, so the preview and the host agree.
  const { parsed, sent } = useMemo(() => {
    if (!line.trim()) return { parsed: null, sent: line };
    const ctx = app.quickAddContext(projectId);
    const read = (l: string) =>
      parseQuickAdd(l, subtask ? { ...ctx, projects: [], stages: [] } : ctx);
    const first = read(line);
    if (!park || first.someday) return { parsed: first, sent: line };
    const parked = `${line} someday`;
    return { parsed: read(parked), sent: parked };
  }, [line, app, projectId, subtask, park]);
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

  const submit = async () => {
    if (!line.trim() || busy || !parsed) return;
    setBusy(true);
    try {
      const task = subtask
        ? await api.createTask({
            title: parsed.title,
            parentId,
            dueDate: parsed.dueDate,
            dueTime: parsed.dueTime,
            recurrence: parsed.recurrence,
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
      setLine("");
      if (task) {
        toast(`Added "${task.title}"`, {
          action: { label: "Open", onClick: () => openTask(task.id) },
        });
        onAdded?.(task);
      }
    } catch (err) {
      toast(errorMessage(err), { isError: true });
    } finally {
      setBusy(false);
      // Keep typing here: focus must never fall to <body>, where the next
      // "n" would open the quick-add dialog.
      if (inputRef.current?.isConnected) inputRef.current.focus();
    }
  };

  return (
    <div className={"quick-add" + (className ? ` ${className}` : "")}>
      <div className="quick-add-row">
        <Icon name="plus" size={16} className="quick-add-icon" />
        <input
          ref={inputRef}
          type="text"
          aria-label={label}
          aria-busy={busy || undefined}
          aria-describedby={parsed ? previewId : undefined}
          placeholder={placeholder}
          value={line}
          autoFocus={autoFocus}
          readOnly={busy}
          onChange={(e) => setLine(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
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
        {line.trim() && (
          <button
            type="button"
            className="btn primary small"
            onClick={() => void submit()}
            disabled={busy}
          >
            Add
          </button>
        )}
      </div>
      {parsed && (
        <div className="quick-preview" id={previewId} aria-live="polite">
          <span className="quick-preview-title">
            {parsed.title || <em className="muted">No title</em>}
          </span>
          {impliedProject && (
            <span className="token token-project token-implied">
              <Icon name="folder" size={12} />
              {projectLabel(impliedProject)}
            </span>
          )}
          {impliedStage && (
            <span className="token token-stage token-implied">
              <Icon name="layers" size={12} />
              {impliedStage.name}
            </span>
          )}
          {parsed.tokens
            // A parked task's date does not matter until it is scheduled.
            .filter((t) => !(parsed.someday && t.kind === "date" && !t.text))
            .map((t, i) => (
              <span
                key={`${t.kind}-${i}`}
                // An empty text is implied: no date typed means today.
                className={`token token-${t.kind}${t.text ? "" : " token-implied"}`}
                title={t.text ? `${t.text} → ${t.label}` : t.label}
              >
                <Icon name={TOKEN_ICON[t.kind]} size={12} />
                {t.kind === "date"
                  ? `${dueLabel(t.label, app.today)} (${t.label})`
                  : t.kind === "attachment"
                    ? (ATTACHMENT_KIND_LABEL[t.label as AttachmentKind] ??
                      t.label)
                    : t.label}
              </span>
            ))}
        </div>
      )}
    </div>
  );
}
