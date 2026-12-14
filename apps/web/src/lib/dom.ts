/** True when keystrokes in `el` are typing, not shortcuts. */
export function isEditable(el: EventTarget | Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit", "range"].includes(type);
  }
  return false;
}

/** A dialog (modal, palette) is open: global shortcuts stand aside. */
export function dialogOpen(): boolean {
  return !!document.querySelector(".modal-backdrop, [role='menu']");
}

/** Move focus to the previous/next task row on the page. */
export function focusSiblingRow(from: HTMLElement, step: 1 | -1): void {
  const rows = [...document.querySelectorAll<HTMLElement>("[data-task-row]")];
  const at = rows.indexOf(from);
  rows[at + step]?.focus();
}
