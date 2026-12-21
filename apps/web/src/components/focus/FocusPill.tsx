import { clockText } from "@taskbook/core";
import { useFocus, useFocusSecondsLeft } from "../../lib/focus";
import { useTaskPanel } from "../../lib/panel";
import { useSidebar } from "../../lib/sidebar";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import "./focus.css";

/**
 * The running focus session at the foot of the sidebar: the task's title
 * (opens it) and the time left, with pause / resume and stop. Collapsed,
 * it is the timer icon with the time under it. Nothing when no session is on.
 */
export function FocusPill() {
  const focus = useFocus();
  const { openTask } = useTaskPanel();
  const { collapsed } = useSidebar();
  const active = focus.active;
  const left = useFocusSecondsLeft(active);
  if (!active) return null;
  const time = clockText(left);
  const state = active.running ? "" : " (paused)";
  const summary = `Focus: ${active.title} · ${time} left${state}`;

  if (collapsed)
    return (
      <button
        type="button"
        className={"focus-pill-mini" + (active.running ? "" : " paused")}
        data-tip={summary}
        aria-label={`Focus${state}: ${active.title}`}
        onClick={() => openTask(active.taskId)}
      >
        <Icon name="timer" size={15} />
        <span className="focus-pill-time">{time}</span>
      </button>
    );

  return (
    <div
      className={"focus-pill" + (active.running ? "" : " paused")}
      role="group"
      aria-label="Focus session"
    >
      <button
        type="button"
        className="focus-pill-task"
        title={`Open "${active.title}"`}
        onClick={() => openTask(active.taskId)}
      >
        <Icon name="timer" size={15} className="focus-pill-icon" />
        <span className="focus-pill-title">{active.title}</span>
      </button>
      <span
        className="focus-pill-time"
        role="timer"
        aria-label={`${time} left${state}`}
      >
        {time}
      </span>
      {active.running ? (
        <IconButton label="Pause focus" onClick={() => void focus.pause()}>
          <Icon name="pause" size={12} />
        </IconButton>
      ) : (
        <IconButton label="Resume focus" onClick={() => void focus.resume()}>
          <Icon name="play" size={12} />
        </IconButton>
      )}
      <IconButton label="Stop focus" onClick={() => void focus.stop()}>
        <Icon name="stop" size={12} />
      </IconButton>
    </div>
  );
}
