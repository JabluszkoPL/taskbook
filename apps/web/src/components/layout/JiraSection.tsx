import { useEffect, useId, useState } from "react";
import type { JiraInfo, JiraTestResult } from "@taskbook/contracts";
import {
  JIRA_REFRESH_MINUTES,
  normalizeJiraSite,
  type JiraRefreshMinutes,
  type JiraSettings,
} from "@taskbook/core";
import { api } from "../../lib/api";
import { useAppData } from "../../lib/appData";
import { formatInstant, relativeTime } from "../../lib/format";
import { useTaskActions } from "../../lib/taskActions";
import { useQuery } from "../../lib/useQuery";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { DraftInput } from "../ui/DraftField";
import { Segmented } from "../ui/Segmented";
import { SettingsGroup, SettingsRow } from "./SettingsRows";

export const TOKEN_PAGE =
  "https://id.atlassian.com/manage-profile/security/api-tokens";

const INTERVAL_LABEL: Record<JiraRefreshMinutes, string> = {
  15: "15 min",
  30: "30 min",
  60: "1 hour",
};

/**
 * Settings > Jira: the site, the Atlassian email and an API token (sent to
 * the host once, never shown again), how often to refresh, and the last
 * refresh, and a "Test connection" that signs in to Jira once and says as
 * whom (or what to fix). The host does the asking (packages/host/src/jira.ts); this page
 * only reads Jira statuses into Taskbook, it never changes Jira.
 */
