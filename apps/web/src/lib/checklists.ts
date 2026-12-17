/**
 * "Apply checklist to task" from the command palette: the palette asks for
 * a task, the task panel showing it opens its checklist picker. The request
 * waits until that panel has loaded the task, so asking while it is still
 * loading is not lost.
 */
const EVENT = "taskbook:apply-checklist";

let pending: string | null = null;

export function requestApplyChecklist(taskId: string): void {
  pending = taskId;
  window.dispatchEvent(new CustomEvent(EVENT));
}

/** True (once) when a request for this task is waiting. */
export function takeApplyChecklistRequest(taskId: string): boolean {
  if (pending !== taskId) return false;
  pending = null;
  return true;
}

export function onApplyChecklistRequest(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
