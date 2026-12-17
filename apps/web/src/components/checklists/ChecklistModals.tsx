import {
  useEffect,
  useId,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Link } from "react-router-dom";
import { fuzzyScore, type Checklist, type ID } from "@taskbook/core";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { useTaskActions } from "../../lib/taskActions";
import { useQuery } from "../../lib/useQuery";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";
import "./checklists.css";

/** Does the search text name this checklist (its name, or one of its items)? */
export function checklistMatches(c: Checklist, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    fuzzyScore(q, c.name) > 0 ||
    c.name.toLowerCase().includes(q) ||
    c.items.some((i) => i.title.toLowerCase().includes(q))
  );
}

/** "Added 3 subtasks", with the ones the task already had. */
export function appliedMessage(added: number, skipped: number): string {
  const head = added
    ? `Added ${plural(added, "subtask")}`
    : "No new subtasks added";
  return skipped ? `${head} (${skipped} already there)` : head;
}

/**
 * Pick a checklist to add as subtasks of a task: a search box over names
 * and items, arrows to move, Enter to apply.
 */
export function ChecklistPicker({
  open,
  taskId,
  taskTitle,
  onClose,
}: {
  open: boolean;
  taskId: ID;
  taskTitle: string;
  onClose: () => void;
}) {
  const listId = useId();
  const act = useTaskActions();
  const toast = useToast();
  const q = useQuery<Checklist[]>(
    open ? "checklists" : null,
    () => api.checklists(),
    ["checklists"],
  );
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!open) return;
    setText("");
    setActive(0);
  }, [open]);

  const all = q.data ?? [];
  const items = all.filter((c) => checklistMatches(c, text));
  const current = Math.min(active, items.length - 1);

  const apply = async (c: Checklist | undefined) => {
    if (!c) return;
    onClose();
    const res = await act.run(api.applyChecklist(c.id, taskId));
    if (res) toast(appliedMessage(res.taskIds.length, res.skipped.length));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      void apply(items[current]);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a checklist"
      subtitle={`Its items become subtasks of "${taskTitle}". Ones it already has are skipped.`}
    >
      <div className="checklist-picker">
        <input
          type="text"
          role="combobox"
          aria-label="Search checklists"
          aria-autocomplete="list"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-activedescendant={
            items.length ? `${listId}-${current}` : undefined
          }
          placeholder="Search checklists…"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul
          id={listId}
          role="listbox"
          aria-label="Checklists"
          className="checklist-options"
        >
          {items.map((c, i) => (
            <li
              key={c.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              className={"checklist-option" + (i === current ? " active" : "")}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => void apply(c)}
            >
              <Icon name="list" size={15} />
              <span className="checklist-option-text">
                <span className="checklist-option-name">{c.name}</span>
                <span className="muted checklist-option-items">
                  {c.items.length
                    ? c.items.map((it) => it.title).join(" · ")
                    : "No items yet"}
                </span>
              </span>
              <span className="muted checklist-option-count">
                {plural(c.items.length, "item")}
              </span>
            </li>
          ))}
        </ul>
        {q.data && items.length === 0 && (
          <p className="muted checklist-none" role="status">
            {all.length ? (
              "No checklist matches."
            ) : (
              <>
                No checklists yet.{" "}
                <Link to="/templates/checklists" onClick={onClose}>
                  Create one
                </Link>
                , or save a task's subtasks as one.
              </>
            )}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Save a task's subtasks as a new checklist, named in the dialog. */
export function SaveChecklistModal({
  open,
  taskId,
  taskTitle,
  onClose,
}: {
  open: boolean;
  taskId: ID;
  taskTitle: string;
  onClose: () => void;
}) {
  const id = useId();
  const act = useTaskActions();
  const toast = useToast();
  const [name, setName] = useState(taskTitle);
  useEffect(() => {
    if (open) setName(taskTitle);
  }, [open, taskTitle]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const saved = await act.run(
      api.saveAsChecklist(taskId, { name: name.trim() }),
    );
    if (saved) {
      toast(`Saved checklist "${saved.name}"`);
      onClose();
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Save subtasks as checklist"
      subtitle="Its subtasks (not cancelled ones) become a checklist you can add to any task."
    >
      <form className="form-grid" onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor={`${id}-name`}>Checklist name</label>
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
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
