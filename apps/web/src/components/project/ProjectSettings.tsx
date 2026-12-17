import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ProjectView } from "@taskbook/contracts";
import type { ProjectStatus, Stage } from "@taskbook/core";
import { api } from "../../lib/api";
import { useTaskActions } from "../../lib/taskActions";
import { SettingsGroup, SettingsRow } from "../layout/SettingsRows";
import { AttachmentsField } from "../tasks/AttachmentsField";
import { Button } from "../ui/Button";
import { checkDate, DraftInput, MAX_YEAR, MIN_YEAR } from "../ui/DraftField";
import { reorderIds, upperHalf } from "../../lib/dnd";
import { useConfirm } from "../ui/ConfirmDialog";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { Segmented } from "../ui/Segmented";
import { useToast } from "../ui/Toast";
import { projectColor } from "../../lib/projectLook";
import { ApplyTemplateModal, SaveAsTemplateModal } from "./ProjectModals";
import { ColorPicker, IconPicker } from "./ProjectLookPickers";
import { ReadinessBar, readinessByStage } from "./StageReadiness";

/**
 * A project's settings: look and status, stages (add, rename, note, dates,
 * reorder, delete), links, templates, archive and delete.
 */
export function ProjectSettings({ project }: { project: ProjectView }) {
  const act = useTaskActions();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [saveTpl, setSaveTpl] = useState(false);
  const [applyTpl, setApplyTpl] = useState(false);

  const update = (patch: Parameters<typeof api.updateProject>[1]) =>
    act.run(api.updateProject(project.id, patch));

  return (
    <div className="settings-stack">
      <SettingsGroup title="General" icon="sliders">
        <SettingsRow label="Color">
          <ColorPicker
            value={project.color}
            onChange={(color) => void update({ color })}
          />
        </SettingsRow>
        <SettingsRow label="Icon">
          <IconPicker
            value={project.emoji}
            color={projectColor(project)}
            onChange={(emoji) => void update({ emoji })}
          />
        </SettingsRow>
        {!project.isInbox && (
          <SettingsRow
            label="Status"
            hint={
              <p className="settings-hint">
                Archived projects leave the sidebar and quick add (unless named
                exactly).
              </p>
            }
          >
            <Segmented<ProjectStatus>
              label="Project status"
              size="sm"
              value={project.status}
              onChange={(status) => void update({ status })}
              options={[
                { value: "active", label: "Active" },
                { value: "paused", label: "Paused" },
                { value: "archived", label: "Archived" },
              ]}
            />
          </SettingsRow>
        )}
      </SettingsGroup>

      <StagesEditor project={project} />

      <SettingsGroup
        title="Links"
        icon="link"
        description={
          <p>
            Confluence pages, the Jira epic, Slack channels: shown as chips
            under the project name.
          </p>
        }
      >
        <AttachmentsField
          attachments={project.links}
          placeholder="Paste a URL, Jira key or #channel"
          onAdd={(input) => act.run(api.addProjectLink(project.id, input))}
          onRemove={(a) => void act.run(api.removeAttachment(a.id))}
          onSetStatus={(a, status) =>
            act.run(api.setAttachmentStatus(a.id, status))
          }
        />
      </SettingsGroup>

      <SettingsGroup title="Templates" icon="template">
        <SettingsRow
          label="Save this project (or one stage) as a template"
          hint={
            <p className="settings-hint">
              Due dates become offsets from an anchor date.
            </p>
          }
        >
          <Button icon="download" onClick={() => setSaveTpl(true)}>
            Save as template
          </Button>
        </SettingsRow>
        <SettingsRow label="Add tasks from a template">
          <Button icon="upload" onClick={() => setApplyTpl(true)}>
            Apply template
          </Button>
        </SettingsRow>
      </SettingsGroup>

      {!project.isInbox && (
        <SettingsGroup title="Archive or delete" icon="archive">
          <SettingsRow
            label={project.status === "archived" ? "Unarchive" : "Archive"}
            hint={
              <p className="settings-hint">
                Keeps every task and its history. Prefer this to deleting.
              </p>
            }
          >
            <Button
              icon="archive"
              onClick={() =>
                void update({
                  status: project.status === "archived" ? "active" : "archived",
                })
              }
            >
              {project.status === "archived" ? "Unarchive" : "Archive"}
            </Button>
          </SettingsRow>
          <SettingsRow
            label="Delete project"
            hint={
              <p className="settings-hint about-warning">
                Deletes its tasks too. History stays.
              </p>
            }
          >
            <Button
              variant="danger"
              icon="trash"
              onClick={async () => {
                const ok = await confirm({
                  title: `Delete "${project.name}"?`,
                  message: `This deletes the project and its ${project.counts.total} tasks. It cannot be undone (history stays). Archiving keeps everything instead.`,
                  confirmLabel: "Delete project",
                  danger: true,
                });
                if (
                  ok &&
                  (await act.run(
                    api.deleteProject(project.id),
                    "Project deleted",
                  )) !== null
                )
                  navigate("/projects");
              }}
            >
              Delete
            </Button>
          </SettingsRow>
        </SettingsGroup>
      )}

      <SaveAsTemplateModal
        open={saveTpl}
        onClose={() => setSaveTpl(false)}
        projectId={project.id}
      />
      <ApplyTemplateModal
        open={applyTpl}
        onClose={() => setApplyTpl(false)}
        projectId={project.id}
      />
    </div>
  );
}

