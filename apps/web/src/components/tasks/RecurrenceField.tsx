import { useId } from "react";
import {
  describeRecurrence,
  WEEKDAY_NAMES,
  type Recurrence,
} from "@taskbook/core";
import { checkWhole, DraftInput } from "../ui/DraftField";

type Kind = "none" | Recurrence["kind"];

interface RecurrenceFieldProps {
  value: Recurrence | null;
  onChange: (value: Recurrence | null) => void;
  /** Weekday of the due date (1-7), the default for "weekly". */
  defaultWeekday?: number;
  /** Day of month of the due date, the default for "monthly". */
  defaultDay?: number;
  /** A number typed out of range (the field then reverts). */
  onReject?: (message: string) => void;
}

/** A monthly rule; `months` is kept only when over 1. */
function monthly(day: number, months: number | undefined): Recurrence {
  return months && months > 1
    ? { kind: "monthly", day, months }
    : { kind: "monthly", day };
}

/**
 * None / every day / weekly on weekdays / monthly on day N (every M months,
 * so 3 is quarterly) / every N days.
 */
export function RecurrenceField({
  value,
  onChange,
  defaultWeekday = 1,
  defaultDay = 1,
  onReject,
}: RecurrenceFieldProps) {
  const id = useId();
  const kind: Kind = value?.kind ?? "none";
  const setKind = (k: Kind) => {
    if (k === "none") onChange(null);
    else if (k === "daily") onChange({ kind: "daily" });
    else if (k === "weekly")
      onChange({ kind: "weekly", weekdays: [defaultWeekday] });
    else if (k === "monthly") onChange({ kind: "monthly", day: defaultDay });
    else onChange({ kind: "every_n_days", n: 2 });
  };

  return (
    <div className="recurrence-field">
      <select
        id={id}
        aria-label="Repeat"
        value={kind}
        onChange={(e) => setKind(e.target.value as Kind)}
      >
        <option value="none">Does not repeat</option>
        <option value="daily">Every day</option>
        <option value="weekly">Weekly on…</option>
        <option value="monthly">Monthly on day…</option>
        <option value="every_n_days">Every N days</option>
      </select>
      {value?.kind === "weekly" && (
        <div className="weekday-toggles" role="group" aria-label="Weekdays">
          {WEEKDAY_NAMES.map((name, i) => {
            const day = i + 1;
            const on = value.weekdays.includes(day);
            return (
              <button
                key={name}
                type="button"
                aria-pressed={on}
                className={"weekday-toggle" + (on ? " on" : "")}
                onClick={() => {
                  const next = on
                    ? value.weekdays.filter((d) => d !== day)
                    : [...value.weekdays, day].sort((a, b) => a - b);
                  if (next.length) onChange({ kind: "weekly", weekdays: next });
                }}
              >
                {name}
              </button>
            );
          })}
        </div>
      )}
      {value?.kind === "monthly" && (
        <>
          <DraftInput
            type="number"
            min={1}
            max={31}
            aria-label="Day of month"
            className="num-input"
            value={String(value.day)}
            validate={checkWhole(1, 31)}
            onReject={onReject}
            onCommit={(v) => onChange(monthly(Number(v), value.months))}
          />
          <span className="muted recurrence-desc" aria-hidden="true">
            every
          </span>
          <DraftInput
            type="number"
            min={1}
            max={12}
            aria-label="Every how many months"
            className="num-input"
            value={String(value.months ?? 1)}
            validate={checkWhole(1, 12)}
            onReject={onReject}
            onCommit={(v) => onChange(monthly(value.day, Number(v)))}
          />
          <span className="muted recurrence-desc" aria-hidden="true">
            {(value.months ?? 1) > 1 ? "months" : "month"}
          </span>
        </>
      )}
      {value?.kind === "every_n_days" && (
        <DraftInput
          type="number"
          min={1}
          max={365}
          aria-label="Number of days"
          className="num-input"
          value={String(value.n)}
          validate={checkWhole(1, 365)}
          onReject={onReject}
          onCommit={(v) => onChange({ kind: "every_n_days", n: Number(v) })}
        />
      )}
      {value && (
        <span className="muted recurrence-desc">
          {describeRecurrence(value)}
        </span>
      )}
    </div>
  );
}
