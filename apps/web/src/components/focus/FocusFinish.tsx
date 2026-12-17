import { useEffect } from "react";
import { focusDurationText } from "@taskbook/core";
import { useAppData } from "../../lib/appData";
import { playCelebrationSound } from "../../lib/celebrationSound";
import { useFocus } from "../../lib/focus";
import { useTaskPanel } from "../../lib/panel";
import { useTaskActions } from "../../lib/taskActions";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import "./focus.css";

/** A session that ended longer ago than this gets no sound when it shows. */
export const FOCUS_SOUND_FRESH_MS = 60_000;

/** Sessions this page has sounded for, so a refetch does not play it again. */
const sounded = new Set<string>();

/** Tests: forget which sessions sounded. */
export function resetFocusSounds(): void {
  sounded.clear();
}

/**
 * When a session's time runs out the window asks what next: "Mark done",
 * "+5 min" (a new 5-minute session on the task; both only while the task is
 * open) or "Dismiss". Every window
 * shows it until one of them answers. With celebration sound on, a visible
 * window plays the soft chime once when it appears.
 */
export function FocusFinish() {
  const focus = useFocus();
  const app = useAppData();
  const act = useTaskActions();
  const { openTask } = useTaskPanel();
  const finished = focus.finished;
  const { sound, volume } = app.settings.celebrations;

  useEffect(() => {
    if (!finished || sounded.has(finished.id)) return;
    sounded.add(finished.id);
    const fresh = Date.now() - Date.parse(finished.endedAt);
    if (
      sound &&
      fresh < FOCUS_SOUND_FRESH_MS &&
      document.visibilityState === "visible"
    )
      playCelebrationSound("cannons", volume);
  }, [finished, sound, volume]);

  // Always mounted, so screen readers hear the text change when it ends.
  const live = (
    <div className="visually-hidden" role="status">
      {finished ? `Focus done: ${finished.title}` : ""}
    </div>
  );
  if (!finished) return live;
  const markDone = async () => {
    if (await act.complete(finished.taskId)) void focus.dismiss();
  };

  return (
    <>
      {live}
      <section className="focus-finish" aria-label="Focus done">
        <Icon name="timer" size={18} className="focus-finish-icon" />
        <div className="focus-finish-text">
          <strong>Focus done</strong>
          <button
            type="button"
            className="link-btn focus-finish-title"
            onClick={() => openTask(finished.taskId)}
          >
            {finished.title}
          </button>
          <span className="muted">
            {focusDurationText(finished.seconds)} focused
          </span>
        </div>
        <div className="focus-finish-actions">
          {finished.taskOpen && (
            <Button small variant="primary" icon="check" onClick={markDone}>
              Mark done
            </Button>
          )}
          {finished.taskOpen && (
            <Button small onClick={() => void focus.extend()}>
              +5 min
            </Button>
          )}
          <Button small variant="ghost" onClick={() => void focus.dismiss()}>
            Dismiss
          </Button>
        </div>
      </section>
    </>
  );
}
