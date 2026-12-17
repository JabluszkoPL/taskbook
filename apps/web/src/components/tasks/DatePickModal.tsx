import { useEffect, useId, useState } from "react";
import {
  addDays,
  isIsoDate,
  nextMonday,
  skipWeekendForward,
  type IsoDate,
} from "@taskbook/core";
import { useAppData } from "../../lib/appData";
import { longDate } from "../../lib/format";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";

interface DatePickModalProps {
  open: boolean;
  title: string;
  /** Prefilled date. */
  initial?: IsoDate | null;
  /** The submit button. Default "Set date". */
  confirmLabel?: string;
  onPick: (date: IsoDate) => void;
  onClose: () => void;
}

/**
 * Pick a day: quick choices (weekend-aware) or any date. Used by "Pick
 * date" in the postpone menu and by "Schedule" for a task in Someday.
 */
export function DatePickModal({
  open,
  title,
  initial,
  confirmLabel = "Set date",
  onPick,
  onClose,
}: DatePickModalProps) {
  const { today } = useAppData();
  const id = useId();
  const [value, setValue] = useState<string>(initial ?? "");
  useEffect(() => {
    if (open) setValue(initial ?? addDays(today, 1));
  }, [open, initial, today]);

  const quick: { label: string; date: IsoDate }[] = [
    { label: "Today", date: today },
    { label: "Tomorrow", date: skipWeekendForward(addDays(today, 1)) },
    { label: "Next Monday", date: nextMonday(today) },
    { label: "In a week", date: skipWeekendForward(addDays(today, 7)) },
  ];
  const pick = (date: IsoDate) => {
    onPick(date);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={title} className="modal-narrow">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (isIsoDate(value)) pick(value);
        }}
      >
        <div className="quick-dates" role="group" aria-label="Quick dates">
          {quick.map((q) => (
            <Button key={q.label} small onClick={() => pick(q.date)}>
              {q.label}
            </Button>
          ))}
        </div>
        <label className="modal-field-label" htmlFor={id}>
          Date
        </label>
        <input
          id={id}
          type="date"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {isIsoDate(value) && (
          <p className="muted date-preview">{longDate(value)}</p>
        )}
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!isIsoDate(value)}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