export function JiraSection() {
  const id = useId();
  const app = useAppData();
  const act = useTaskActions();
  const { data, error, reload } = useQuery<JiraInfo>("jira", api.jira, [
    "settings",
    "tasks",
  ]);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<JiraTestResult | null>(null);
  const jira = app.settings.jira;
  // A result is about the details it tried; new ones make it stale.
  useEffect(() => setTest(null), [jira.site, jira.email, data?.hasToken]);

  const patch = (p: Partial<JiraSettings>) =>
    void act.run(api.patchSettings({ jira: p }));

  const saveToken = async () => {
    if (!token.trim()) return;
    setBusy(true);
    const ok = await act.run(api.setJiraToken(token.trim()), "Token saved");
    setBusy(false);
    if (ok) setToken("");
    reload();
  };
  /** A token typed but not saved yet is the one tried. */
  const testConnection = async () => {
    setTesting(true);
    setTest(null);
    try {
      setTest(await api.testJira(token.trim() || undefined));
    } catch (err) {
      setTest({
        ok: false,
        message: (err as Error).message || "Taskbook could not run the test.",
        displayName: null,
        emailAddress: null,
      });
    } finally {
      setTesting(false);
    }
  };
  const canTest =
    !!jira.site && !!jira.email && (!!token.trim() || !!data?.hasToken);
  const refresh = async () => {
    setBusy(true);
    await act.run(api.refreshJira());
    setBusy(false);
    reload();
  };

  const last = data?.lastSync ?? null;
  const status = !data ? null : !data.active ? (
    <Badge tone="neutral" dot>
      {jira.enabled ? "Not set up" : "Off"}
    </Badge>
  ) : last && !last.ok ? (
    <Badge tone="danger" dot>
      Failing
    </Badge>
  ) : (
    <Badge tone="success" dot>
      On
    </Badge>
  );

  return (
    <>
      <SettingsGroup
        title="Jira"
        icon="jira"
        status={status}
        description={
          <p>
            Keep the status of Jira tickets linked from your tasks up to date.
            Taskbook asks Jira for the status of every ticket linked from an
            open task or project and shows it on the link. It only reads:
            nothing is ever changed in Jira.
          </p>
        }
      >
        <SettingsRow
          label="Refresh statuses automatically"
          htmlFor={`${id}-on`}
        >
          <input
            id={`${id}-on`}
            type="checkbox"
            className="settings-switch"
            checked={jira.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
        </SettingsRow>
        <SettingsRow label="Refresh every">
          <Segmented<`${JiraRefreshMinutes}`>
            label="Refresh every"
            size="sm"
            value={`${jira.refreshMinutes}`}
            onChange={(v) =>
              patch({ refreshMinutes: Number(v) as JiraRefreshMinutes })
            }
            options={JIRA_REFRESH_MINUTES.map((m) => ({
              value: `${m}` as const,
              label: INTERVAL_LABEL[m],
            }))}
          />
        </SettingsRow>
        <SettingsRow
          label="Jira site"
          htmlFor={`${id}-site`}
          stacked
          hint={
            <p className="settings-hint">
              Where your tickets live. Bare keys like ABC-123 open here.
            </p>
          }
        >
          <DraftInput
            id={`${id}-site`}
            type="url"
            value={jira.site}
            placeholder="https://acme.atlassian.net"
            validate={(v) =>
              !v.trim() || normalizeJiraSite(v)
                ? null
                : "The site is an https address, like https://acme.atlassian.net."
            }
            onCommit={(v) =>
              patch({ site: v.trim() ? (normalizeJiraSite(v) ?? v) : "" })
            }
          />
        </SettingsRow>
        <SettingsRow
          label="Atlassian email"
          htmlFor={`${id}-email`}
          hint={
            <p className="settings-hint">The account the API token is for.</p>
          }
        >
          <DraftInput
            id={`${id}-email`}
            type="email"
            autoComplete="off"
            value={jira.email}
            placeholder="you@example.com"
            onCommit={(email) => patch({ email: email.trim() })}
          />
        </SettingsRow>
        <SettingsRow
          label="API token"
          htmlFor={`${id}-token`}
          stacked
          hint={
            <p className="settings-hint">
              {data?.hasToken
                ? "A token is saved on this Mac (not in backups). Paste a new one to replace it."
                : "Make one at "}
              {!data?.hasToken && (
                <a href={TOKEN_PAGE} target="_blank" rel="noreferrer noopener">
                  id.atlassian.com
                </a>
              )}
              {!data?.hasToken &&
                " (Security > API tokens) and paste it here. It is kept on this Mac only, never in backups."}
            </p>
          }
        >
          <form
            className="settings-actions"
            onSubmit={(e) => {
              e.preventDefault();
              void saveToken();
            }}
          >
            <input
              id={`${id}-token`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={data?.hasToken ? "••••••••  saved" : "API token"}
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setTest(null);
              }}
            />
            <Button type="submit" disabled={busy || !token.trim()}>
              Save token
            </Button>
            {data?.hasToken && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={async () => {
                  await act.run(api.clearJiraToken(), "Token removed");
                  reload();
                }}
              >
                Remove
              </Button>
            )}
          </form>
        </SettingsRow>
        <SettingsRow
          label="Connection"
          hint={
            <p
              className={
                "settings-hint" +
                (test ? (test.ok ? " jira-test-ok" : " jira-test-failed") : "")
              }
              role="status"
              aria-live="polite"
            >
              {testing
                ? "Asking Jira…"
                : test
                  ? test.message
                  : canTest
                    ? token.trim()
                      ? "Tries the token you typed (not saved yet) with the site and email."
                      : "Signs in to Jira once with the site, email and token."
                    : "Fill in the site, email and an API token, then test them."}
            </p>
          }
        >
          <Button
            icon="jira"
            disabled={testing || !canTest}
            onClick={() => void testConnection()}
          >
            {testing ? "Testing…" : "Test connection"}
          </Button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Last refresh" icon="refresh">
        <SettingsRow
          label={
            last
              ? `${last.ok ? "Refreshed" : "Tried"} ${relativeTime(last.at)}`
              : "Not refreshed yet"
          }
          hint={
            <p className="settings-hint" role="status" aria-live="polite">
              {error ??
                (last
                  ? last.message
                  : data?.active
                    ? "The first refresh runs shortly after Taskbook starts."
                    : "Add your email and an API token to start.")}
              {data?.nextSyncAt && ` Next: ${formatInstant(data.nextSyncAt)}.`}
            </p>
          }
        >
          <Button
            icon="refresh"
            disabled={busy || !data?.active || data.syncing}
            onClick={() => void refresh()}
          >
            {busy || data?.syncing ? "Refreshing…" : "Refresh now"}
          </Button>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
