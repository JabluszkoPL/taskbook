import { useRef, useState } from "react";
import type { BackupFile, SnapshotInfo } from "@taskbook/contracts";
import { checkBackup } from "@taskbook/contracts";
import { api, errorMessage } from "../../lib/api";
import { formatInstant, plural } from "../../lib/format";
import { useTaskActions } from "../../lib/taskActions";
import { useQuery } from "../../lib/useQuery";
import { Button } from "../ui/Button";
import { useConfirm } from "../ui/ConfirmDialog";
import { SettingsGroup, SettingsRow } from "./SettingsRows";

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`;
}

/**
 * Export everything as JSON, restore from a file (with a preview of what it
 * holds first), and the automatic daily snapshots in the data folder.
 */
export function BackupSection() {
  const act = useTaskActions();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{
    name: string;
    file: BackupFile;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const snapshots = useQuery<SnapshotInfo[]>("snapshots", api.snapshots, [
    "settings",
  ]);

  const pick = async (f: File | undefined) => {
    setProblem(null);
    setPending(null);
    if (!f) return;
    try {
      const parsed: unknown = JSON.parse(await f.text());
      const bad = checkBackup(parsed);
      if (bad) setProblem(bad);
      else setPending({ name: f.name, file: parsed as BackupFile });
    } catch (err) {
      setProblem(`Not a JSON file: ${errorMessage(err)}`);
    }
  };

  const restore = async () => {
    if (!pending) return;
    const ok = await confirm({
      title: "Replace all data?",
      message:
        "Everything in Taskbook is replaced by this backup. Today's snapshot is refreshed first, so you can go back to it.",
      confirmLabel: "Restore",
      danger: true,
    });
    if (!ok) return;
    if (await act.run(api.restore(pending.file), "Backup restored"))
      setPending(null);
  };

  const d = pending?.file.data;
  return (
    <>
      <SettingsGroup
        title="Backup"
        icon="download"
        description={
          <p>
            A full JSON copy of your projects, tasks, people, templates, history
            and settings. The MCP token is never included.
          </p>
        }
      >
        <SettingsRow label="Export everything">
          <a className="btn" href="/api/backup" download>
            Download backup
          </a>
        </SettingsRow>
        <SettingsRow
          label="Restore from a file"
          hint={
            problem ? (
              <p className="settings-hint about-warning" role="alert">
                {problem}
              </p>
            ) : undefined
          }
        >
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="visually-hidden"
            aria-label="Backup file"
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <Button icon="upload" onClick={() => fileRef.current?.click()}>
            Choose file…
          </Button>
        </SettingsRow>
        {pending && d && (
          <div className="backup-preview" tabIndex={-1}>
            <p className="backup-preview-summary">
              <strong>{pending.name}</strong>, exported{" "}
              {formatInstant(pending.file.exportedAt)} from v
              {pending.file.appVersion}: {plural(d.projects.length, "project")},{" "}
              {plural(d.tasks.length, "task")},{" "}
              {plural(d.people.length, "person", "people")},{" "}
              {plural(d.templates.length, "template")},{" "}
              {d.checklists
                ? `${plural(d.checklists.length, "checklist")}, `
                : ""}
              {d.talkingPoints
                ? `${plural(d.talkingPoints.length, "1:1 talking point")}, `
                : ""}
              {plural(d.history.length, "history event")}.
            </p>
            <div className="settings-actions">
              <Button onClick={() => setPending(null)}>Cancel</Button>
              <Button variant="danger" onClick={() => void restore()}>
                Restore this backup
              </Button>
            </div>
          </div>
        )}
      </SettingsGroup>
      <SettingsGroup
        title="Daily snapshots"
        icon="history"
        description={
          <p>
            Taskbook saves one snapshot a day in its data folder and keeps the
            last 14.
          </p>
        }
      >
        {snapshots.data && snapshots.data.length > 0 ? (
          <ul className="snapshot-list">
            {snapshots.data.map((s) => (
              <li key={s.file}>
                <code>{s.file}</code>
                <span className="muted">{kb(s.bytes)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="settings-hint">
            {snapshots.error ?? "No snapshots yet."}
          </p>
        )}
        <div className="settings-actions">
          <Button
            icon="refresh"
            onClick={async () => {
              if (await act.run(api.takeSnapshot(), "Snapshot saved"))
                snapshots.reload();
            }}
          >
            Take a snapshot now
          </Button>
        </div>
      </SettingsGroup>
    </>
  );
}
