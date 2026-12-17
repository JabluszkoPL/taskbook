/**
 * Task actions shared by rows, cards, the panel, the bulk bar and keyboard
 * shortcuts: each calls the API and reports failure in a toast, so callers
 * stay one line. Changes the user may regret (complete, reopen, status,
 * delete, move, due date, postpone, star, Someday, bulk) go through `undoable`: a toast
 * with Undo, and Cmd+Z (lib/undo.ts).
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
import { useCopyText } from "./clipboard";
import { useToast } from "../components/ui/Toast";
import { api, errorMessage, withUndo } from "./api";
import { celebrate } from "./celebrate";
import { useAppData } from "./appData";
import { STATUS_LABEL, shortDate } from "./format";
import { lingering } from "./lingering";
import { useUndo, type UndoOptions } from "./undo";

/**
 * Tasks this page deleted in the last few seconds, so the open panel can
 * close quietly instead of announcing "Task was moved to the trash" again.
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

/** "Done: <title>", and for a repeating task when the next one is due. */
export function completedMessage(task: TaskView, today: IsoDate): string {
  const next = doneMessage(task, today);
  return `Done: ${task.title}${next ? `. ${next.replace(/^Done\. /, "")}` : ""}`;
}

/**
 * Star or unstar one task. Kept as one small function so the toggle can be
 * registered as an undoable action in one place.
 */
export function toggleStar(
  task: Pick<TaskView, "id" | "starred">,
): Promise<TaskView> {
  return api.updateTask(task.id, { starred: !task.starred });
}

/**
 * What `*` or the bulk bar does to several tasks: star them all, unless
 * every one already has a star, then unstar them all.
 */
export function starAllNext(starred: readonly boolean[]): boolean {
  return !starred.every(Boolean);
}

