import { useState, type ClipboardEvent } from "react";
import type { AttachmentInput } from "@taskbook/contracts";
import { detectAttachment, type Attachment } from "@taskbook/core";
import { ATTACHMENT_KIND_LABEL, AttachmentChip } from "./bits";

interface AttachmentsFieldProps {
  attachments: Attachment[];
  onAdd: (input: AttachmentInput) => Promise<unknown> | void;
  onRemove: (attachment: Attachment) => void;
  id?: string;
  placeholder?: string;
}

/**
 * Attachment chips plus a field that takes a pasted URL, Jira key or
 * `#channel`. A paste that is recognised is added at once; typed text shows
 * what it will become (Slack message / channel, Jira, link) and Enter adds it.
 */
export function AttachmentsField({
  attachments,
  onAdd,
  onRemove,
  id,
  placeholder = "Paste a link, Jira key or #channel",
}: AttachmentsFieldProps) {
  const [text, setText] = useState("");
  const detected = text.trim() ? detectAttachment(text) : null;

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
            />
          ))}
        </div>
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
