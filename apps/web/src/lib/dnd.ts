/**
 * Native HTML5 drag and drop for tasks. The dragged id rides in the
 * DataTransfer (so drops from another list work) and in a module variable,
 * because `dragover` handlers cannot read DataTransfer data.
 *
 * Every drag has a keyboard alternative (Move up / down / to stage menus,
 * the date fields), so nothing depends on a pointer.
 */
import type { DragEvent } from "react";
import type { ID } from "@taskbook/core";

export const TASK_MIME = "application/x-taskbook-task";

let dragging: ID | null = null;

export function draggedTask(): ID | null {
  return dragging;
}

export function startTaskDrag(e: DragEvent, id: ID): void {
  dragging = id;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData(TASK_MIME, id);
  e.dataTransfer.setData("text/plain", id);
}

export function endTaskDrag(): void {
  dragging = null;
}

/** Accept a task drop here (call from onDragOver). */
export function acceptTaskDrop(e: DragEvent): boolean {
  if (!dragging && !e.dataTransfer.types.includes(TASK_MIME)) return false;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  return true;
}

export function droppedTask(e: DragEvent): ID | null {
  const id = e.dataTransfer.getData(TASK_MIME) || dragging;
  dragging = null;
  return id || null;
}

/** Is the pointer in the upper half of the element? */
export function upperHalf(e: DragEvent): boolean {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return e.clientY < r.top + r.height / 2;
}

/**
 * Where to insert a task among its new siblings (the server's `index`,
 * counted without the task itself) so it lands before `beforeId`, or at the
 * end when that is null.
 */
export function insertIndex(
  siblingsInOrder: readonly ID[],
  moving: ID,
  beforeId: ID | null,
): number {
  const rest = siblingsInOrder.filter((id) => id !== moving);
  if (beforeId === null) return rest.length;
  const at = rest.indexOf(beforeId);
  return at < 0 ? rest.length : at;
}

/**
 * A list's ids after moving `moving` before or after `target` (or to the
 * end when `target` is null). Unchanged when dropped onto itself.
 */
export function reorderIds(
  ids: readonly string[],
  moving: string,
  target: string | null,
  after: boolean,
): string[] {
  if (target === moving) return [...ids];
  const rest = ids.filter((id) => id !== moving);
  if (target === null) return [...rest, moving];
  const at = rest.indexOf(target);
  if (at < 0) return [...rest, moving];
  rest.splice(after ? at + 1 : at, 0, moving);
  return rest;
}
