import { useId, useMemo, useState } from "react";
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
}

/**
 * One line, parsed as you type (core's quick-add parser, the same one the
 * host uses): `@name` people, `#project`, `/stage`, dates like `tomorrow`,
 * `fri`, `+3d`, `15.12`, a time, and URLs as attachments. The preview shows
 * what was understood before Enter saves it.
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
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(
    () =>
      line.trim() ? parseQuickAdd(line, app.quickAddContext(projectId)) : null,
    [line, app, projectId],
  );
  const impliedProject =
    parsed && !parsed.projectId && projectId ? app.project(projectId) : null;

  const submit = async () => {
    if (!line.trim() || busy) return;
    setBusy(true);
    try {
      const res = await api.quickAdd({
        line,
        projectId: projectId ?? undefined,
        stageId,
        parentId,
      });
      setLine("");
      if (res.task) {
        const task = res.task;
        toast(`Added "${task.title}"`, {
          action: { label: "Open", onClick: () => openTask(task.id) },
        });
        onAdded?.(task);
      }
    } catch (err) {
      toast(errorMessage(err), { isError: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={"quick-add" + (className ? ` ${className}` : "")}>
      <div className="quick-add-row">
        <Icon name="plus" size={16} className="quick-add-icon" />
        <input
          type="text"
          aria-label={label}
          aria-describedby={parsed ? previewId : undefined}
          placeholder={placeholder}
          value={line}
          autoFocus={autoFocus}
          disabled={busy}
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
          {parsed.tokens.map((t, i) => (
            <span
              key={`${t.kind}-${i}`}
              className={`token token-${t.kind}`}
              title={`${t.text} → ${t.label}`}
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
