import type { KeyboardEvent } from "react";
import { Icon } from "./Icon";

interface StepperProps {
  /** Accessible name of the value, e.g. "Tasks per celebration". */
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** What the value reads as, e.g. "3 tasks"; the number when left out. */
  format?: (value: number) => string;
  disabled?: boolean;
}

/**
 * A whole number with an up and a down arrow beside it. The value is a
 * spinbutton: Up / Down step it by one, Home / End jump to the limits. The
 * arrows stay out of the tab order, so the control is one tab stop.
 */
export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  format = String,
  disabled = false,
}: StepperProps) {
  const set = (n: number) => {
    const next = Math.min(max, Math.max(min, n));
    if (!disabled && next !== value) onChange(next);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const to: Record<string, number> = {
      ArrowUp: value + 1,
      ArrowRight: value + 1,
      ArrowDown: value - 1,
      ArrowLeft: value - 1,
      PageUp: value + 5,
      PageDown: value - 5,
      Home: min,
      End: max,
    };
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    set(next);
  };

  const text = format(value);
  return (
    <div className={"stepper" + (disabled ? " disabled" : "")}>
      <div
        className="stepper-value"
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={text}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
      >
        {text}
      </div>
      <div className="stepper-arrows">
        <button
          type="button"
          className="stepper-arrow"
          tabIndex={-1}
          aria-label={`Increase ${label.toLowerCase()}`}
          title="Increase"
          disabled={disabled || value >= max}
          onClick={() => set(value + 1)}
        >
          <Icon name="chevronUp" size={12} />
        </button>
        <button
          type="button"
          className="stepper-arrow"
          tabIndex={-1}
          aria-label={`Decrease ${label.toLowerCase()}`}
          title="Decrease"
          disabled={disabled || value <= min}
          onClick={() => set(value - 1)}
        >
          <Icon name="chevronDown" size={12} />
        </button>
      </div>
    </div>
  );
}