function StagesEditor({ project }: { project: ProjectView }) {
  const act = useTaskActions();
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  // Where a dragged stage would land: before/after a row, or at the end.
  const [over, setOver] = useState<{
    id: string | null;
    after: boolean;
  } | null>(null);
  const stages = project.stages;
  const readiness = readinessByStage(project);
  const endDrag = () => {
    setDragging(null);
    setOver(null);
  };

  const reorder = (ids: string[]) =>
    void act.run(api.reorderStages(project.id, ids));
  const move = (index: number, step: -1 | 1) => {
    const ids = stages.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + step, 0, moved!);
    reorder(ids);
  };

  return (
    <SettingsGroup
      title="Stages"
      icon="layers"
      description={
        <p>
          The phases of this project, in order (e.g. Pre-production, Beta,
          Release). Deleting a stage keeps its tasks in the project.
        </p>
      }
    >
      {stages.length > 0 && (
        <ol
          className={
            "stage-editor" + (over && over.id === null ? " drop-end" : "")
          }
          aria-label="Stages"
          onDragOver={(e) => {
            if (!dragging) return;
            e.preventDefault();
            if (over?.id !== null) setOver({ id: null, after: true });
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (!dragging) return;
            const ids = stages.map((x) => x.id);
            const next = reorderIds(
              ids,
              dragging,
              over?.id ?? null,
              over?.after ?? true,
            );
            endDrag();
            if (next.join() !== ids.join()) reorder(next);
          }}
        >
          {stages.map((s, i) => (
            <li
              key={s.id}
              className={
                "stage-edit-row" +
                (dragging === s.id ? " dragging" : "") +
                (over?.id === s.id && dragging !== s.id
                  ? over.after
                    ? " drop-after"
                    : " drop-before"
                  : "")
              }
              draggable
              onDragStart={(e) => {
                setDragging(s.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", s.id);
              }}
              onDragEnd={endDrag}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.stopPropagation();
                const after = !upperHalf(e);
                if (over?.id !== s.id || over.after !== after)
                  setOver({ id: s.id, after });
              }}
            >
              <span className="drag-handle" aria-hidden="true">
                <Icon name="grip" size={14} />
              </span>
              <StageFields stage={s} />
              {/* A fixed slot, so rows line up with or without a bar. */}
              <span className="stage-readiness-slot">
                <ReadinessBar readiness={readiness.get(s.id)} name={s.name} />
              </span>
              <IconButton
                label={`Move ${s.name} up`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <Icon name="arrowUp" size={14} />
              </IconButton>
              <IconButton
                label={`Move ${s.name} down`}
                disabled={i === stages.length - 1}
                onClick={() => move(i, 1)}
              >
                <Icon name="arrowDown" size={14} />
              </IconButton>
              <IconButton
                label={`Delete stage ${s.name}`}
                danger
                onClick={async () => {
                  const ok = await confirm({
                    title: `Delete stage "${s.name}"?`,
                    message: "Its tasks stay in the project, without a stage.",
                    confirmLabel: "Delete stage",
                    danger: true,
                  });
                  if (ok) void act.run(api.deleteStage(s.id));
                }}
              >
                <Icon name="trash" size={14} />
              </IconButton>
            </li>
          ))}
        </ol>
      )}
      <form
        className="stage-add"
        onSubmit={async (e) => {
          e.preventDefault();
          const n = name.trim();
          if (n && (await act.run(api.createStage(project.id, { name: n }))))
            setName("");
        }}
      >
        <input
          type="text"
          aria-label="New stage name"
          placeholder="New stage name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" icon="plus" disabled={!name.trim()}>
          Add stage
        </Button>
      </form>
    </SettingsGroup>
  );
}

/** Null when a stage date (start or end, "" = none) fits with the other. */
function checkStageDate(
  value: string,
  which: "start" | "end",
  stage: Stage,
): string | null {
  const bad = checkDate(value);
  if (bad || !value) return bad;
  if (which === "start" && stage.endDate && value > stage.endDate)
    return `The start can't be after the end (${stage.endDate}).`;
  if (which === "end" && stage.startDate && value < stage.startDate)
    return `The end can't be before the start (${stage.startDate}).`;
  return null;
}

function StageFields({ stage }: { stage: Stage }) {
  const act = useTaskActions();
  const toast = useToast();
  const reject = (m: string) => toast(m, { isError: true });
  return (
    <div className="stage-fields">
      <DraftInput
        type="text"
        aria-label="Stage name"
        value={stage.name}
        validate={(v) => (v.trim() ? null : "A stage needs a name.")}
        onCommit={(v) => act.run(api.updateStage(stage.id, { name: v.trim() }))}
      />
      <DraftInput
        type="text"
        aria-label={`Note for ${stage.name}`}
        placeholder="Note (e.g. a date)"
        value={stage.note}
        onCommit={(note) => act.run(api.updateStage(stage.id, { note }))}
      />
      <div className="stage-dates">
        <DraftInput
          type="date"
          aria-label={`Start date for ${stage.name}`}
          title="Start date (optional)"
          min={`${MIN_YEAR}-01-01`}
          max={stage.endDate ?? `${MAX_YEAR}-12-31`}
          value={stage.startDate ?? ""}
          validate={(v) => checkStageDate(v, "start", stage)}
          onReject={reject}
          onCommit={(v) =>
            act.run(api.updateStage(stage.id, { startDate: v || null }))
          }
        />
        <span className="stage-dates-sep" aria-hidden="true">
          -
        </span>
        <DraftInput
          type="date"
          aria-label={`End date for ${stage.name}`}
          title="End date (optional)"
          min={stage.startDate ?? `${MIN_YEAR}-01-01`}
          max={`${MAX_YEAR}-12-31`}
          value={stage.endDate ?? ""}
          validate={(v) => checkStageDate(v, "end", stage)}
          onReject={reject}
          onCommit={(v) =>
            act.run(api.updateStage(stage.id, { endDate: v || null }))
          }
        />
      </div>
    </div>
  );
}
