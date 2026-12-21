import { useEffect, useRef, useState } from "react";
import { useConfirm } from "../ui/ConfirmDialog";
import { Icon, type IconName } from "../ui/Icon";
import { useSidebar } from "../../lib/sidebar";
import { tipProps } from "./SidebarTip";
import {
  hostUpdate,
  parseUpdateView,
  type HostUpdate,
  type UpdateView,
} from "../../lib/hostBridge";

/** The desktop app's update state, live; "none" in a browser tab. */
export function useUpdateView(update: HostUpdate | null): UpdateView {
  const [view, setView] = useState<UpdateView>({ kind: "none" });
  useEffect(() => {
    if (!update) return;
    let live = true;
    const off = update.onChange((raw) => setView(parseUpdateView(raw)));
    update
      .view()
      .then((raw) => {
        if (live) setView(parseUpdateView(raw));
      })
      .catch(() => undefined);
    return () => {
      live = false;
      off();
    };
  }, [update]);
  return view;
}

function percent(progress: number | null): string {
  return progress === null ? "" : ` ${Math.floor(progress * 100)}%`;
}

/**
 * The update button at the foot of the sidebar, in the desktop app only:
 * an arrow on a coloured tile when a newer version is out; a click
 * downloads it (progress on the button), then the tile turns into a
 * restart icon and Taskbook asks whether to restart now. "Later" keeps
 * the restart icon, and a click asks again. A failed download says why
 * and retries on click, with the browser download next to it.
 */
export function UpdateButton() {
  const update = hostUpdate();
  const view = useUpdateView(update);
  const confirm = useConfirm();
  const { collapsed } = useSidebar();
  // Asked to download from this page: ask about the restart once it is ready.
  const askWhenReady = useRef(false);
  const asking = useRef(false);

  const askRestart = async (version: string) => {
    if (!update || asking.current) return;
    asking.current = true;
    try {
      const yes = await confirm({
        title: `Taskbook ${version} is ready`,
        message:
          "Restart Taskbook now to finish the update? Your data stays where it is.",
        confirmLabel: "Restart Now",
        cancelLabel: "Later",
      });
      if (yes) await update.restart();
    } finally {
      asking.current = false;
    }
  };

  useEffect(() => {
    if (view.kind === "ready" && askWhenReady.current) {
      askWhenReady.current = false;
      void askRestart(view.version);
    }
    if (view.kind === "failed") askWhenReady.current = false;
    // askRestart only reads refs and stable values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  if (!update || view.kind === "none") return null;

  const start = () => {
    askWhenReady.current = true;
    void update.start();
  };

  let icon: IconName = "arrowDown";
  let label: string;
  let title: string;
  let onClick: (() => void) | undefined;
  switch (view.kind) {
    case "available":
      label = `Update to ${view.version}`;
      title = view.install
        ? `Taskbook ${view.version} is available. Click to download it.`
        : `Taskbook ${view.version} is available. Click to download it in your browser.`;
      onClick = view.install ? start : () => void update.openInBrowser();
      break;
    case "downloading":
      label = `Downloading${percent(view.progress)}`;
      title = `Downloading Taskbook ${view.version}`;
      break;
    case "ready":
      icon = "refresh";
      label = "Restart to update";
      title = `Taskbook ${view.version} is downloaded. Click to restart into it.`;
      onClick = () => void askRestart(view.version);
      break;
    case "installing":
      icon = "refresh";
      label = "Restarting…";
      title = `Installing Taskbook ${view.version}`;
      break;
    case "failed":
      icon = "alert";
      label = "Update failed - retry";
      title = `${view.message} Click to try again.`;
      onClick = start;
      break;
  }

  const busy = view.kind === "downloading" || view.kind === "installing";
  const progress =
    view.kind === "downloading" && view.progress !== null
      ? view.progress
      : null;

  return (
    <div className={`update-row update-${view.kind}`}>
      <button
        type="button"
        className="sidebar-link sidebar-footer-btn update-btn"
        onClick={onClick}
        disabled={!onClick}
        aria-busy={busy || undefined}
        {...tipProps(collapsed, title)}
      >
        <span className="update-tile" aria-hidden="true">
          {busy ? (
            <ProgressRing value={progress} />
          ) : (
            <Icon name={icon} size={13} />
          )}
        </span>
        <span className="sidebar-label">{label}</span>
      </button>
      {view.kind === "failed" && (
        <button
          type="button"
          className="update-browser"
          onClick={() => void update.openInBrowser()}
          title="Download in your browser instead"
          aria-label="Download in browser"
        >
          <Icon name="external" size={14} />
        </button>
      )}
      {view.kind === "downloading" && (
        <span
          className="update-bar"
          role="progressbar"
          aria-label={`Downloading Taskbook ${view.version}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={
            progress === null ? undefined : Math.floor(progress * 100)
          }
        >
          <span
            className={
              "update-bar-fill" + (progress === null ? " indeterminate" : "")
            }
            style={{
              width: progress === null ? undefined : `${progress * 100}%`,
            }}
          />
        </span>
      )}
    </div>
  );
}

/** A small ring on the tile: filled to `value`, spinning when unknown. */
function ProgressRing({ value }: { value: number | null }) {
  const r = 6;
  const c = 2 * Math.PI * r;
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      className={"update-ring" + (value === null ? " spinning" : "")}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r={r} className="update-ring-track" />
      <circle
        cx="8"
        cy="8"
        r={r}
        className="update-ring-value"
        strokeDasharray={c}
        strokeDashoffset={value === null ? c * 0.7 : c * (1 - value)}
      />
    </svg>
  );
}
