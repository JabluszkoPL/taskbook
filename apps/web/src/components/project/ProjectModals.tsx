import { useEffect, useId, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { isIsoDate, type ID } from "@taskbook/core";
import { api } from "../../lib/api";
import { projectLabel, useAppData } from "../../lib/appData";
import { longDate, plural } from "../../lib/format";
import { useTaskActions } from "../../lib/taskActions";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";

export const PROJECT_COLORS = [
  "#3f7d4e",
  "#5b7fb8",
  "#c98a2e",
  "#b65a6e",
  "#7d68b0",
  "#3b8f8f",
  "#c4553f",
  "#8aa04a",
];

export function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <div className="color-picker" role="radiogroup" aria-label="Color">
      <button
        type="button"
        role="radio"
        aria-checked={!value}
        aria-label="No color"
        className={"swatch swatch-none" + (!value ? " on" : "")}
        onClick={() => onChange("")}
      />
      {PROJECT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={`Color ${c}`}
          className={"swatch" + (value === c ? " on" : "")}
          style={{ background: c }}
          onClick={() => onChange(c)}
        />
      ))}
    </div>
  );
}

/** New project: name, emoji, color, stages (one per line or comma-separated). */
export function NewProjectModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const act = useTaskActions();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("");
  const [color, setColor] = useState(PROJECT_COLORS[0]!);
  const [stages, setStages] = useState("");
  useEffect(() => {
    if (open) {
      setName("");
      setEmoji("");
      setStages("");
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const created = await act.run(
      api.createProject({
        name: name.trim(),
        emoji: emoji.trim(),
        color,
        stages: stages
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    );
    if (created) {
      onClose();
      navigate(`/projects/${created.id}`);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New project">
      <form onSubmit={(e) => void submit(e)} className="form-grid">
        <div className="field">
          <label htmlFor={`${id}-name`}>Name</label>
          <input
            id={`${id}-name`}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor={`${id}-emoji`}>Emoji</label>
            <input
              id={`${id}-emoji`}
              type="text"
              className="emoji-input"
              value={emoji}
              maxLength={8}
              placeholder="🚀"
              onChange={(e) => setEmoji(e.target.value)}
            />
          </div>
          <div className="field">
            <span className="field-label">Color</span>
            <ColorPicker value={color} onChange={setColor} />
          </div>
        </div>
        <div className="field">
          <label htmlFor={`${id}-stages`}>
            Stages (optional, one per line)
          </label>
          <textarea
            id={`${id}-stages`}
            rows={4}
            value={stages}
            placeholder={"Pre-production\nBeta\nRelease"}
            onChange={(e) => setStages(e.target.value)}
          />
        </div>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!name.trim()}>
            Create project
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Create a project from a template, dated from an anchor day. */
export function FromTemplateModal({
  open,
  onClose,
  templateId,
}: {
  open: boolean;
  onClose: () => void;
  /** Preselected template. */
  templateId?: ID;
}) {
  const app = useAppData();
  const id = useId();
  const act = useTaskActions();
  const navigate = useNavigate();
  const projectTemplates = app.templates;
  const [tpl, setTpl] = useState<ID>("");
  const [name, setName] = useState("");
  const [anchor, setAnchor] = useState(app.today);
  useEffect(() => {
    if (!open) return;
    setTpl(templateId ?? projectTemplates[0]?.id ?? "");
    setAnchor(app.today);
    setName("");
  }, [open, templateId, projectTemplates, app.today]);
  const chosen = projectTemplates.find((t) => t.id === tpl);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!tpl || !isIsoDate(anchor)) return;
    const res = await act.run(
      api.createProjectFromTemplate(tpl, {
        anchorDate: anchor,
        name: name.trim() || undefined,
      }),
    );
    if (res) {
      onClose();
      navigate(`/projects/${res.projectId}`);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New project from template">
      <form onSubmit={(e) => void submit(e)} className="form-grid">
        <div className="field">
          <label htmlFor={`${id}-tpl`}>Template</label>
          <select
            id={`${id}-tpl`}
            value={tpl}
            onChange={(e) => setTpl(e.target.value)}
          >
            {projectTemplates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({plural(t.taskCount, "task")})
              </option>
            ))}
          </select>
          {chosen?.description && (
            <div className="field-hint">{chosen.description}</div>
          )}
        </div>
        <div className="field">
          <label htmlFor={`${id}-name`}>Project name</label>
          <input
            id={`${id}-name`}
            type="text"
            value={name}
            placeholder={chosen?.name ?? ""}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-anchor`}>Anchor date</label>
          <input
            id={`${id}-anchor`}
            type="date"
            value={anchor}
            onChange={(e) => setAnchor(e.target.value)}
            required
          />
          <div className="field-hint">
            Task dates are counted from this day
            {isIsoDate(anchor) ? ` (${longDate(anchor)})` : ""}.
          </div>
        </div>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!tpl || !isIsoDate(anchor)}
          >
            Create project
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Apply a template's tasks into a project (and optionally one stage). */
export function ApplyTemplateModal({
  open,
  onClose,
  templateId,
  projectId,
}: {
  open: boolean;
  onClose: () => void;
  templateId?: ID;
  projectId?: ID;
}) {
  const app = useAppData();
  const id = useId();
  const act = useTaskActions();
  const [tpl, setTpl] = useState<ID>("");
  const [project, setProject] = useState<ID>("");
  const [stage, setStage] = useState<ID>("");
  const [anchor, setAnchor] = useState(app.today);
  const projects = app.projects.filter((p) => p.status !== "archived");
  useEffect(() => {
    if (!open) return;
    setTpl(templateId ?? app.templates[0]?.id ?? "");
    setProject(projectId ?? projects[0]?.id ?? "");
    setStage("");
    setAnchor(app.today);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, templateId, projectId]);
  const stages = app.project(project)?.stages ?? [];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!tpl || !project || !isIsoDate(anchor)) return;
    const res = await act.run(
      api.applyTemplate(tpl, {
        projectId: project,
        stageId: stage || null,
        anchorDate: anchor,
      }),
      "Template applied",
    );
    if (res) onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="Apply template">
      <form onSubmit={(e) => void submit(e)} className="form-grid">
        {!templateId && (
          <div className="field">
            <label htmlFor={`${id}-tpl`}>Template</label>
            <select
              id={`${id}-tpl`}
              value={tpl}
              onChange={(e) => setTpl(e.target.value)}
            >
              {app.templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.kind})
                </option>
              ))}
            </select>
          </div>
        )}
        {!projectId && (
          <div className="field">
            <label htmlFor={`${id}-project`}>Project</label>
            <select
              id={`${id}-project`}
              value={project}
              onChange={(e) => {
                setProject(e.target.value);
                setStage("");
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectLabel(p)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor={`${id}-stage`}>Stage</label>
          <select
            id={`${id}-stage`}
            value={stage}
            onChange={(e) => setStage(e.target.value)}
          >
            <option value="">
              Match the template's stages by name (create missing)
            </option>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                Everything into "{s.name}"
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-anchor`}>Anchor date</label>
          <input
            id={`${id}-anchor`}
            type="date"
            value={anchor}
            onChange={(e) => setAnchor(e.target.value)}
            required
          />
        </div>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!tpl || !project || !isIsoDate(anchor)}
          >
            Apply
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Save a project (or one of its stages) as a template. */
export function SaveAsTemplateModal({
  open,
  onClose,
  projectId,
}: {
  open: boolean;
  onClose: () => void;
  projectId: ID;
}) {
  const app = useAppData();
  const id = useId();
  const act = useTaskActions();
  const navigate = useNavigate();
  const project = app.project(projectId);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [stage, setStage] = useState("");
  const [anchor, setAnchor] = useState(app.today);
  const [includeDone, setIncludeDone] = useState(true);
  useEffect(() => {
    if (!open) return;
    setName(project ? `${project.name} template` : "");
    setDescription("");
    setStage("");
    setAnchor(project?.nextDue?.dueDate ?? app.today);
    setIncludeDone(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !isIsoDate(anchor)) return;
    const tpl = await act.run(
      api.saveAsTemplate(projectId, {
        name: name.trim(),
        description: description.trim() || undefined,
        anchorDate: anchor,
        stageId: stage || null,
        includeDone,
      }),
      "Template saved",
    );
    if (tpl) {
      onClose();
      navigate(`/templates/${tpl.id}`);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Save as template">
      <form onSubmit={(e) => void submit(e)} className="form-grid">
        <div className="field">
          <label htmlFor={`${id}-name`}>Template name</label>
          <input
            id={`${id}-name`}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-desc`}>Description</label>
          <input
            id={`${id}-desc`}
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-stage`}>What to save</label>
          <select
            id={`${id}-stage`}
            value={stage}
            onChange={(e) => setStage(e.target.value)}
          >
            <option value="">The whole project (project template)</option>
            {project?.stages.map((s) => (
              <option key={s.id} value={s.id}>
                Only "{s.name}" (stage template)
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-anchor`}>Anchor date</label>
          <input
            id={`${id}-anchor`}
            type="date"
            value={anchor}
            onChange={(e) => setAnchor(e.target.value)}
            required
          />
          <div className="field-hint">
            Due dates become day offsets from this date.
          </div>
        </div>
        <label className="check-label" htmlFor={`${id}-done`}>
          <input
            id={`${id}-done`}
            type="checkbox"
            checked={includeDone}
            onChange={(e) => setIncludeDone(e.target.checked)}
          />
          Include done tasks
        </label>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!name.trim() || !isIsoDate(anchor)}
          >
            Save template
          </Button>
        </div>
      </form>
    </Modal>
  );
}
