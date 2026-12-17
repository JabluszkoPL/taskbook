/**
 * Undo for this window (SPEC "Undo"). A change made here that the host can
 * take back (it answers with undo tokens, see `withUndo` in api.ts) goes on
 * a stack of the last {@link UNDO_LIMIT} and shows a toast with Undo for
 * {@link UNDO_TOAST_MS}. Undo in the toast takes back that change; Cmd+Z
 * (Ctrl+Z off a Mac) takes back the newest one still on the stack, toast or not.
 * Undoing asks the host (`POST /api/undo`), which refuses when the task has
 * changed since; undos run one at a time, in the order asked.
 *
 * Making a new action undoable: send it through `act.undoable(send, say)`
 * (lib/taskActions.ts) instead of `act.run`. On the host, wrap its route in
 * `undoable(...)` (packages/host/src/api.ts; `PATCH /api/tasks/:id` already
 * is), and make sure its history event can be undone (core `undoPlan`: a
 * task field in `TASK_FIELD`).
 */
import { useMemo } from "react";
import { useToast } from "../components/ui/Toast";
import { api, errorMessage } from "./api";
import { undoKeyLabel } from "./dom";

/** How long a toast offering Undo stays up. */
export const UNDO_TOAST_MS = 6_000;
/** How many changes Cmd+Z can take back. */
export const UNDO_LIMIT = 20;
/** The toast group: a newer undo toast takes the older one's place. */
const UNDO_GROUP = "undo";

export interface UndoEntry {
  id: number;
  /** What the toast said, e.g. "Done: Write the brief". */
  label: string;
  /** The host's undo tokens for the change. */
  tokens: string[];
  /** Said once undone; default "Undone: <label>". */
  undone?: string;
  /** Run after the host took the change back (rows, lingering). */
  after?: () => void;
}

export type UndoOptions = Pick<UndoEntry, "undone" | "after"> & {
  /** Say nothing when there is nothing to undo (a reorder, a no-op). */
  quiet?: boolean;
};

let entries: readonly UndoEntry[] = [];
let nextId = 1;
let queue: Promise<unknown> = Promise.resolve();

/** The stack itself: module state, one per window. */
export const undoStack = {
  push(entry: Omit<UndoEntry, "id">): UndoEntry {
    const e = { ...entry, id: nextId++ };
    entries = [...entries, e].slice(-UNDO_LIMIT);
    return e;
  },
  /** Take an entry off: the one with `id`, or the newest. */
  take(id?: number): UndoEntry | undefined {
    const e =
      id === undefined ? entries.at(-1) : entries.find((x) => x.id === id);
    if (e) entries = entries.filter((x) => x !== e);
    return e;
  },
  /** Oldest first. */
  list(): readonly UndoEntry[] {
    return entries;
  },
  reset(): void {
    entries = [];
    queue = Promise.resolve();
  },
};

export function useUndo() {
  const toast = useToast();
  return useMemo(() => {
    /** Take back one change; resolves to whether it worked. */
    const undo = (entry: UndoEntry): Promise<boolean> => {
      const run = async () => {
        try {
          await api.undo(entry.tokens);
        } catch (err) {
          toast(errorMessage(err), { isError: true, group: UNDO_GROUP });
          return false;
        }
        entry.after?.();
        toast(entry.undone ?? `Undone: ${entry.label}`, { group: UNDO_GROUP });
        return true;
      };
      const next = queue.then(run);
      queue = next;
      return next;
    };

    return {
      undo,
      /** Cmd+Z: take back the newest change still on the stack. */
      undoLast: (): Promise<boolean> => {
        const entry = undoStack.take();
        if (entry) return undo(entry);
        toast("Nothing to undo", { group: UNDO_GROUP });
        return Promise.resolve(false);
      },
      /**
       * Say what just changed. With undo tokens the change goes on the
       * stack and the toast offers Undo; without, it is just said (unless
       * `quiet`).
       */
      offer: (label: string, tokens: string[], opts: UndoOptions = {}) => {
        const { quiet, ...rest } = opts;
        if (!tokens.length) {
          if (!quiet) toast(label);
          return;
        }
        const entry = undoStack.push({ label, tokens, ...rest });
        toast(label, {
          group: UNDO_GROUP,
          durationMs: UNDO_TOAST_MS,
          action: {
            label: "Undo",
            title: `Undo (${undoKeyLabel()})`,
            onClick: () => {
              const e = undoStack.take(entry.id);
              if (e) void undo(e);
            },
          },
        });
      },
    };
  }, [toast]);
}
