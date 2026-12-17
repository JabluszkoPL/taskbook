import { useEffect, useId, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { PersonDetail } from "@taskbook/contracts";
import { fuzzyScore } from "@taskbook/core";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import { plural } from "../lib/format";
import { useTaskActions } from "../lib/taskActions";
import { useQuery } from "../lib/useQuery";
import { OneOnOne } from "../components/people/OneOnOne";
import { personColor } from "../components/tasks/bits";
import { TaskList } from "../components/tasks/TaskList";
import { Button } from "../components/ui/Button";
import { DraftInput } from "../components/ui/DraftField";
import { useToast } from "../components/ui/Toast";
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
                <th scope="col" className="num">
                  1:1 points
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
                  <td
                    className={
                      "num" + (p.openPointCount ? " points-count" : " muted")
                    }
                  >
                    {p.openPointCount}
                  </td>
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

/** One person: editable details, what waits on them and their open tasks. */
export function PersonPage() {
  const { id = "" } = useParams();
  const { data, error } = useQuery<PersonDetail>(
    `person:${id}`,
    () => api.person(id),
    ["people", "tasks", "talkingPoints"],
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
  const { person, openTasks, waitingOn } = detail;
  const id = useId();
  const act = useTaskActions();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  type Key = "name" | "handle" | "slackHandle" | "email" | "note";
  const field = (key: Key, label: string, placeholder = "") => (
    <div className="field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <DraftInput
        id={`${id}-${key}`}
        type={key === "email" ? "email" : "text"}
        value={person[key]}
        placeholder={placeholder}
        validate={
          key === "name" || key === "handle"
            ? (v) => (v.trim() ? null : `${label} can't be empty.`)
            : undefined
        }
        onReject={(m) => toast(m, { isError: true })}
        onCommit={(v) =>
          v.trim() === person[key]
            ? true
            : act.run(api.updatePerson(person.id, { [key]: v.trim() }))
        }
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
                  person.openPointCount > 0
                    ? `They are removed from every task, and their 1:1 talking points (${person.openPointCount} open) are deleted. Mentions in text stay as text.`
                    : "They are removed from every task, and their 1:1 talking points are deleted. Mentions in text stay as text.",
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
      <OneOnOne person={person} detail={detail} />
      <div className="grid-2 person-layout">
        <div className="stack">
          <Panel title="Waiting on them">
            <TaskList
              label={`Waiting on ${person.name}`}
              tasks={waitingOn}
              empty="Nothing waits on them"
            />
          </Panel>
          <Panel title="Open tasks">
            <TaskList
              label={`${person.name}'s open tasks`}
              tasks={openTasks}
              empty="No open tasks"
            />
          </Panel>
        </div>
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
