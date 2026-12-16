import { useCallback } from "react";
import { useToast } from "../components/ui/Toast";

/**
 * Copy text to the clipboard and say so in a toast. Resolves true when it
 * was copied.
 */
export function useCopyText(): (
  text: string,
  done?: string,
) => Promise<boolean> {
  const toast = useToast();
  return useCallback(
    async (text: string, done = "Copied") => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        // A browser that refuses the async API (permissions) may still
        // allow the older copy command during the click.
        ok = copyWithCommand(text);
      }
      if (ok) toast(done);
      else toast("Couldn't copy to the clipboard.", { isError: true });
      return ok;
    },
    [toast],
  );
}

function copyWithCommand(text: string): boolean {
  const active = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  active?.focus({ preventScroll: true });
  return ok;
}

/** A draft on one line (whitespace collapsed) for a chip; CSS cuts it short. */
export function draftPreview(draft: string): string {
  return draft.replace(/\s+/g, " ").trim();
}