export function useTaskActions() {
  const toast = useToast();
  const copyText = useCopyText();
  const undo = useUndo();
  const { today, settings, projects } = useAppData();
  const { mode, seconds, hideSeconds } = settings.doneTasks;
  return useMemo(() => {
    const fail = (err: unknown) => {
      toast(errorMessage(err), { isError: true });
      return null;
    };
    const run = async <T>(p: Promise<T>, ok?: string): Promise<T | null> => {
      try {
        const out = await p;
        if (ok) toast(ok);
        return out;
      } catch (err) {
        return fail(err);
      }
    };
    /**
     * Run a change that can be undone (lib/undo.ts): the toast says
     * `say(result)` and offers Undo, and Cmd+Z takes it back. `send` must
     * start its requests at once (any `api` call does).
     */
    const undoable = async <T>(
      send: () => Promise<T>,
      say: (value: T) => string,
      opts?: (value: T) => UndoOptions,
    ): Promise<T | null> => {
      try {
        const { value, tokens } = await withUndo(send);
        undo.offer(say(value), tokens, opts?.(value));
        return value;
      } catch (err) {
        return fail(err);
      }
    };
    /** A task just marked done here stays in its lists for a while. */
    const linger = (task: TaskView | null) => {
      if (task?.status === "done")
        lingering.add(task, { mode, seconds, hideSeconds }, today);
      return task;
    };
    /**
     * A completion undone: its lingering row stays put, open again (as
     * `status`, when known) until the list's data has it back.
     */
    const reopenRow = (id: ID, status: TaskStatus) => () => {
      const e = lingering.get(id);
      lingering.reopen(id, e && { ...e.task, status, completedAt: null });
    };
    const complete = async (
      send: () => Promise<TaskView>,
      before: TaskStatus = "todo",
    ) =>
      linger(
        await undoable(
          send,
          (t) => completedMessage(t, today),
          (t) => ({ after: reopenRow(t.id, before) }),
        ),
      );
    /** Reopened here: a lingering row stays put, now as an open task. */
    const reopen = async (
      id: ID,
      send: () => Promise<TaskView>,
      say: (t: TaskView) => string,
    ) => {
      lingering.reopen(id);
      const task = await undoable(send, say, () => ({
        after: () => lingering.forget(id),
      }));
      if (task) lingering.reopen(id, task);
      else lingering.forget(id);
      return task;
    };
    /** Where a task now is, for "Moved to ...". */
    const placeOf = (t: TaskView) => {
      const project = projects.find((p) => p.id === t.projectId);
      const stage = project?.stages.find((s) => s.id === t.stageId);
      if (!project) return "another project";
      return stage ? `${project.name} / ${stage.name}` : project.name;
    };
    return {
      run,
      undoable,
      toggleDone: async (task: Pick<TaskView, "id" | "status">) => {
        if (isClosed(task.status))
          return reopen(
            task.id,
            () => api.reopenTask(task.id),
            (t) => `Reopened: ${t.title}`,
          );
        return complete(() => api.completeTask(task.id), task.status);
      },
      complete: (id: ID) => complete(() => api.completeTask(id)),
      setStatus: async (id: ID, status: TaskStatus) => {
        if (status === "done")
          return complete(() => api.updateTask(id, { status }));
        const say = (t: TaskView) => `${STATUS_LABEL[status]}: ${t.title}`;
        if (!isClosed(status))
          return reopen(id, () => api.updateTask(id, { status }), say);
        lingering.forget(id);
        return undoable(() => api.updateTask(id, { status }), say);
      },
      postpone: (id: ID, by: PostponeBy) =>
        undoable(
          () => api.postpone(id, by),
          (t) => `Postponed to ${shortDate(t.dueDate, today)}: ${t.title}`,
        ),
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
      /** Star or unstar one task; Undo (or Cmd+Z) puts it back. */
      toggleStar: (task: Pick<TaskView, "id" | "starred">) =>
        undoable(
          () => toggleStar(task),
          (t) => `${t.starred ? "Starred" : "Unstarred"}: ${t.title}`,
        ),
      /**
       * Star (or unstar) several tasks in one transaction; Undo (or Cmd+Z)
       * takes the lot back.
       */
      setStars: (ids: readonly ID[], starred: boolean) =>
        undoable(
          () => api.bulk({ ids: [...ids], action: "star", starred }),
          (res) => {
            const n = res.ids.length;
            if (n === 0)
              return starred ? "Already starred" : "None were starred";
            return `${starred ? "Starred" : "Unstarred"} ${n} task${n === 1 ? "" : "s"}`;
          },
        ),
      setDue: (id: ID, dueDate: IsoDate) =>
        undoable(
          () => api.updateTask(id, { dueDate }),
          (t) => `Due ${shortDate(t.dueDate, today)}: ${t.title}`,
          () => ({ quiet: true }),
        ),
      /**
       * Park a task in Someday: it keeps its date but leaves Today,
       * Upcoming, the calendars and notifications (its open subtasks too).
       * Undo (or Cmd+Z) brings it back.
       */
      moveToSomeday: (id: ID) =>
        undoable(
          () => api.updateTask(id, { someday: true }),
          () => "Moved to Someday",
        ),
      /** Bring a parked task back, due `dueDate` (today by default). */
      schedule: (id: ID, dueDate: IsoDate = today) =>
        undoable(
          () => api.updateTask(id, { dueDate, someday: false }),
          () => scheduledMessage(dueDate, today),
        ),
      /** Park several tasks in Someday in one change (the bulk bar). */
      moveManyToSomeday: (ids: ID[]) =>
        undoable(
          () => api.bulk({ ids, action: "someday" }),
          () => `Moved ${ids.length} to Someday`,
        ),
      /** Schedule several tasks for `dueDate`, out of Someday (the bulk bar). */
      scheduleMany: (ids: ID[], dueDate: IsoDate = today) =>
        undoable(
          () => api.bulk({ ids, action: "schedule", dueDate }),
          () =>
            `${ids.length} ${scheduledMessage(dueDate, today).toLowerCase()}`,
        ),
      /**
       * Move to another project or stage (undoable), or to `index` among
       * its siblings (a reorder: nothing said, not undone).
       */
      move: (
        id: ID,
        to: { projectId?: ID; stageId?: ID | null; index?: number },
      ) =>
        undoable(
          () => api.moveTask(id, to),
          (t) => `Moved to ${placeOf(t)}: ${t.title}`,
          () => ({ quiet: true }),
        ),
      /**
       * Delete: move the task (and its subtasks) to the trash. No question
       * asked, since it can come back: Undo (or Cmd+Z) restores it, and so
       * does the Trash view for 30 days.
       */
      remove: async (task: Pick<TaskView, "id" | "title">) => {
        markDeletedHere([task.id]);
        lingering.forget(task.id);
        const done = await undoable(
          async () => {
            await api.deleteTask(task.id);
            return true;
          },
          () => `Moved to trash: ${task.title}`,
          () => ({ undone: `Restored: ${task.title}` }),
        );
        return done === true;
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
  }, [toast, copyText, undo, today, projects, mode, seconds, hideSeconds]);
}
