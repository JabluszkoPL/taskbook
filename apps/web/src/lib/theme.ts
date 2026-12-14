/**
 * Light, dark, or whatever the device is set to.
 *
 * The choice is a Taskbook setting (`settings.appearance`, stored by the
 * host), so the Mac app and a browser tab agree. A copy is cached in
 * localStorage only so the next load paints in the right theme before the
 * settings arrive. "system" sets nothing on <html> and lets
 * `prefers-color-scheme` in tokens.css decide.
 */
import type { Appearance } from "@taskbook/core";

export const THEME_KEY = "taskbook_theme_v1";

export function readCachedTheme(): Appearance {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/** Put the choice on <html> and remember it for the next first paint. */
export function applyTheme(choice: Appearance = readCachedTheme()): void {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage blocked: the theme still applies to this page.
  }
}
