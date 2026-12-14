import { useEffect, useId, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { PersonDetail } from "@taskbook/contracts";
import { fuzzyScore } from "@taskbook/core";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { plural } from "../lib/format";
import { useTaskActions } from "../lib/taskActions";
import { useQuery } from "../lib/useQuery";
import { personColor } from "../components/tasks/bits";
import { TaskList } from "../components/tasks/TaskList";
import { Button } from "../components/ui/Button";
import { useConfirm } from "../components/ui/ConfirmDialog";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { Avatar } from "../components/ui/IconTile";
import { Modal } from "../components/ui/Modal";
import { Page, PageHeader } from "../components/ui/Page";
import { Panel } from "../components/ui/Panel";

/** Everyone mentioned in tasks, with their open task counts. */
export function PeoplePage() {
  const app = useAppData();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const people = app.people.filter(
    (p) =>
      !query.trim() ||
      fuzzyScore(query, p.name) > 0 ||
      p.handle.includes(query.toLowerCase().replace(/^@/, "")),
  );
  return (
    <Page>
      <PageHeader
        title="People"
        subtitle={`${plural(app.people.length, "person", "people")} · created from @mentions or here`}
        actions={
          <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
            Add person
          </Button>
        }
      />
      <div className="filter-bar">
        <div className="search-box">
          <Icon name="search" size={15} />
          <input
            type="search"
            aria-label="Search people"
            placeholder="Search people…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      {people.length === 0 ? (
        <EmptyState
          title={app.people.length ? "Nobody matches" : "No people yet"}
          message="Mention someone in a task (@jess) and they appear here."
        />
      ) : (
        <Panel flush>
          <table className="data-table people-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Handle</th>
                <th scope="col">Slack</th>
                <th scope="col">Email</th>
                <th scope="col" className="num">
                  Open tasks
                </th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link to={`/people/${p.id}`} className="person-link">
                      <Avatar
                        name={p.name}
                        size="sm"
                        color={personColor(p.id)}
                      />
                      {p.name}
                    </Link>
                  </td>
                  <td className="muted">@{p.handle}</td>
                  <td className="muted">
                    {p.slackHandle ? `@${p.slackHandle}` : ""}
                  </td>
                  <td className="muted">{p.email}</td>
                  <td className="num">{p.openTaskCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      <NewPersonModal open={adding} onClose={() => setAdding(false)} />
    </Page>
  );
}

function NewPersonModal({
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
  const [handle, setHandle] = useState("");
  useEffect(() => {
    if (open) {
      setName("");
      setHandle("");
    }
  }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = await act.run(
      api.createPerson({
        name: name.trim(),
        handle: handle.trim() || undefined,
      }),
    );
    if (p) {
      onClose();
      navigate(`/people/${p.id}`);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Add person">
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
          <label htmlFor={`${id}-handle`}>Handle (optional)</label>
          <input
            id={`${id}-handle`}
            type="text"
            placeholder="made from the name"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
          />
        </div>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!name.trim()}>
            Add person
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** One person: editable details and their open tasks. */
export function PersonPage() {
  const { id = "" } = useParams();
  const { data, error } = useQuery<PersonDetail>(
    `person:${id}`,
    () => api.person(id),
    ["people", "tasks"],
  );
  if (!data)
    return (
      <Page>
        <p className="muted">{error ?? "Loading…"}</p>
      </Page>
    );
  return <PersonView key={data.person.id} detail={data} />;
}

function PersonView({ detail }: { detail: PersonDetail }) {
  const { person, openTasks } = detail;
  const id = useId();
  const act = useTaskActions();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: person.name,
    handle: person.handle,
    slackHandle: person.slackHandle,
    email: person.email,
    note: person.note,
  });
  useEffect(() => {
    setForm({
      name: person.name,
      handle: person.handle,
      slackHandle: person.slackHandle,
      email: person.email,
      note: person.note,
    });
  }, [person]);

  const commit = (key: keyof typeof form) => {
    const value = form[key].trim();
    if (value === person[key]) return;
    if (key === "name" && !value)
      return setForm((f) => ({ ...f, name: person.name }));
    void act.run(api.updatePerson(person.id, { [key]: value })).then((r) => {
      if (!r) setForm((f) => ({ ...f, [key]: person[key] }));
    });
  };
  const field = (key: keyof typeof form, label: string, placeholder = "") => (
    <div className="field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input
        id={`${id}-${key}`}
        type={key === "email" ? "email" : "text"}
        value={form[key]}
        placeholder={placeholder}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        onBlur={() => commit(key)}
      />
    </div>
  );

  return (
    <Page>
      <PageHeader
        eyebrow={<Link to="/people">People</Link>}
        leading={
          <Avatar name={person.name} color={personColor(person.id)} size="md" />
        }
        title={person.name}
        subtitle={`@${person.handle} · ${plural(openTasks.length, "open task")}`}
        actions={
          <Button
            variant="danger"
            icon="trash"
            onClick={async () => {
              const ok = await confirm({
                title: `Delete ${person.name}?`,
                message:
                  "They are removed from every task. Mentions in text stay as text.",
                confirmLabel: "Delete",
                danger: true,
              });
              if (
                ok &&
                (await act.run(
                  api.deletePerson(person.id),
                  "Person deleted",
                )) !== null
              )
                navigate("/people");
            }}
          >
            Delete
          </Button>
        }
      />
      <div className="grid-2 person-layout">
        <Panel title="Open tasks">
          <TaskList
            label={`${person.name}'s open tasks`}
            tasks={openTasks}
            empty="No open tasks"
          />
        </Panel>
        <Panel title="Details">
          <div className="form-grid">
            {field("name", "Name")}
            {field("handle", "Handle")}
            {field("slackHandle", "Slack handle", "without @")}
            {field("email", "Email")}
            {field("note", "Note")}
          </div>
        </Panel>
      </div>
    </Page>
  );
}
