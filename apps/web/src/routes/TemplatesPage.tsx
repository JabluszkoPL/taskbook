import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  attachmentLabel,
  normalizeAttachment,
  type Template,
  type TaskBlueprint,
  type TemplateKind,
  type TemplateStage,
  type WeekendRule,
} from "@taskbook/core";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { plural, relativeTime } from "../lib/format";
import { useTaskActions } from "../lib/taskActions";
import { useQuery } from "../lib/useQuery";
import {
  ApplyTemplateModal,
  FromTemplateModal,
} from "../components/project/ProjectModals";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Callout } from "../components/ui/Callout";
import { useConfirm } from "../components/ui/ConfirmDialog";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { IconButton } from "../components/ui/IconButton";
import { Modal } from "../components/ui/Modal";
import { Page, PageHeader } from "../components/ui/Page";
import { Panel } from "../components/ui/Panel";
import { Segmented } from "../components/ui/Segmented";
import "../components/project/project.css";
import { TemplatesTabs } from "./ChecklistsPage";

/** Template cards: create a project from one, apply one, or edit. */
export function TemplatesPage() {
  const app = useAppData();
  const [creating, setCreating] = useState(false);
  const [fromTpl, setFromTpl] = useState<string | null>(null);
  const [applyTpl, setApplyTpl] = useState<string | null>(null);
  return (
    <Page>
      <PageHeader
        title="Templates"
        subtitle="Reusable stages and tasks with day offsets from an anchor date."
        actions={
          <Button
            variant="primary"
            icon="plus"
            onClick={() => setCreating(true)}
          >
            New template
          </Button>
        }
      />
      <TemplatesTabs current="templates" />
      {app.templates.length === 0 ? (
        <EmptyState
          title="No templates"
          message="Create one here, or save a project as a template from its Settings."
        />
      ) : (
        <ul className="project-grid" aria-label="Templates">
          {app.templates.map((t) => (
            <li key={t.id} className="project-card template-card">
              <div className="project-card-head">
                <span className="icon-tile icon-tile-md" aria-hidden="true">
                  <Icon name="template" size={19} />
                </span>
                <div className="project-card-title">
                  <h2>
                    <Link to={`/templates/${t.id}`}>{t.name}</Link>
                  </h2>
                  <div className="muted">
                    {plural(t.stageCount, "stage")} ·{" "}
                    {plural(t.taskCount, "task")} · changed{" "}
                    {relativeTime(t.updatedAt)}
                  </div>
                </div>
                <Badge tone={t.kind === "project" ? "accent" : "info"}>
                  {t.kind}
                </Badge>
              </div>
              {t.description && (
                <p className="template-desc">{t.description}</p>
              )}
              <div className="card-actions">
                <Button
                  small
                  variant="primary"
                  icon="folder"
                  onClick={() => setFromTpl(t.id)}
                >
                  Create project
                </Button>
                <Button small icon="upload" onClick={() => setApplyTpl(t.id)}>
                  Apply to project
                </Button>
                <Link className="btn small ghost" to={`/templates/${t.id}`}>
                  Edit
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <NewTemplateModal open={creating} onClose={() => setCreating(false)} />
      <FromTemplateModal
        open={fromTpl !== null}
        templateId={fromTpl ?? undefined}
        onClose={() => setFromTpl(null)}
      />
      <ApplyTemplateModal
        open={applyTpl !== null}
        templateId={applyTpl ?? undefined}
        onClose={() => setApplyTpl(null)}
      />
    </Page>
  );
}

function NewTemplateModal({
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
  const [kind, setKind] = useState<TemplateKind>("project");
  useEffect(() => {
    if (open) setName("");
  }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const tpl = await act.run(
      api.createTemplate({
        name: name.trim(),
        kind,
        stages: [{ name: kind === "project" ? "Stage 1" : "", tasks: [] }],
      }),
    );
    if (tpl) {
      onClose();
      navigate(`/templates/${tpl.id}`);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="New template">
      <form className="form-grid" onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor={`${id}-name`}>Name</label>
          <input
            id={`${id}-name`}
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field">
          <span className="field-label">Kind</span>
          <Segmented<TemplateKind>
            label="Template kind"
            value={kind}
            onChange={setKind}
            options={[
              { value: "project", label: "Project (several stages)" },
              { value: "stage", label: "Stage (one list)" },
            ]}
          />
        </div>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!name.trim()}>
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Edit one template: name, kind, stages and their task blueprints. */
export function TemplatePage() {
  const { id = "" } = useParams();
  const { data, error } = useQuery<Template>(
    `template:${id}`,
    () => api.template(id),
    ["templates"],
  );
  if (!data)
    return (
      <Page>
        <p className="muted">{error ?? "Loading…"}</p>
      </Page>
    );
  return <TemplateEditor key={data.id} template={data} />;
}

type Draft = Pick<Template, "name" | "description" | "kind" | "stages">;

const WEEKEND_LABEL: Record<WeekendRule, string> = {
  keep: "Keep weekend",
  friday: "Weekend → Friday",
  monday: "Weekend → Monday",
};

function TemplateEditor({ template }: { template: Template }) {
  const id = useId();
  const act = useTaskActions();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(() => ({
    name: template.name,
    description: template.description,
    kind: template.kind,
    stages: structuredClone(template.stages),
  }));
  const [dirty, setDirty] = useState(false);
  // Bumped whenever the draft is replaced from the server, so rows that
  // keep their own uncontrolled text (subtasks, links) start over too.
  const [version, setVersion] = useState(0);
  const fromServer = (t: Template): Draft => ({
    name: t.name,
    description: t.description,
    kind: t.kind,
    stages: structuredClone(t.stages),
  });
  // A newer copy from the host (our save coming back, an MCP edit): take it
  // only when nothing here is unsaved, so typing is never overwritten.
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const seen = useRef(template.updatedAt);
  useEffect(() => {
    if (template.updatedAt === seen.current) return;
    seen.current = template.updatedAt;
    if (dirtyRef.current) return;
    setDraft(fromServer(template));
    setVersion((v) => v + 1);
  }, [template]);
  const [fromTpl, setFromTpl] = useState(false);
  const [applyTpl, setApplyTpl] = useState(false);

  const change = (fn: (d: Draft) => void) => {
    setDraft((d) => {
      const next = structuredClone(d);
      fn(next);
      return next;
    });
    setDirty(true);
  };
  const setTask = (si: number, ti: number, fn: (t: TaskBlueprint) => void) =>
    change((d) => fn(d.stages[si]!.tasks[ti]!));

  const save = async () => {
    const res = await act.run(
      api.updateTemplate(template.id, draft),
      "Template saved",
    );
    if (res) setDirty(false);
  };

  return (
    <Page>
      <PageHeader
        eyebrow={<Link to="/templates">Templates</Link>}
        title={
          <input
            className="page-title-input"
            aria-label="Template name"
            value={draft.name}
            onChange={(e) => change((d) => void (d.name = e.target.value))}
          />
        }
        subtitle={
          <input
            className="subtitle-input"
            aria-label="Template description"
            placeholder="Add a description…"
            value={draft.description}
            onChange={(e) =>
              change((d) => void (d.description = e.target.value))
            }
          />
        }
        actions={
          <>
            <Button
              icon="folder"
              disabled={dirty}
              onClick={() => setFromTpl(true)}
            >
              Create project
            </Button>
            <Button
              icon="upload"
              disabled={dirty}
              onClick={() => setApplyTpl(true)}
            >
              Apply
            </Button>
            <Button
              variant="danger"
              icon="trash"
              onClick={async () => {
                const ok = await confirm({
                  title: `Delete "${template.name}"?`,
                  message: "Projects made from it are not affected.",
                  confirmLabel: "Delete",
                  danger: true,
                });
                if (
                  ok &&
                  (await act.run(
                    api.deleteTemplate(template.id),
                    "Template deleted",
                  )) !== null
                )
                  navigate("/templates");
              }}
            >
              Delete
            </Button>
          </>
        }
      />
      <div className="toolbar template-toolbar">
        <Segmented<TemplateKind>
          label="Template kind"
          size="sm"
          value={draft.kind}
          onChange={(kind) => change((d) => void (d.kind = kind))}
          options={[
            { value: "project", label: "Project template" },
            { value: "stage", label: "Stage template" },
          ]}
        />
        <span className="spacer" />
        {dirty && <span className="muted">Unsaved changes</span>}
        <Button
          disabled={!dirty}
          onClick={() => {
            setDraft({
              name: template.name,
              description: template.description,
              kind: template.kind,
              stages: structuredClone(template.stages),
            });
            setDirty(false);
          }}
        >
          Discard
        </Button>
        <Button
          variant="primary"
          icon="check"
          disabled={!dirty || !draft.name.trim()}
          onClick={() => void save()}
        >
          Save
        </Button>
      </div>
      <Callout tone="info">
        Offsets are days from the anchor date you pick when using the template
        (negative = before). Leave the offset empty for no due date. People are
        handles; unknown ones are created when applied.
      </Callout>
      {draft.stages.map((stage, si) => (
        <Panel
          key={si}
          title={
            <input
              className="stage-title-input"
              aria-label={`Stage ${si + 1} name`}
              placeholder={
                draft.kind === "stage" ? "(no stage name)" : "Stage name"
              }
              value={stage.name}
              onChange={(e) =>
                change((d) => void (d.stages[si]!.name = e.target.value))
              }
            />
          }
          subtitle={plural(stage.tasks.length, "task")}
          actions={
            <>
              <IconButton
                label={`Move stage ${si + 1} up`}
                disabled={si === 0}
                onClick={() =>
                  change((d) =>
                    d.stages.splice(si - 1, 0, d.stages.splice(si, 1)[0]!),
                  )
                }
              >
                <Icon name="arrowUp" size={14} />
              </IconButton>
              <IconButton
                label={`Move stage ${si + 1} down`}
                disabled={si === draft.stages.length - 1}
                onClick={() =>
                  change((d) =>
                    d.stages.splice(si + 1, 0, d.stages.splice(si, 1)[0]!),
                  )
                }
              >
                <Icon name="arrowDown" size={14} />
              </IconButton>
              <IconButton
                label={`Remove stage ${si + 1}`}
                danger
                disabled={draft.stages.length === 1}
                onClick={() => change((d) => void d.stages.splice(si, 1))}
              >
                <Icon name="trash" size={14} />
              </IconButton>
            </>
          }
        >
          {stage.tasks.length > 0 && (
            <table className="data-table blueprint-table">
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">Offset (days)</th>
                  <th scope="col">Weekend</th>
                  <th scope="col">Time</th>
                  <th scope="col">People</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {stage.tasks.map((t, ti) => (
                  <BlueprintRow
                    key={`${version}-${ti}`}
                    task={t}
                    index={ti}
                    count={stage.tasks.length}
                    idBase={`${id}-${si}-${ti}`}
                    onChange={(fn) => setTask(si, ti, fn)}
                    onMove={(step) =>
                      change((d) => {
                        const list = d.stages[si]!.tasks;
                        list.splice(ti + step, 0, list.splice(ti, 1)[0]!);
                      })
                    }
                    onRemove={() =>
                      change((d) => void d.stages[si]!.tasks.splice(ti, 1))
                    }
                  />
                ))}
              </tbody>
            </table>
          )}
          <Button
            small
            variant="ghost"
            icon="plus"
            onClick={() =>
              change(
                (d) =>
                  void d.stages[si]!.tasks.push({
                    title: "New task",
                    offsetDays: 0,
                    weekend: "keep",
                  }),
              )
            }
          >
            Add task
          </Button>
        </Panel>
      ))}
      {draft.kind === "project" && (
        <Button
          icon="plus"
          onClick={() =>
            change(
              (d) =>
                void d.stages.push({
                  name: `Stage ${d.stages.length + 1}`,
                  tasks: [],
                } as TemplateStage),
            )
          }
        >
          Add stage
        </Button>
      )}
      <FromTemplateModal
        open={fromTpl}
        templateId={template.id}
        onClose={() => setFromTpl(false)}
      />
      <ApplyTemplateModal
        open={applyTpl}
        templateId={template.id}
        onClose={() => setApplyTpl(false)}
      />
    </Page>
  );
}

function BlueprintRow({
  task,
  index,
  count,
  idBase,
  onChange,
  onMove,
  onRemove,
}: {
  task: TaskBlueprint;
  index: number;
  count: number;
  idBase: string;
  onChange: (fn: (t: TaskBlueprint) => void) => void;
  onMove: (step: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const subtasks = (task.subtasks ?? []).map((s) => s.title).join("\n");
  const links = (task.attachments ?? [])
    .map((a) => a.url || a.key || a.channel || "")
    .filter(Boolean)
    .join("\n");
  return (
    <>
      <tr>
        <td>
          <input
            type="text"
            aria-label={`Task ${index + 1} title`}
            value={task.title}
            onChange={(e) => onChange((t) => void (t.title = e.target.value))}
          />
        </td>
        <td>
          <input
            type="number"
            className="num-input"
            aria-label={`Task ${index + 1} offset in days`}
            value={task.offsetDays ?? ""}
            onChange={(e) =>
              onChange(
                (t) =>
                  void (t.offsetDays =
                    e.target.value === ""
                      ? null
                      : Math.trunc(Number(e.target.value))),
              )
            }
          />
        </td>
        <td>
          <select
            aria-label={`Task ${index + 1} weekend rule`}
            value={task.weekend ?? "keep"}
            onChange={(e) =>
              onChange((t) => void (t.weekend = e.target.value as WeekendRule))
            }
          >
            {(Object.keys(WEEKEND_LABEL) as WeekendRule[]).map((w) => (
              <option key={w} value={w}>
                {WEEKEND_LABEL[w]}
              </option>
            ))}
          </select>
        </td>
        <td>
          <input
            type="time"
            aria-label={`Task ${index + 1} time`}
            value={task.time ?? ""}
            onChange={(e) =>
              onChange((t) => void (t.time = e.target.value || null))
            }
          />
        </td>
        <td>
          <input
            type="text"
            aria-label={`Task ${index + 1} people`}
            placeholder="jess, maya"
            value={(task.people ?? []).join(", ")}
            onChange={(e) =>
              onChange(
                (t) =>
                  void (t.people = e.target.value
                    .split(/[,\s]+/)
                    .map((h) => h.replace(/^@/, ""))
                    .filter(Boolean)),
              )
            }
          />
        </td>
        <td className="row-actions">
          <IconButton
            label={`Star task ${index + 1}`}
            title={task.starred ? "Remove star" : "Star"}
            className={"star-btn" + (task.starred ? " on" : "")}
            aria-pressed={task.starred === true}
            onClick={() =>
              onChange((t) => {
                if (t.starred) delete t.starred;
                else t.starred = true;
              })
            }
          >
            <Icon name="star" size={14} />
          </IconButton>
          <IconButton
            label={open ? "Hide details" : "Notes, subtasks, links"}
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            <Icon name={open ? "chevronUp" : "chevronDown"} size={14} />
          </IconButton>
          <IconButton
            label={`Move task ${index + 1} up`}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <Icon name="arrowUp" size={14} />
          </IconButton>
          <IconButton
            label={`Move task ${index + 1} down`}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <Icon name="arrowDown" size={14} />
          </IconButton>
          <IconButton
            label={`Remove task ${index + 1}`}
            danger
            onClick={onRemove}
          >
            <Icon name="trash" size={14} />
          </IconButton>
        </td>
      </tr>
      {open && (
        <tr className="blueprint-details">
          <td colSpan={6}>
            <div className="grid-3">
              <div className="field">
                <label htmlFor={`${idBase}-notes`}>Notes</label>
                <textarea
                  id={`${idBase}-notes`}
                  rows={3}
                  value={task.notes ?? ""}
                  onChange={(e) =>
                    onChange((t) => void (t.notes = e.target.value))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor={`${idBase}-draft`}>
                  Draft (text to copy from the task)
                </label>
                <textarea
                  id={`${idBase}-draft`}
                  rows={3}
                  value={task.draft ?? ""}
                  onChange={(e) =>
                    onChange((t) => void (t.draft = e.target.value))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor={`${idBase}-sub`}>
                  Subtasks (one per line, due with the task)
                </label>
                <textarea
                  id={`${idBase}-sub`}
                  rows={3}
                  defaultValue={subtasks}
                  onBlur={(e) =>
                    onChange(
                      (t) =>
                        void (t.subtasks = e.target.value
                          .split("\n")
                          .map((s) => s.trim())
                          .filter(Boolean)
                          .map((title) => ({
                            title,
                            offsetDays: t.offsetDays ?? null,
                          }))),
                    )
                  }
                />
              </div>
              <div className="field">
                <label htmlFor={`${idBase}-links`}>
                  Links (one per line: URL, Jira key, #channel)
                </label>
                <textarea
                  id={`${idBase}-links`}
                  rows={3}
                  defaultValue={links}
                  onBlur={(e) =>
                    onChange(
                      (t) =>
                        void (t.attachments = e.target.value
                          .split("\n")
                          .map((s) => s.trim())
                          .filter(Boolean)
                          .map((v) =>
                            normalizeAttachment(
                              /^https?:/i.test(v)
                                ? { url: v }
                                : v.startsWith("#")
                                  ? { channel: v }
                                  : { key: v },
                            ),
                          )
                          .filter((a) => a !== null)),
                    )
                  }
                />
                {(task.attachments ?? []).length > 0 && (
                  <div className="field-hint">
                    {(task.attachments ?? [])
                      .map((a) =>
                        a.kind
                          ? attachmentLabel({
                              kind: a.kind,
                              url: a.url ?? "",
                              title: a.title ?? "",
                              channel: a.channel ?? "",
                              author: "",
                              quote: "",
                              key: a.key ?? "",
                            })
                          : "",
                      )
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
