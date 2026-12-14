/**
 * Task actions shared by rows, cards, the panel, the bulk bar and keyboard
 * shortcuts: each calls the API and reports failure in a toast, so callers
 * stay one line.
 */
import { useMemo } from "react";
import type { TaskView } from "@taskbook/contracts";
import {
  isClosed,
  type ID,
  type IsoDate,
  type PostponeBy,
  type TaskStatus,
} from "@taskbook/core";
import { useConfirm } from "../components/ui/ConfirmDialog";
import { useToast } from "../components/ui/Toast";
import { api, errorMessage } from "./api";
import { shortDate } from "./format";

export function postponeLabel(by: PostponeBy): string {
  if ("days" in by) return by.days === 1 ? "+1 day" : `+${by.days} days`;
  if ("weeks" in by) return by.weeks === 1 ? "+1 week" : `+${by.weeks} weeks`;
  if ("nextMonday" in by) return "Next Monday";
  return shortDate(by.to);
}

/**
 * Tasks this page deleted in the last few seconds, so the open panel can
 * close quietly instead of announcing "Task was deleted" a second time.
 */
const deletedHere = new Map<ID, number>();

export function markDeletedHere(ids: readonly ID[]): void {
  const now = Date.now();
  for (const id of ids) deletedHere.set(id, now);
}

export function wasDeletedHere(id: ID): boolean {
  const at = deletedHere.get(id);
  return at !== undefined && Date.now() - at < 10_000;
}

export function useTaskActions() {
  const toast = useToast();
  const confirm = useConfirm();
  return useMemo(() => {
    const run = async <T>(p: Promise<T>, ok?: string): Promise<T | null> => {
      try {
        const out = await p;
        if (ok) toast(ok);
        return out;
      } catch (err) {
        toast(errorMessage(err), { isError: true });
        return null;
      }
    };
    return {
      run,
      toggleDone: (task: Pick<TaskView, "id" | "status">) =>
        run(
          isClosed(task.status)
            ? api.reopenTask(task.id)
            : api.completeTask(task.id),
        ),
      complete: (id: ID) => run(api.completeTask(id), "Marked done"),
      setStatus: (id: ID, status: TaskStatus) =>
        run(api.updateTask(id, { status })),
      postpone: (id: ID, by: PostponeBy) =>
        run(api.postpone(id, by), `Postponed: ${postponeLabel(by)}`),
      setDue: (id: ID, dueDate: IsoDate | null) =>
        run(
          api.updateTask(
            id,
            dueDate ? { dueDate } : { dueDate: null, dueTime: null },
          ),
        ),
      move: (
        id: ID,
        to: { projectId?: ID; stageId?: ID | null; index?: number },
      ) => run(api.moveTask(id, to)),
      remove: async (task: Pick<TaskView, "id" | "title" | "subtaskCount">) => {
        const ok = await confirm({
          title: "Delete task?",
          message:
            `"${task.title}" will be deleted` +
            (task.subtaskCount
              ? `, with its ${task.subtaskCount} subtask${task.subtaskCount === 1 ? "" : "s"}`
              : "") +
            ". Its history stays.",
          confirmLabel: "Delete",
          danger: true,
        });
        if (!ok) return false;
        markDeletedHere([task.id]);
        return (await run(api.deleteTask(task.id), "Task deleted")) !== null;
      },
    };
  }, [toast, confirm]);
}
