import { useId } from "react";
import {
  describeRecurrence,
  MONTH_WEEKS,
  monthWeekName,
  REPEAT_UNITS,
  WEEKDAY_NAMES,
  type MonthWeek,
  type Recurrence,
  type RepeatUnit,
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

/** `rule` with `months` kept only when over 1. */
function everyMonths<T extends Recurrence>(rule: T, months: number): T {
  const { months: _old, ...rest } = rule as T & { months?: number };
  return (months > 1 ? { ...rest, months } : rest) as T;
}

/** The week of the month a day falls in: its 1st to 4th, or the last. */
function weekOfMonth(day: number): MonthWeek {
  return day > 28 ? -1 : (Math.ceil(day / 7) as MonthWeek);
}

const UNIT_WORDS: Record<RepeatUnit, [string, string]> = {
  day: ["day", "days"],
  week: ["week", "weeks"],
  month: ["month", "months"],
};

/**
 * None / every day / weekly on weekdays / monthly on day N, on the Nth (or
 * last) weekday, or on the last day (each every M months, so 3 is
 * quarterly) / every N days / N days, weeks or months after done.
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
    else if (k === "monthly_weekday")
      onChange({
        kind: "monthly_weekday",
        weekday: defaultWeekday,
        nth: weekOfMonth(defaultDay),
      });
    else if (k === "monthly_last_day") onChange({ kind: "monthly_last_day" });
    else if (k === "after_done")
      onChange({ kind: "after_done", n: 1, unit: "week" });
    else onChange({ kind: "every_n_days", n: 2 });
  };

  /** "every [M] month(s)", for the three monthly rules. */
  const monthsInput = (
    rule: Extract<
      Recurrence,
      { kind: "monthly" | "monthly_weekday" | "monthly_last_day" }
    >,
  ) => (
    <>
      <span className="muted recurrence-desc" aria-hidden="true">
        every
      </span>
      <DraftInput
        type="number"
        min={1}
        max={12}
        aria-label="Every how many months"
        className="num-input"
        value={String(rule.months ?? 1)}
        validate={checkWhole(1, 12)}
        onReject={onReject}
        onCommit={(v) => onChange(everyMonths(rule, Number(v)))}
      />
      <span className="muted recurrence-desc" aria-hidden="true">
        {(rule.months ?? 1) > 1 ? "months" : "month"}
      </span>
    </>
  );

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
        <option value="monthly_weekday">Monthly on a weekday…</option>
        <option value="monthly_last_day">Monthly on the last day</option>
        <option value="every_n_days">Every N days</option>
        <option value="after_done">Some time after done…</option>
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
            onCommit={(v) => onChange({ ...value, day: Number(v) })}
          />
          {monthsInput(value)}
        </>
      )}
      {value?.kind === "monthly_weekday" && (
        <>
          <select
            aria-label="Week of the month"
            value={String(value.nth)}
            onChange={(e) =>
              onChange({ ...value, nth: Number(e.target.value) as MonthWeek })
            }
          >
            {MONTH_WEEKS.map((nth) => (
              <option key={nth} value={String(nth)}>
                {monthWeekName(nth)}
              </option>
            ))}
          </select>
          <select
            aria-label="Weekday"
            value={String(value.weekday)}
            onChange={(e) =>
              onChange({ ...value, weekday: Number(e.target.value) })
            }
          >
            {WEEKDAY_NAMES.map((name, i) => (
              <option key={name} value={String(i + 1)}>
                {name}
              </option>
            ))}
          </select>
          {monthsInput(value)}
        </>
      )}
      {value?.kind === "monthly_last_day" && monthsInput(value)}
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
      {value?.kind === "after_done" && (
        <>
          <DraftInput
            type="number"
            min={1}
            max={REPEAT_UNITS[value.unit]}
            aria-label="How many after done"
            className="num-input"
            value={String(value.n)}
            validate={checkWhole(1, REPEAT_UNITS[value.unit])}
            onReject={onReject}
            onCommit={(v) => onChange({ ...value, n: Number(v) })}
          />
          <select
            aria-label="Unit"
            value={value.unit}
            onChange={(e) => {
              const unit = e.target.value as RepeatUnit;
              onChange({
                kind: "after_done",
                unit,
                n: Math.min(value.n, REPEAT_UNITS[unit]),
              });
            }}
          >
            {(Object.keys(REPEAT_UNITS) as RepeatUnit[]).map((unit) => (
              <option key={unit} value={unit}>
                {UNIT_WORDS[unit][value.n === 1 ? 0 : 1]}
              </option>
            ))}
          </select>
          <span className="muted recurrence-desc" aria-hidden="true">
            after done
          </span>
        </>
      )}
      {value && (
        <span className="muted recurrence-desc">
          {describeRecurrence(value)}
        </span>
      )}
    </div>
  );
}
