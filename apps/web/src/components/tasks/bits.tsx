/**
 * Small pieces every task surface shares: the done checkbox, the due label,
 * the repeat chip, the draft chip, people avatars, attachment chips and the
 * status badge.
 */
import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { PreviousOccurrence, TaskView } from "@taskbook/contracts";
import {
  attachmentHref,
  attachmentLabel,
  describeRecurrence,
  isClosed,
  warsawToday,
  type AttachmentData,
  type AttachmentKind,
  type ClockTime,
  type ID,
  type IsoDate,
  type TaskStatus,
} from "@taskbook/core";
import { useAppData } from "../../lib/appData";
import { draftPreview, useCopyText } from "../../lib/clipboard";
import { dueText, dueTone, shortDate, STATUS_LABEL } from "../../lib/format";
import { Avatar } from "../ui/IconTile";
import { Icon, type IconName } from "../ui/Icon";

export function TaskCheck({
  status,
  title,
  onToggle,
  repeating = false,
}: {
  status: TaskStatus;
  title: string;
  onToggle: () => void;
  /** A repeating task: marked with the repeat glyph while open. */
  repeating?: boolean;
}) {
  const closed = isClosed(status);
  const burst = useDoneBurst(status);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={status === "done"}
      aria-label={
        closed
          ? `Reopen "${title}"`
          : `Mark "${title}" done${repeating ? " (repeats)" : ""}`
      }
      title={
        closed
          ? "Reopen"
          : repeating
            ? "Mark this occurrence done (X); the next one is created"
            : "Mark done (X)"
      }
      className={
        `task-check status-${status}` +
        (repeating ? " repeating" : "") +
        (burst ? " just-done" : "")
      }
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {status === "done" && <Icon name="check" size={12} />}
      {status === "cancelled" && <Icon name="x" size={12} />}
      {repeating && !closed && <Icon name="repeat" size={10} />}
      {burst > 0 && <Sparkles key={burst} />}
    </button>
  );
}

/** How long the check's pop and sparkles run (tasks.css matches it). */
export const BURST_MS = 900;
const SPARKS = 8;

/**
 * A counter that ticks when the status turns to done while the check is on
 * screen (a click, X, the menu, or another window), and drops back to 0
 * when the burst is over. A row that mounts already done stays quiet.
 */
function useDoneBurst(status: TaskStatus): number {
  const prev = useRef(status);
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    const was = prev.current;
    prev.current = status;
    if (status !== "done" || was === "done") return;
    setBurst((b) => b + 1);
    const t = setTimeout(() => setBurst(0), BURST_MS);
    return () => clearTimeout(t);
  }, [status]);
  return burst;
}

function Sparkles() {
  return (
    <span className="task-sparkles" aria-hidden="true">
      <span className="task-sparkle-ring" />
      {Array.from({ length: SPARKS }, (_, i) => (
        <span
          key={i}
          className="task-sparkle"
          style={{ ["--a" as string]: `${(360 / SPARKS) * i + 22}deg` }}
        />
      ))}
    </span>
  );
}

/** The day an earlier occurrence was due, or else the day it was done. */
export function previousDate(p: PreviousOccurrence): IsoDate | null {
  if (p.dueDate) return p.dueDate;
  return p.completedAt ? warsawToday(new Date(p.completedAt)) : null;
}

/**
 * "Weekly on Mon · done 7 Dec": a repeating task's rule and, once an earlier
 * occurrence was done, when that was.
 */
export function RepeatChip({
  task,
}: {
  task: Pick<TaskView, "recurrence" | "previous">;
}) {
  const { today } = useAppData();
  if (!task.recurrence) return null;
  const rule = describeRecurrence(task.recurrence);
  const last = task.previous ? previousDate(task.previous) : null;
  return (
    <span
      className="repeat-chip"
      title={`Repeats: ${rule}${last ? `. Previous occurrence (${shortDate(last, today)}) is done.` : ""}`}
    >
      <Icon name="repeat" size={11} label="Repeats" />
      {rule}
      {last && (
        <span className="repeat-last">· done {shortDate(last, today)}</span>
      )}
    </span>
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

/**
 * A task's prepared draft on its row or card, on one line; one click
 * copies the whole text. Nothing when the task has no draft.
 */
export function DraftChip({
  task,
}: {
  task: Pick<TaskView, "title" | "draft">;
}) {
  const copy = useCopyText();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const preview = draftPreview(task.draft);
  if (!preview) return null;
  return (
    <button
      type="button"
      className={"draft-chip" + (copied ? " copied" : "")}
      aria-label={`Copy draft of "${task.title}"`}
      title={`Copy draft:\n${task.draft.length > 400 ? `${task.draft.slice(0, 400)}…` : task.draft}`}
      onClick={(e) => {
        e.stopPropagation();
        void copy(task.draft, "Draft copied").then(
          (ok) => ok && setCopied(true),
        );
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Icon name={copied ? "check" : "copy"} size={12} />
      <span className="draft-chip-text">{preview}</span>
    </button>
  );
}
