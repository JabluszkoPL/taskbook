import { clockText, type ID } from "@taskbook/core";
import { api, errorMessage } from "../../lib/api";
import { useFocus, useFocusSecondsLeft } from "../../lib/focus";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { useToast } from "../ui/Toast";
import "./focus.css";

/**
 * Mini Today's top line: the running focus session (time left and the
 * task, pause / resume and stop), or one whose time just ran out (mark
 * done, +5 min, dismiss). The title opens the task in the main window.
 */
export function MiniFocus({ onOpen }: { onOpen: (taskId: ID) => void }) {
  const focus = useFocus();
  const toast = useToast();
  const active = focus.active;
  const left = useFocusSecondsLeft(active);

  if (active)
    return (
      <div
        className={"mini-focus" + (active.running ? "" : " paused")}
        role="group"
        aria-label="Focus session"
      >
        <Icon name="timer" size={14} className="mini-focus-icon" />
        <span className="mini-focus-time" role="timer">
          {clockText(left)}
        </span>
        <button
          type="button"
          className="mini-focus-title"
          title={`Open "${active.title}"`}
          onClick={() => onOpen(active.taskId)}
        >
          {active.title}
        </button>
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

  const finished = focus.finished;
  if (!finished) return null;
  const markDone = async () => {
    try {
      await api.completeTask(finished.taskId);
      void focus.dismiss();
    } catch (err) {
      toast(errorMessage(err), { isError: true });
    }
  };
  return (
    <div className="mini-focus done" role="group" aria-label="Focus done">
      <Icon name="timer" size={14} className="mini-focus-icon" />
      <span className="mini-focus-time">Done</span>
      <button
        type="button"
        className="mini-focus-title"
        title={`Open "${finished.title}"`}
        onClick={() => onOpen(finished.taskId)}
      >
        {finished.title}
      </button>
      {finished.taskOpen && (
        <IconButton label="Mark done" onClick={() => void markDone()}>
          <Icon name="check" size={13} />
        </IconButton>
      )}
      {finished.taskOpen && (
        <button
          type="button"
          className="mini-focus-more"
          onClick={() => void focus.extend()}
        >
          +5 min
        </button>
      )}
      <IconButton label="Dismiss" onClick={() => void focus.dismiss()}>
        <Icon name="x" size={13} />
      </IconButton>
    </div>
  );
}
