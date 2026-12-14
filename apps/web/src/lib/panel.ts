/**
 * The task detail panel (a Notion-style peek) is part of the URL:
 * `?task=<id>` on whatever page is showing, so it survives a reload, works
 * with Back, and the host's `open_task` event can open it from anywhere.
 */
import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import type { ID } from "@taskbook/core";

export function useTaskPanel(): {
  taskId: ID | null;
  openTask: (id: ID) => void;
  closeTask: () => void;
} {
  const [params, setParams] = useSearchParams();
  const taskId = params.get("task");
  const openTask = useCallback(
    (id: ID) =>
      setParams((p) => {
        const next = new URLSearchParams(p);
        next.set("task", id);
        return next;
      }),
    [setParams],
  );
  const closeTask = useCallback(
    () =>
      setParams((p) => {
        const next = new URLSearchParams(p);
        next.delete("task");
        return next;
      }),
    [setParams],
  );
  return { taskId, openTask, closeTask };
}
