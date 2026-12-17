/**
 * "Apply checklist to task" from the command palette: the palette asks, the
 * open task panel listens and shows its checklist picker.
 */
const EVENT = "taskbook:apply-checklist";

export function requestApplyChecklist(): void {
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function onApplyChecklistRequest(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
