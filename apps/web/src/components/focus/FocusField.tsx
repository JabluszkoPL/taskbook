import { useState } from "react";
import {
  clockText,
  FOCUS_LENGTHS,
  FOCUS_MAX_MINUTES,
  FOCUS_MIN_MINUTES,
  focusDurationText,
  isFocusMinutes,
  type ID,
} from "@taskbook/core";
import { useFocus, useFocusSecondsLeft } from "../../lib/focus";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";
import "./focus.css";

/**
 * The task panel's Focus row: start a session (25 / 50 minutes, or a custom
 * length), or, while this task is in focus, the time left with pause,
 * +5 min and stop. Under it the time focused on the task so far.
 */
export function FocusField({
  taskId,
  open,
  focusedSeconds,
  id,
}: {
  taskId: ID;
  /** Open tasks can start one; a closed task only shows its total. */
  open: boolean;
  focusedSeconds: number;
  /** For the custom minutes field (the row's label points at it). */
  id: string;
}) {
  const focus = useFocus();
  const toast = useToast();
  const mine = focus.active?.taskId === taskId ? focus.active : null;
  const left = useFocusSecondsLeft(mine);
  const [custom, setCustom] = useState<string | null>(null);

  const startCustom = async () => {
    const minutes = Number(custom);
    if (!isFocusMinutes(minutes)) {
      toast(
        `Pick ${FOCUS_MIN_MINUTES} to ${FOCUS_MAX_MINUTES} whole minutes.`,
        { isError: true },
      );
      return;
    }
    if (await focus.start(taskId, minutes)) setCustom(null);
  };

  const total = focusedSeconds > 0 && (
    <p className="focus-total">
      Focused {focusDurationText(focusedSeconds)} in all
    </p>
  );

  if (mine)
    return (
      <div className="focus-field">
        <div className="focus-row" role="group" aria-label="Focus session">
          <span
            className={"focus-left" + (mine.running ? "" : " paused")}
            role="timer"
          >
            {clockText(left)} left{mine.running ? "" : " · paused"}
          </span>
          {mine.running ? (
            <Button
              small
              variant="ghost"
              icon="pause"
              onClick={() => void focus.pause()}
            >
              Pause
            </Button>
          ) : (
            <Button
              small
              variant="ghost"
              icon="play"
              onClick={() => void focus.resume()}
            >
              Resume
            </Button>
          )}
          <Button small variant="ghost" onClick={() => void focus.extend()}>
            +5 min
          </Button>
          <Button
            small
            variant="ghost"
            icon="stop"
            onClick={() => void focus.stop()}
          >
            Stop
          </Button>
        </div>
        {total}
      </div>
    );

  if (!open) return total || <span className="muted">No focus time yet</span>;

  return (
    <div className="focus-field">
      <div className="focus-row" role="group" aria-label="Start focus">
        {FOCUS_LENGTHS.map((m) => (
          <Button
            key={m}
            small
            variant="ghost"
            icon={m === FOCUS_LENGTHS[0] ? "timer" : undefined}
            onClick={() => void focus.start(taskId, m)}
          >
            {m} min
          </Button>
        ))}
        {custom === null ? (
          <Button small variant="ghost" onClick={() => setCustom("")}>
            Custom…
          </Button>
        ) : (
          <form
            className="focus-custom"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void startCustom();
            }}
          >
            <input
              id={id}
              type="number"
              inputMode="numeric"
              min={FOCUS_MIN_MINUTES}
              max={FOCUS_MAX_MINUTES}
              step={1}
              aria-label="Focus minutes"
              placeholder="min"
              autoFocus
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setCustom(null);
                }
              }}
            />
            <Button small type="submit" variant="primary">
              Start
            </Button>
          </form>
        )}
      </div>
      {total}
    </div>
  );
}
