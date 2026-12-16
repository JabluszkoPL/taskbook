import { useId, useState, type ClipboardEvent } from "react";
import type { AttachmentInput } from "@taskbook/contracts";
import {
  JIRA_STATUS_MAX,
  attachmentLabel,
  detectAttachment,
  type Attachment,
  type ID,
} from "@taskbook/core";
import { Button } from "../ui/Button";
import { ATTACHMENT_KIND_LABEL, AttachmentChip } from "./bits";

interface AttachmentsFieldProps {
  attachments: Attachment[];
  onAdd: (input: AttachmentInput) => Promise<unknown> | void;
  onRemove: (attachment: Attachment) => void;
  /** Set (or clear, with "") a Jira attachment's ticket status by hand. */
  onSetStatus?: (
    attachment: Attachment,
    status: string,
  ) => Promise<unknown> | void;
  id?: string;
  placeholder?: string;
}

/** Common Jira workflow names, offered while typing a status. */
const STATUS_SUGGESTIONS = [
  "To Do",
  "In Progress",
  "Code Review",
  "In QA",
  "Blocked",
  "Done",
];

/**
 * Attachment chips plus a field that takes a pasted URL, Jira key or
 * `#channel`. A paste that is recognised is added at once; typed text shows
 * what it will become (Slack message / channel, Jira, link) and Enter adds it.
 */
export function AttachmentsField({
  attachments,
  onAdd,
  onRemove,
  onSetStatus,
  id,
  placeholder = "Paste a link, Jira key or #channel",
}: AttachmentsFieldProps) {
  const [text, setText] = useState("");
  const detected = text.trim() ? detectAttachment(text) : null;
  const statusId = useId();
  const [editing, setEditing] = useState<ID | null>(null);
  const [statusText, setStatusText] = useState("");
  const editingAtt = attachments.find((a) => a.id === editing) ?? null;

  const startEdit = (a: Attachment) => {
    setEditing(a.id);
    setStatusText(a.status);
  };
  const saveStatus = async (value: string) => {
    if (!editingAtt || !onSetStatus) return;
    const a = editingAtt;
    setEditing(null);
    await onSetStatus(a, value.trim());
  };

  const add = async (value: string) => {
    if (!detectAttachment(value)) return;
    setText("");
    await onAdd({ text: value.trim() });
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = (
      e.clipboardData.getData("text/plain") || e.clipboardData.getData("text")
    ).trim();
    if (!text && detectAttachment(pasted)) {
      e.preventDefault();
      void add(pasted);
    }
  };

  return (
    <div className="attachments-field">
      {attachments.length > 0 && (
        <div className="att-list">
          {attachments.map((a) => (
            <AttachmentChip
              key={a.id}
              attachment={a}
              onRemove={() => onRemove(a)}
              onEditStatus={
                onSetStatus && a.kind === "jira"
                  ? () => startEdit(a)
                  : undefined
              }
            />
          ))}
        </div>
      )}
      {editingAtt && (
        <form
          className="jira-status-edit"
          onSubmit={(e) => {
            e.preventDefault();
            void saveStatus(statusText);
          }}
        >
          <label htmlFor={`${statusId}-input`}>
            {attachmentLabel(editingAtt)} status
          </label>
          <input
            id={`${statusId}-input`}
            type="text"
            list={`${statusId}-list`}
            placeholder="As in Jira, e.g. In Progress"
            maxLength={JIRA_STATUS_MAX}
            autoFocus
            value={statusText}
            onChange={(e) => setStatusText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setEditing(null);
              }
            }}
          />
          <datalist id={`${statusId}-list`}>
            {STATUS_SUGGESTIONS.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <Button small variant="primary" type="submit">
            Save
          </Button>
          {editingAtt.status && (
            <Button small variant="ghost" onClick={() => void saveStatus("")}>
              Clear
            </Button>
          )}
          <Button small variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </form>
      )}
      <div className="att-input-row">
        <input
          id={id}
          type="text"
          aria-label="Add attachment"
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void add(text);
            } else if (e.key === "Escape" && text) {
              e.stopPropagation();
              setText("");
            }
          }}
        />
        {text.trim() && (
          <span
            className={"att-detect" + (detected ? "" : " none")}
            aria-live="polite"
          >
            {detected ? ATTACHMENT_KIND_LABEL[detected.kind] : "Not a link"}
          </span>
        )}
      </div>
    </div>
  );
}
