import type { ReactNode } from "react";
import type { ProjectView, SimilarTask } from "@taskbook/contracts";
import type {
  AttachmentKind,
  QuickAddResult,
  QuickAddTokenKind,
  Stage,
} from "@taskbook/core";
import { projectLabel, useAppData } from "../../lib/appData";
import { dueLabel, dueText } from "../../lib/format";
import { Icon, type IconName } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { ATTACHMENT_KIND_LABEL } from "./bits";

const TOKEN_ICON: Record<QuickAddTokenKind, IconName> = {
  project: "folder",
  stage: "layers",
  date: "calendar",
  time: "clock",
  repeat: "repeat",
  person: "user",
  attachment: "paperclip",
  star: "star",
  someday: "cloud",
};

/**
 * What a quick-add line was read as: the list's project and stage when the
 * line names none (dimmed), then one chip per token.
 */
export function QuickTokens({
  parsed,
  impliedProject,
  impliedStage,
}: {
  parsed: QuickAddResult;
  impliedProject?: ProjectView | null;
  impliedStage?: Stage | null;
}) {
  const app = useAppData();
  return (
    <>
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
                ? (ATTACHMENT_KIND_LABEL[t.label as AttachmentKind] ?? t.label)
                : t.label}
          </span>
        ))}
    </>
  );
}

/**
 * One line of a multi-line quick add: its title and chips, a Done chip for
 * a checked box, and a button that takes the line out. `children` is an
 * extra line under the row (a warning about it, say).
 */
export function QuickAddBatchRow({
  number,
  title,
  done,
  parsed,
  impliedProject,
  impliedStage,
  onRemove,
  children,
}: {
  /** Counting from 1, for the remove button's label. */
  number: number;
  title: string;
  done: boolean;
  parsed: QuickAddResult;
  impliedProject?: ProjectView | null;
  impliedStage?: Stage | null;
  onRemove: () => void;
  children?: ReactNode;
}) {
  return (
    <li className={"quick-batch-row" + (done ? " is-done" : "")}>
      <div className="quick-batch-main">
        <span className="quick-batch-title">
          {title || <em className="muted">No title</em>}
        </span>
        {done && (
          <span className="token token-done">
            <Icon name="check" size={12} />
            Done
          </span>
        )}
        <QuickTokens
          parsed={parsed}
          impliedProject={impliedProject}
          impliedStage={impliedStage}
        />
        <IconButton
          className="quick-batch-remove"
          label={`Remove line ${number}${title ? ` (${title})` : ""}`}
          onClick={onRemove}
        >
          <Icon name="x" size={14} />
        </IconButton>
      </div>
      {children && <div className="quick-batch-extra">{children}</div>}
    </li>
  );
}

const REASON_TEXT: Record<SimilarTask["reason"], string> = {
  jira: "Same Jira ticket",
  link: "Same link",
  title: "Similar title",
};

/**
 * The duplicate warning under a quick-add line or batch row: the open tasks
 * it looks like (each opens in the panel) and, in a batch, the earlier
 * lines it repeats. It only informs: Enter still adds.
 */
export function SimilarNotice({
  similar,
  sameAsLines = [],
  onOpen,
}: {
  similar: readonly SimilarTask[];
  /** Earlier lines of the batch it repeats, counting from 1. */
  sameAsLines?: readonly number[];
  onOpen: (id: SimilarTask["id"]) => void;
}) {
  const app = useAppData();
  if (similar.length === 0 && sameAsLines.length === 0) return null;
  return (
    <ul className="quick-similar" aria-label="Possible duplicates">
      {sameAsLines.length > 0 && (
        <li className="quick-similar-line">
          <Icon name="copy" size={12} className="quick-similar-icon" />
          Same as line {sameAsLines.join(", ")}
        </li>
      )}
      {similar.map((t) => {
        const project = app.project(t.projectId);
        return (
          <li key={t.id} className="quick-similar-line">
            <Icon name="alert" size={12} className="quick-similar-icon" />
            Similar open task:{" "}
            <button
              type="button"
              className="quick-similar-open"
              title={`${REASON_TEXT[t.reason]}. Open it.`}
              onClick={() => onOpen(t.id)}
            >
              {t.title}
              {" - "}
              {project ? projectLabel(project) : "Unknown project"}
              {" - "}
              {t.someday ? "Someday" : dueText(t.dueDate, t.dueTime, app.today)}
              {t.repeats && " (repeats)"}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
