import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { Checklist, ChecklistItem } from "@taskbook/core";
import { api } from "../lib/api";
import { plural, relativeTime } from "../lib/format";
import { useTaskActions } from "../lib/taskActions";
import { useQuery } from "../lib/useQuery";
import { Button } from "../components/ui/Button";
import { Callout } from "../components/ui/Callout";
import { useConfirm } from "../components/ui/ConfirmDialog";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { IconButton } from "../components/ui/IconButton";
import { Modal } from "../components/ui/Modal";
import { Page, PageHeader } from "../components/ui/Page";
import { Panel } from "../components/ui/Panel";
import { ViewTabs, type ViewDef } from "../components/ui/ViewTabs";
import "../components/checklists/checklists.css";
import "../components/project/project.css";

const TABS: ViewDef<"templates" | "checklists">[] = [
  { id: "templates", label: "Templates", icon: "template" },
  { id: "checklists", label: "Checklists", icon: "list" },
];

/** The Templates / Checklists tab row under the Templates page header. */
export function TemplatesTabs({
  current,
}: {
  current: "templates" | "checklists";
}) {
  return (
    <ViewTabs
      base="/templates"
      views={TABS}
      current={current}
      label="Templates and checklists"
    />
  );
}

/** Checklist cards: reusable lists of subtasks. */
export function ChecklistsPage() {
  const [creating, setCreating] = useState(false);
  const { data, error } = useQuery<Checklist[]>(
    "checklists",
    () => api.checklists(),
    ["checklists"],
  );
  return (
    <Page>
      <PageHeader
        title="Templates"
        subtitle="Checklists are reusable lists of subtasks: add one to any task from its panel."
        actions={
          <Button
            variant="primary"
            icon="plus"
            onClick={() => setCreating(true)}
          >
            New checklist
          </Button>
        }
      />
      <TemplatesTabs current="checklists" />
      {!data ? (
        <p className="muted">{error ?? "Loading…"}</p>
      ) : data.length === 0 ? (
        <EmptyState
          title="No checklists"
          message="Create one here, or save a task's subtasks as a checklist from its panel."
        />
      ) : (
        <ul className="project-grid" aria-label="Checklists">
          {data.map((c) => (
            <li key={c.id} className="project-card template-card">
              <div className="project-card-head">
                <span className="icon-tile icon-tile-md" aria-hidden="true">
                  <Icon name="list" size={19} />
                </span>
                <div className="project-card-title">
                  <h2>
                    <Link to={`/templates/checklists/${c.id}`}>{c.name}</Link>
                  </h2>
                  <div className="muted">
                    {plural(c.items.length, "item")} · changed{" "}
                    {relativeTime(c.updatedAt)}
                  </div>
                </div>
              </div>
              {c.items.length > 0 && (
                <ul className="checklist-preview">
                  {c.items.slice(0, 5).map((it, i) => (
                    <li key={i}>{it.title}</li>
                  ))}
                  {c.items.length > 5 && (
                    <li className="muted">
                      and {plural(c.items.length - 5, "more", "more")}
                    </li>
                  )}
                </ul>
              )}
              <div className="card-actions">
                <Link
                  className="btn small ghost"
                  to={`/templates/checklists/${c.id}`}
                >
                  Edit
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <NewChecklistModal open={creating} onClose={() => setCreating(false)} />
    </Page>
  );
}

function NewChecklistModal({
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
  useEffect(() => {
    if (open) setName("");
  }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = await act.run(api.createChecklist({ name: name.trim() }));
    if (c) {
      onClose();
      navigate(`/templates/checklists/${c.id}`);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="New checklist">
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

/** Edit one checklist: its name and items. */
export function ChecklistPage() {
  const { id = "" } = useParams();
  const { data, error } = useQuery<Checklist>(
    `checklist:${id}`,
    () => api.checklist(id),
    ["checklists"],
  );
  if (!data)
    return (
      <Page>
        <p className="muted">{error ?? "Loading…"}</p>
      </Page>
    );
  return <ChecklistEditor key={data.id} checklist={data} />;
}

interface DraftItem {
  key: number;
  title: string;
  notes: string;
  open: boolean;
}

interface Draft {
  name: string;
  items: DraftItem[];
}

let nextKey = 1;

function toDraft(c: Checklist): Draft {
  return {
    name: c.name,
    items: c.items.map((i) => ({
      key: nextKey++,
      title: i.title,
      notes: i.notes ?? "",
      open: false,
    })),
  };
}

function toItems(items: DraftItem[]): ChecklistItem[] {
  return items
    .filter((i) => i.title.trim())
    .map((i) =>
      i.notes.trim() ? { title: i.title, notes: i.notes } : { title: i.title },
    );
}

/** `items` with the one at `from` moved to `to`. */
function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [it] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, it!);
  return next;
}

function ChecklistEditor({ checklist }: { checklist: Checklist }) {
  const id = useId();
  const act = useTaskActions();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const listRef = useRef<HTMLOListElement>(null);
  const [draft, setDraft] = useState<Draft>(() => toDraft(checklist));
  const [dirty, setDirty] = useState(false);
  const [adding, setAdding] = useState("");
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<{ key: number | null; after: boolean }>();

  // A newer copy from the host (our save coming back, an MCP edit): take it
  // only when nothing here is unsaved, so typing is never overwritten.
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const seen = useRef(checklist.updatedAt);
  useEffect(() => {
    if (checklist.updatedAt === seen.current) return;
    seen.current = checklist.updatedAt;
    if (dirtyRef.current) return;
    setDraft(toDraft(checklist));
  }, [checklist]);

  const change = (fn: (d: Draft) => Draft) => {
    setDraft(fn);
    setDirty(true);
  };
  const setItem = (key: number, patch: Partial<DraftItem>) =>
    change((d) => ({
      ...d,
      items: d.items.map((i) => (i.key === key ? { ...i, ...patch } : i)),
    }));
  /** Move an item by `step` places; keep the focus on its title. */
  const move = (index: number, step: number, refocus = false) => {
    const key = draft.items[index]?.key;
    change((d) => ({ ...d, items: moved(d.items, index, index + step) }));
    if (refocus && key !== undefined)
      requestAnimationFrame(() =>
        listRef.current
          ?.querySelector<HTMLInputElement>(`[data-item="${key}"]`)
          ?.focus(),
      );
  };
  const endDrag = () => {
    setDragging(null);
    setOver(undefined);
  };

  const addItems = (text: string) => {
    const titles = text
      .split("\n")
      .map((t) => t.trim())
      .filter(Boolean);
    if (!titles.length) return;
    change((d) => ({
      ...d,
      items: [
        ...d.items,
        ...titles.map((title) => ({
          key: nextKey++,
          title,
          notes: "",
          open: false,
        })),
      ],
    }));
    setAdding("");
  };

  const save = async () => {
    const res = await act.run(
      api.updateChecklist(checklist.id, {
        name: draft.name.trim(),
        items: toItems(draft.items),
      }),
      "Checklist saved",
    );
    if (res) {
      seen.current = res.updatedAt;
      setDirty(false);
      // Keep rows (and their open notes) where the saved list matches.
      setDraft((d) => {
        const kept = d.items.filter((i) => i.title.trim());
        const next = toDraft(res);
        if (kept.length !== next.items.length) return next;
        return {
          name: next.name,
          items: next.items.map((i, n) => ({
            ...i,
            key: kept[n]!.key,
            open: kept[n]!.open,
          })),
        };
      });
    }
  };

  const onTitleKey = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const step = e.key === "ArrowUp" ? -1 : 1;
    const to = index + step;
    if (to < 0 || to >= draft.items.length) return;
    e.preventDefault();
    move(index, step, true);
  };

  return (
    <Page>
      <PageHeader
        eyebrow={<Link to="/templates/checklists">Checklists</Link>}
        title={
          <input
            className="page-title-input"
            aria-label="Checklist name"
            value={draft.name}
            onChange={(e) => {
              const name = e.target.value;
              change((d) => ({ ...d, name }));
            }}
          />
        }
        subtitle={plural(draft.items.length, "item")}
        actions={
          <Button
            variant="danger"
            icon="trash"
            onClick={async () => {
              const ok = await confirm({
                title: `Delete "${checklist.name}"?`,
                message: "Subtasks already added from it stay.",
                confirmLabel: "Delete",
                danger: true,
              });
              if (
                ok &&
                (await act.run(
                  api.deleteChecklist(checklist.id),
                  "Checklist deleted",
                )) !== null
              )
                navigate("/templates/checklists");
            }}
          >
            Delete
          </Button>
        }
      />
      <div className="toolbar template-toolbar">
        <span className="spacer" />
        {dirty && <span className="muted">Unsaved changes</span>}
        <Button
          disabled={!dirty}
          onClick={() => {
            setDraft(toDraft(checklist));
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
        Add it to a task from the task panel (Subtasks, Add checklist) or the
        command palette. Items the task already has are skipped. Drag to
        reorder, or use the arrows (Alt+Up / Alt+Down in a title).
      </Callout>
      <Panel title="Items">
        {draft.items.length > 0 && (
          <ol
            ref={listRef}
            className={
              "checklist-editor" +
              (over && over.key === null ? " drop-end" : "")
            }
            aria-label="Items"
            onDragOver={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              if (over?.key !== null) setOver({ key: null, after: true });
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging === null) return;
              const from = draft.items.findIndex((i) => i.key === dragging);
              const target =
                over?.key === null || over === undefined
                  ? draft.items.length
                  : draft.items.findIndex((i) => i.key === over.key) +
                    (over.after ? 1 : 0);
              endDrag();
              if (from < 0) return;
              const to = target > from ? target - 1 : target;
              if (to !== from) move(from, to - from);
            }}
          >
            {draft.items.map((item, i) => (
              <li
                key={item.key}
                className={
                  "checklist-edit-row" +
                  (dragging === item.key ? " dragging" : "") +
                  (over?.key === item.key && dragging !== item.key
                    ? over.after
                      ? " drop-after"
                      : " drop-before"
                    : "")
                }
                draggable
                onDragStart={(e) => {
                  setDragging(item.key);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", item.title);
                }}
                onDragEnd={endDrag}
                onDragOver={(e) => {
                  if (dragging === null) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  const after = e.clientY >= r.top + r.height / 2;
                  if (over?.key !== item.key || over.after !== after)
                    setOver({ key: item.key, after });
                }}
              >
                <div className="checklist-edit-main">
                  <span className="drag-handle" aria-hidden="true">
                    <Icon name="grip" size={14} />
                  </span>
                  <input
                    type="text"
                    data-item={item.key}
                    aria-label={`Item ${i + 1} title`}
                    placeholder="Item title"
                    value={item.title}
                    onChange={(e) =>
                      setItem(item.key, { title: e.target.value })
                    }
                    onKeyDown={(e) => onTitleKey(e, i)}
                  />
                  <IconButton
                    label={
                      item.open
                        ? `Hide notes of item ${i + 1}`
                        : `Notes of item ${i + 1}`
                    }
                    aria-expanded={item.open}
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        items: d.items.map((x) =>
                          x.key === item.key ? { ...x, open: !x.open } : x,
                        ),
                      }))
                    }
                  >
                    <Icon
                      name={item.notes.trim() ? "message" : "edit"}
                      size={14}
                    />
                  </IconButton>
                  <IconButton
                    label={`Move item ${i + 1} up`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <Icon name="arrowUp" size={14} />
                  </IconButton>
                  <IconButton
                    label={`Move item ${i + 1} down`}
                    disabled={i === draft.items.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <Icon name="arrowDown" size={14} />
                  </IconButton>
                  <IconButton
                    label={`Remove item ${i + 1}`}
                    danger
                    onClick={() =>
                      change((d) => ({
                        ...d,
                        items: d.items.filter((x) => x.key !== item.key),
                      }))
                    }
                  >
                    <Icon name="trash" size={14} />
                  </IconButton>
                </div>
                {item.open && (
                  <div className="field checklist-edit-notes">
                    <label htmlFor={`${id}-${item.key}-notes`}>
                      Notes (copied into the subtask)
                    </label>
                    <textarea
                      id={`${id}-${item.key}-notes`}
                      rows={3}
                      value={item.notes}
                      onChange={(e) =>
                        setItem(item.key, { notes: e.target.value })
                      }
                    />
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        <form
          className="stage-add"
          onSubmit={(e) => {
            e.preventDefault();
            addItems(adding);
          }}
        >
          <input
            type="text"
            aria-label="New item"
            placeholder="Add an item and press Enter"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text/plain");
              if (!text.includes("\n")) return;
              e.preventDefault();
              addItems(adding + text);
            }}
          />
          <Button type="submit" icon="plus" disabled={!adding.trim()}>
            Add
          </Button>
        </form>
      </Panel>
    </Page>
  );
}
