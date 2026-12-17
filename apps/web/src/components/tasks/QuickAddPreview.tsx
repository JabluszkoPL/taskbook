import type { ReactNode } from "react";
import type { ProjectView } from "@taskbook/contracts";
import type {
  AttachmentKind,
  QuickAddResult,
  QuickAddTokenKind,
  Stage,
} from "@taskbook/core";
import { projectLabel, useAppData } from "../../lib/appData";
import { dueLabel } from "../../lib/format";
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
      {parsed.tokens.map((t, i) => (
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
