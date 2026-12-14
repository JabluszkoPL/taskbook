import { useId, useRef, useState } from "react";
import type { ImportReport } from "@taskbook/contracts";
import { api, errorMessage } from "../../lib/api";
import { plural } from "../../lib/format";
import { Button } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { useToast } from "../ui/Toast";
import { SettingsGroup } from "./SettingsRows";

/**
 * Import from the old Google Doc: paste (or load) its Markdown export,
 * preview what would be created (a dry run on the host), then apply.
 * Re-importing never duplicates: tasks are matched by project, title and due.
 */
export function ImportSection() {
  const id = useId();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [markdown, setMarkdown] = useState("");
  const [preview, setPreview] = useState<ImportReport | null>(null);
  const [result, setResult] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const report = await api.importMarkdown({ markdown, dryRun });
      if (dryRun) {
        setPreview(report);
        setResult(null);
      } else {
        setResult(report);
        setPreview(null);
        toast(`Imported ${plural(report.created.tasks, "task")}`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const report = result ?? preview;
  return (
    <SettingsGroup
      title="Import from Google Doc"
      icon="upload"
      description={
        <p>
          In Google Docs choose File → Download → Markdown (.md), then load the
          file or paste its text. <code># Heading</code> becomes a project,{" "}
          <code>## Heading</code> a stage, <code>☐</code>/<code>☑</code> lines
          tasks with their 📅 dates and links. Nothing changes until you apply.
        </p>
      }
    >
      <div className="import-box">
        <label className="visually-hidden" htmlFor={`${id}-md`}>
          Markdown
        </label>
        <textarea
          id={`${id}-md`}
          className="import-text"
          rows={10}
          placeholder={"# Project\n☐ Task 📅 2026-12-15\n☑ Done task"}
          value={markdown}
          onChange={(e) => {
            setMarkdown(e.target.value);
            setPreview(null);
            setResult(null);
          }}
        />
        <div className="settings-actions">
          <input
            ref={fileRef}
            type="file"
            accept=".md,.markdown,.txt,text/markdown,text/plain"
            className="visually-hidden"
            aria-label="Markdown file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setMarkdown(await f.text());
              setPreview(null);
              setResult(null);
              e.target.value = "";
            }}
          />
          <Button icon="upload" onClick={() => fileRef.current?.click()}>
            Load .md file…
          </Button>
          <span className="spacer" />
          <Button
            disabled={!markdown.trim() || busy}
            onClick={() => void run(true)}
          >
            Preview
          </Button>
          <Button
            variant="primary"
            disabled={!preview || busy}
            onClick={() => void run(false)}
          >
            Apply import
          </Button>
        </div>
      </div>
      {error && (
        <Callout tone="danger" role="alert">
          {error}
        </Callout>
      )}
      {report && (
        <div className="import-report" aria-live="polite">
          <Callout
            tone={result ? "success" : "info"}
            title={result ? "Imported" : "Preview: nothing has changed yet"}
          >
            The document has {plural(report.parsed.projects, "project")},{" "}
            {plural(report.parsed.stages, "stage")} and{" "}
            {plural(report.parsed.tasks, "task")} ({report.parsed.open} open,{" "}
            {report.parsed.done} done,{" "}
            {plural(report.parsed.attachments, "link")}).{" "}
            {result ? "Created" : "Would create"}{" "}
            {plural(report.created.projects, "project")},{" "}
            {plural(report.created.stages, "stage")},{" "}
            {plural(report.created.tasks, "task")},{" "}
            {plural(report.created.people, "person", "people")}
            {report.existingTasks > 0 &&
              `; ${plural(report.existingTasks, "task")} already there (skipped)`}
            .
          </Callout>
          {report.projects.length > 0 && (
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Project</th>
                  <th scope="col" className="num">
                    New tasks
                  </th>
                  <th scope="col" className="num">
                    Already there
                  </th>
                  <th scope="col" className="num">
                    New stages
                  </th>
                  <th scope="col">Note</th>
                </tr>
              </thead>
              <tbody>
                {report.projects.map((p) => (
                  <tr key={p.name}>
                    <td>{p.name}</td>
                    <td className="num">{p.newTasks}</td>
                    <td className="num">{p.existingTasks}</td>
                    <td className="num">{p.newStages}</td>
                    <td className="muted">
                      {p.created ? "new project" : "merged into existing"}
                      {p.archived ? ", archived" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {report.skipped.length > 0 && (
            <details className="import-skipped">
              <summary>{plural(report.skipped.length, "line")} skipped</summary>
              <ul>
                {report.skipped.map((s) => (
                  <li key={s.line}>
                    Line {s.line}: <code>{s.text}</code>{" "}
                    <span className="muted">({s.reason})</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </SettingsGroup>
  );
}
