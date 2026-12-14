/**
 * Small pieces every task surface shares: the done checkbox, the due label,
 * people avatars, attachment chips and the status badge.
 */
import type { MouseEvent } from "react";
import {
  attachmentHref,
  attachmentLabel,
  isClosed,
  type AttachmentData,
  type AttachmentKind,
  type ClockTime,
  type ID,
  type IsoDate,
  type TaskStatus,
} from "@taskbook/core";
import { useAppData } from "../../lib/appData";
import { dueText, dueTone, STATUS_LABEL } from "../../lib/format";
import { Avatar } from "../ui/IconTile";
import { Icon, type IconName } from "../ui/Icon";

export function TaskCheck({
  status,
  title,
  onToggle,
}: {
  status: TaskStatus;
  title: string;
  onToggle: () => void;
}) {
  const closed = isClosed(status);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={status === "done"}
      aria-label={closed ? `Reopen "${title}"` : `Mark "${title}" done`}
      title={closed ? "Reopen" : "Mark done (X)"}
      className={`task-check status-${status}`}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {status === "done" && <Icon name="check" size={12} />}
      {status === "cancelled" && <Icon name="x" size={12} />}
    </button>
  );
}

export function DueBadge({
  date,
  time,
  closed = false,
}: {
  date: IsoDate | null;
  time: ClockTime | null;
  closed?: boolean;
}) {
  const { today } = useAppData();
  if (!date) return null;
  const tone = closed ? "later" : dueTone(date, today);
  return (
    <span
      className={`due due-${tone}`}
      title={`Due ${date}${time ? ` ${time}` : ""}`}
    >
      <Icon name="calendar" size={12} />
      {dueText(date, time, today)}
    </span>
  );
}

/** A stable tint per person, from the categorical palette. */
export function personColor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `var(--cat-${h % 10})`;
}

export function PeopleAvatars({ ids, max = 3 }: { ids: ID[]; max?: number }) {
  const { person } = useAppData();
  if (!ids.length) return null;
  const people = ids.map((id) => person(id)).filter((p) => !!p);
  const names = people.map((p) => p.name).join(", ");
  return (
    <span className="avatars" title={names} aria-label={`People: ${names}`}>
      {people.slice(0, max).map((p) => (
        <Avatar key={p.id} name={p.name} size="sm" color={personColor(p.id)} />
      ))}
      {people.length > max && (
        <span className="avatars-more">+{people.length - max}</span>
      )}
    </span>
  );
}

export const ATTACHMENT_ICON: Record<AttachmentKind, IconName> = {
  slack_channel: "hash",
  slack_message: "message",
  jira: "jira",
  link: "link",
};

export const ATTACHMENT_KIND_LABEL: Record<AttachmentKind, string> = {
  slack_channel: "Slack channel",
  slack_message: "Slack message",
  jira: "Jira",
  link: "Link",
};

/**
 * Only links that open something harmless become clickable: http(s),
 * mailto and slack. Anything else (javascript:, data:, file:...) is shown as
 * plain text.
 */
export function safeHref(url: string): string {
  return /^(https?:\/\/|mailto:|slack:)/i.test(url.trim()) ? url.trim() : "";
}

/** One attachment as a chip that opens its URL; optionally removable. */
export function AttachmentChip({
  attachment,
  onRemove,
}: {
  attachment: AttachmentData;
  onRemove?: () => void;
}) {
  const href = safeHref(attachmentHref(attachment));
  const label = attachmentLabel(attachment);
  const body = (
    <>
      <Icon name={ATTACHMENT_ICON[attachment.kind]} size={13} />
      <span className="att-label">{label}</span>
    </>
  );
  const title = `${ATTACHMENT_KIND_LABEL[attachment.kind]}: ${href || attachment.url || label}`;
  return (
    <span className={`att-chip att-${attachment.kind}`}>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          title={title}
          onClick={(e: MouseEvent) => e.stopPropagation()}
        >
          {body}
        </a>
      ) : (
        <span title={title}>{body}</span>
      )}
      {onRemove && (
        <button
          type="button"
          className="att-remove"
          aria-label={`Remove ${label}`}
          title="Remove"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <Icon name="x" size={11} />
        </button>
      )}
    </span>
  );
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  if (status === "todo") return null;
  return (
    <span className={`status-badge status-${status}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export const STATUS_ICON: Record<TaskStatus, IconName> = {
  todo: "circle",
  doing: "play",
  waiting: "hourglass",
  done: "checkCircle",
  cancelled: "x",
};
