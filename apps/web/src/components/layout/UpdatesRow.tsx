import { useState } from "react";
import {
  hostUpdate,
  parseUpdateCheck,
  type UpdateCheckResult,
  type UpdateView,
} from "../../lib/hostBridge";
import { Button } from "../ui/Button";
import { SettingsRow } from "./SettingsRows";
import { useUpdateView } from "./UpdateButton";

/**
 * Settings > About's "Updates" row, in the desktop app only: a "Check for
 * updates" button that asks GitHub now and says what it found. Once a newer
 * version is known the row follows the same steps as the sidebar's update
 * button (download, restart), so either place can finish it.
 */
export function UpdatesRow() {
  const update = hostUpdate();
  const view = useUpdateView(update);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  if (!update) return null;

  const check = async () => {
    if (!update.check || checking) return;
    setChecking(true);
    try {
      setResult(parseUpdateCheck(await update.check()));
    } catch (err) {
      setResult({
        kind: "error",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setChecking(false);
    }
  };

  const { text, warning, control } = describe(view, result, {
    checking,
    canCheck: typeof update.check === "function",
    check: () => void check(),
    start: () => void update.start(),
    restart: () => void update.restart(),
    openInBrowser: () => void update.openInBrowser(),
  });

  return (
    <SettingsRow
      label="Updates"
      hint={
        <p
          className={"settings-hint" + (warning ? " about-warning" : "")}
          role="status"
          aria-live="polite"
        >
          {text}
        </p>
      }
    >
      {control}
    </SettingsRow>
  );
}

interface Actions {
  checking: boolean;
  canCheck: boolean;
  check: () => void;
  start: () => void;
  restart: () => void;
  openInBrowser: () => void;
}

function describe(
  view: UpdateView,
  result: UpdateCheckResult | null,
  a: Actions,
): { text: string; warning?: boolean; control?: JSX.Element } {
  switch (view.kind) {
    case "available":
      return {
        text: `Taskbook ${view.version} is available.`,
        control: view.install ? (
          <Button small variant="primary" icon="arrowDown" onClick={a.start}>
            Update now
          </Button>
        ) : (
          <Button
            small
            variant="primary"
            icon="external"
            onClick={a.openInBrowser}
          >
            Download
          </Button>
        ),
      };
    case "downloading":
      return {
        text: `Downloading Taskbook ${view.version}${
          view.progress === null
            ? "…"
            : ` - ${Math.floor(view.progress * 100)}%`
        }`,
      };
    case "ready":
      return {
        text: `Taskbook ${view.version} is downloaded. Restart to finish the update; your data stays where it is.`,
        control: (
          <Button small variant="primary" icon="refresh" onClick={a.restart}>
            Restart to update
          </Button>
        ),
      };
    case "installing":
      return { text: `Restarting into Taskbook ${view.version}…` };
    case "failed":
      return {
        text: `The update failed: ${view.message}`,
        warning: true,
        control: (
          <Button small icon="refresh" onClick={a.start}>
            Try again
          </Button>
        ),
      };
    case "none":
      break;
  }

  const control = a.canCheck ? (
    <Button
      small
      icon="refresh"
      onClick={a.check}
      aria-disabled={a.checking || undefined}
      aria-busy={a.checking || undefined}
    >
      {a.checking ? "Checking…" : "Check for updates"}
    </Button>
  ) : undefined;
  if (a.checking) return { text: "Checking for a newer version…", control };
  switch (result?.kind) {
    case "current":
      return {
        text:
          `You're up to date: v${result.version} is the latest version.` +
          (result.note ? ` ${result.note}` : ""),
        control,
      };
    case "newer":
      return { text: `Taskbook ${result.version} is available.`, control };
    case "error":
      return {
        text: `Couldn't check for updates: ${result.message}`,
        warning: true,
        control,
      };
    case "off":
      return { text: "This build doesn't check for updates.", control };
    default:
      return {
        text: a.canCheck
          ? "Taskbook also checks on its own every few hours."
          : "Use Check for Updates… in the Taskbook menu.",
        control,
      };
  }
}
