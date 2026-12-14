import { useState } from "react";
import type { TaskView } from "@taskbook/contracts";
import { api } from "../../lib/api";
import { useTaskActions } from "../../lib/taskActions";
import { DatePickModal } from "./DatePickModal";

/**
 * Triage for "Overdue - status unknown": nothing is assumed done. Each row
 * asks: Confirm done, Reschedule (pick a day) or Close (cancelled).
 */
export function OverdueActions({ task }: { task: TaskView }) {
  const act = useTaskActions();
  const [picking, setPicking] = useState(false);
  return (
    <span className="triage" role="group" aria-label={`Triage "${task.title}"`}>
      <button
        type="button"
        className="btn small triage-done"
        onClick={() =>
          void act.run(api.completeTask(task.id), "Confirmed done")
        }
      >
        Confirm done
      </button>
      <button
        type="button"
        className="btn small"
        onClick={() => setPicking(true)}
      >
        Reschedule
      </button>
      <button
        type="button"
        className="btn small ghost"
        title="Close without doing it (cancelled)"
        onClick={() =>
          void act.run(
            api.updateTask(task.id, { status: "cancelled" }),
            "Closed",
          )
        }
      >
        Close
      </button>
      <DatePickModal
        open={picking}
        title={`Reschedule "${task.title}"`}
        onClose={() => setPicking(false)}
        onPick={(to) =>
          void act.run(api.postpone(task.id, { to }), "Rescheduled")
        }
      />
    </span>
  );
}
