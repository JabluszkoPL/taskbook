import type { InputHTMLAttributes } from "react";

/** A checkbox drawn as a switch (Space toggles it). Label it from outside. */
export function Switch(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">,
) {
  return <input type="checkbox" className="settings-switch" {...props} />;
}
