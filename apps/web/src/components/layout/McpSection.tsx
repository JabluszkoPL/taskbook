import { useId, useState } from "react";
import type { McpInfo } from "@taskbook/contracts";
import { api } from "../../lib/api";
import { useAppData } from "../../lib/appData";
import { useTaskActions } from "../../lib/taskActions";
import { useQuery } from "../../lib/useQuery";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";
import { SettingsGroup, SettingsRow } from "./SettingsRows";

/** How Claude Code names an MCP prompt of the `taskbook` server. */
export function promptCommand(name: string): string {
  return `/mcp__taskbook__${name}`;
}

/**
 * AI assistants (adapted from Planner's McpSection): enable the endpoint,
 * allow writes (default on), copy the setup for Claude Code, Codex or a JSON
 * config, make a new token, and see the ready-made prompts. The setup
 * strings and the prompts come from `GET /api/mcp`.
 */
export function McpSection() {
  const id = useId();
  const app = useAppData();
  const toast = useToast();
  const act = useTaskActions();
  const { data, error, reload } = useQuery<McpInfo>("mcp", api.mcp, [
    "settings",
  ]);
  const [copied, setCopied] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mcp = app.settings.mcp;

  const patch = async (p: { enabled?: boolean; allowWrites?: boolean }) => {
    setBusy(true);
    await act.run(api.patchSettings({ mcp: p }));
    setBusy(false);
  };

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`Copied the ${label}. It contains your access token.`);
    } catch {
      setCopied(null);
      toast("Couldn't copy to the clipboard.", { isError: true });
    }
  };

  const copyCommand = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedPrompt(`Copied ${command}.`);
    } catch {
      setCopiedPrompt(null);
      toast("Couldn't copy to the clipboard.", { isError: true });
    }
  };

  return (
    <>
      <SettingsGroup
        title="AI assistants (MCP)"
        icon="sparkle"
        status={
          <Badge tone={mcp.enabled ? "success" : "neutral"} dot>
            {mcp.enabled ? "On" : "Off"}
          </Badge>
        }
        description={
          <p>
            Let Claude Code, Codex and other MCP clients on this Mac read your
            agenda, projects and tasks while Taskbook runs, and (when allowed)
            add, update, postpone and complete them. Every change they make is
            in History as "AI (MCP)".
          </p>
        }
      >
        <SettingsRow
          label="Allow AI clients to connect"
          htmlFor={`${id}-on`}
          hint={
            <p className="settings-hint">
              {data ? `Endpoint: ${data.url}` : (error ?? "")}
            </p>
          }
        >
          <input
            id={`${id}-on`}
            type="checkbox"
            className="settings-switch"
            checked={mcp.enabled}
            disabled={busy}
            onChange={(e) => void patch({ enabled: e.target.checked })}
          />
        </SettingsRow>
        <SettingsRow
          label="Allow changes"
          htmlFor={`${id}-writes`}
          hint={
            <p className="settings-hint">
              {mcp.allowWrites
                ? "Clients can create, edit, postpone, complete and delete tasks."
                : "Read only: write tools are hidden and refused."}
            </p>
          }
        >
          <input
            id={`${id}-writes`}
            type="checkbox"
            className="settings-switch"
            checked={mcp.allowWrites}
            disabled={busy || !mcp.enabled}
            onChange={(e) => void patch({ allowWrites: e.target.checked })}
          />
        </SettingsRow>
      </SettingsGroup>

      {mcp.enabled && data && (
        <SettingsGroup
          title="Connect a client"
          icon="plug"
          description={
            <p>
              Copy a client's setup and run it in Terminal (or paste the JSON
              into the client's MCP settings).
            </p>
          }
        >
          <div
            className="settings-actions"
            role="group"
            aria-label="Copy client setup"
          >
            <Button
              icon="copy"
              onClick={() =>
                void copy("Claude Code command", data.setup.claudeCode)
              }
            >
              Copy for Claude Code
            </Button>
            <Button
              icon="copy"
              onClick={() => void copy("Codex commands", data.setup.codex)}
            >
              Copy for Codex
            </Button>
            <Button
              icon="copy"
              onClick={() => void copy("JSON config", data.setup.json)}
            >
              Copy JSON config
            </Button>
          </div>
          <p className="settings-hint" role="status" aria-live="polite">
            {copied ?? ""}
          </p>
          <SettingsRow
            label="Access token"
            hint={
              <p className="settings-hint">
                A new token locks out every client set up with the old one.
              </p>
            }
          >
            <Button
              icon="refresh"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                if (await act.run(api.newMcpToken())) {
                  reload();
                  setCopied(
                    "New token made. Clients set up before now need their setup copied again.",
                  );
                }
                setBusy(false);
              }}
            >
              New token
            </Button>
          </SettingsRow>
        </SettingsGroup>
      )}

      {mcp.enabled && data && data.prompts.length > 0 && (
        <SettingsGroup
          title="Ready-made prompts"
          icon="command"
          description={
            <p>
              Connected clients that support MCP prompts offer these. In Claude
              Code, type the command; each one starts from a fresh snapshot of
              your tasks
              {mcp.allowWrites
                ? " and changes nothing until you agree."
                : ". With changes off, the assistant only proposes."}
            </p>
          }
        >
          {data.prompts.map((p) => {
            const command = promptCommand(p.name);
            const args = p.arguments
              .map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`))
              .join(" ");
            return (
              <SettingsRow
                key={p.name}
                label={p.title}
                hint={
                  <p className="settings-hint">
                    <code>
                      {command}
                      {args ? ` ${args}` : ""}
                    </code>{" "}
                    {p.description}
                  </p>
                }
              >
                <Button
                  icon="copy"
                  aria-label={`Copy ${command}`}
                  onClick={() => void copyCommand(command)}
                >
                  Copy
                </Button>
              </SettingsRow>
            );
          })}
          <p className="settings-hint" role="status" aria-live="polite">
            {copiedPrompt ?? ""}
          </p>
        </SettingsGroup>
      )}
    </>
  );
}
