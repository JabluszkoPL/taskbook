/**
 * Task actions shared by rows, cards, the panel, the bulk bar and keyboard
 * shortcuts: each calls the API and reports failure in a toast, so callers
 * stay one line.
 */
import { useMemo } from "react";
import type { TaskView } from "@taskbook/contracts";
import {
  dueAfterCompletion,
  isClosed,
  type ID,
  type IsoDate,
  type PostponeBy,
  type TaskStatus,
} from "@taskbook/core";
import { useConfirm } from "../components/ui/ConfirmDialog";
import { useCopyText } from "./clipboard";
import { useToast } from "../components/ui/Toast";
import { api, errorMessage } from "./api";
import { celebrate } from "./celebrate";
import { useAppData } from "./appData";
import { shortDate } from "./format";
import { lingering } from "./lingering";

export function postponeLabel(by: PostponeBy, today?: IsoDate): string {
  if ("days" in by) return by.days === 1 ? "+1 day" : `+${by.days} days`;
  if ("weeks" in by) return by.weeks === 1 ? "+1 week" : `+${by.weeks} weeks`;
  if ("nextMonday" in by) return "Next Monday";
  if (by.to === today) return "Today";
  return shortDate(by.to, today);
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

/**
 * What completing says: for a repeating task, that this occurrence is done
 * and when the next one is due (the date the host gives it, from core).
 */
export function doneMessage(
  task: TaskView,
  today: IsoDate,
): string | undefined {
  if (!task.recurrence || task.status !== "done") return undefined;
  const next = dueAfterCompletion(task.recurrence, task.dueDate, today);
  return `Done. Next one ${shortDate(next, today)}`;
}

/** What scheduling a task from Someday says. */
export function scheduledMessage(dueDate: IsoDate, today: IsoDate): string {
  return dueDate === today
    ? "Scheduled for today"
    : `Scheduled: ${shortDate(dueDate, today)}`;
}

/** What the page says when an AI assistant (over MCP) finished tasks. */
export function assistantDoneMessage(
  tasks: readonly TaskView[],
  today: IsoDate,
): string {
  if (tasks.length !== 1)
    return `${tasks.length} tasks done by your AI assistant`;
  const task = tasks[0]!;
  const next = doneMessage(task, today);
  return `Done by your AI assistant: "${task.title}"${
    next ? `. ${next.replace(/^Done\. /, "")}` : ""
  }`;
}

export function useTaskActions() {
  const toast = useToast();
  const confirm = useConfirm();
  const copyText = useCopyText();
  const { today, settings } = useAppData();
  const { mode, seconds, hideSeconds } = settings.doneTasks;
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
    /** A task just marked done here stays in its lists for a while. */
    const linger = (task: TaskView | null) => {
      if (task?.status === "done")
        lingering.add(task, { mode, seconds, hideSeconds }, today);
      return task;
    };
    /** Reopened here: a lingering row stays put, now as an open task. */
    const reopen = async (id: ID, p: Promise<TaskView>) => {
      lingering.reopen(id);
      const task = await run(p);
      if (task) lingering.reopen(id, task);
      else lingering.forget(id);
      return task;
    };
    return {
      run,
      toggleDone: async (task: Pick<TaskView, "id" | "status">) => {
        if (isClosed(task.status))
          return reopen(task.id, api.reopenTask(task.id));
        const done = linger(await run(api.completeTask(task.id)));
        const message = done && doneMessage(done, today);
        if (message) toast(message);
        return done;
      },
      complete: async (id: ID) => {
        const done = linger(await run(api.completeTask(id)));
        if (done) toast(doneMessage(done, today) ?? "Marked done");
        return done;
      },
      setStatus: async (id: ID, status: TaskStatus) => {
        if (status === "done")
          return linger(await run(api.updateTask(id, { status })));
        if (!isClosed(status))
          return reopen(id, api.updateTask(id, { status }));
        lingering.forget(id);
        return run(api.updateTask(id, { status }));
      },
      postpone: (id: ID, by: PostponeBy) =>
        run(api.postpone(id, by), `Postponed: ${postponeLabel(by, today)}`),
      /**
       * Nudge a waiting task: copy its draft (if it has one) to send, then
       * the host comments "Nudged" and moves the follow-up on two working
       * days. The copy goes first, while the click still counts as one.
       */
      nudge: async (task: Pick<TaskView, "id" | "draft">) => {
        if (task.draft.trim())
          await copyText(task.draft, "Draft copied: send it");
        const done = await run(api.nudge(task.id));
        if (done) toast(`Nudged. Follow up ${shortDate(done.dueDate, today)}`);
        return done;
      },
      setDue: (id: ID, dueDate: IsoDate) =>
        run(api.updateTask(id, { dueDate })),
      /**
       * Park a task in Someday: it keeps its date but leaves Today,
       * Upcoming, the calendars and notifications (its open subtasks too).
       */
      moveToSomeday: (id: ID) =>
        run(api.updateTask(id, { someday: true }), "Moved to Someday"),
      /** Bring a parked task back, due `dueDate` (today by default). */
      schedule: (id: ID, dueDate: IsoDate = today) =>
        run(
          api.updateTask(id, { dueDate, someday: false }),
          scheduledMessage(dueDate, today),
        ),
      /** Park several tasks in Someday in one change (the bulk bar). */
      moveManyToSomeday: (ids: ID[]) =>
        run(
          api.bulk({ ids, action: "someday" }),
          `Moved ${ids.length} to Someday`,
        ),
      /** Schedule several tasks for `dueDate`, out of Someday (the bulk bar). */
      scheduleMany: (ids: ID[], dueDate: IsoDate = today) =>
        run(
          api.bulk({ ids, action: "schedule", dueDate }),
          `${ids.length} ${scheduledMessage(dueDate, today).toLowerCase()}`,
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
        lingering.forget(task.id);
        return (await run(api.deleteTask(task.id), "Task deleted")) !== null;
      },
      /**
       * An AI assistant marked these done over MCP (the host's `change`
       * event names them): show it as if they were ticked here. The rows
       * stay with their countdown and their checks sparkle, a toast says
       * so, and they count toward the next celebration. Called before the
       * event's refetch lands, so the rows never drop out first.
       */
      doneByAssistant: (tasks: readonly TaskView[]) => {
        const done = tasks.filter((t) => t.status === "done");
        if (!done.length) return;
        for (const t of done) linger(t);
        celebrate.markLocalCompletion();
        toast(assistantDoneMessage(done, today));
      },
    };
  }, [toast, confirm, copyText, today, mode, seconds, hideSeconds]);
}
