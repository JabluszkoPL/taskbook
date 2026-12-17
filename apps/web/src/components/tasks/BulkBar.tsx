import { useState } from "react";
import type { PostponeBy, TaskStatus } from "@taskbook/core";
import { api } from "../../lib/api";
import { projectLabel, useAppData } from "../../lib/appData";
import { STATUS_LABEL } from "../../lib/format";
import { useSelection } from "../../lib/selection";
import { markDeletedHere, useTaskActions } from "../../lib/taskActions";
import { Button } from "../ui/Button";
import { useConfirm } from "../ui/ConfirmDialog";
import { Menu, type MenuItem } from "../ui/Menu";
import { DatePickModal } from "./DatePickModal";
import {
  postponeChoices,
  scheduleChoices,
  scheduleLabel,
} from "./PostponeMenu";

/**
 * Shown while rows are selected (Cmd/Shift-click): postpone, move, set
 * status, park in Someday or schedule, or delete them all in one
 * transaction (`POST /api/tasks/bulk`).
 */
export function BulkBar() {
  const selection = useSelection();
  const app = useAppData();
  const act = useTaskActions();
  const confirm = useConfirm();
  const [picking, setPicking] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const ids = selection.ids;
  if (!ids.length) return null;

  const done = () => selection.clear();
  const postpone = async (by: PostponeBy) => {
    if (
      await act.run(
        api.bulk({ ids, action: "postpone", by }),
        `Postponed ${ids.length}`,
      )
    )
      done();
  };
  const status = async (s: TaskStatus) => {
    if (await act.run(api.bulk({ ids, action: "status", status: s }))) done();
  };

  const moveAll = async (projectId: string, stageId: string | null) => {
    if (await act.run(api.bulk({ ids, action: "move", projectId, stageId })))
      done();
  };
  const moveItems = app.projects
    .filter((p) => p.status !== "archived")
    .flatMap((p): MenuItem[] => [
      {
        label: projectLabel(p),
        icon: "folder" as const,
        onSelect: () => void moveAll(p.id, null),
      },
      ...p.stages.map((s) => ({
        label: `${p.name} / ${s.name}`,
        icon: "layers" as const,
        onSelect: () => void moveAll(p.id, s.id),
      })),
    ]);

  return (
    <div className="bulk-bar" role="region" aria-label="Bulk actions">
      <span className="bulk-count">{ids.length} selected</span>
      <Menu
        label="Postpone selected"
        className="btn small"
        trigger={<span>Postpone</span>}
        items={[
          ...postponeChoices(app.today).map((c) => ({
            label: c.label,
            onSelect: () => void postpone(c.by),
          })),
          {
            label: "Pick date…",
            separator: true,
            onSelect: () => setPicking(true),
          },
        ]}
      />
      <Menu
        label="Move selected"
        className="btn small"
        trigger={<span>Move</span>}
        items={moveItems}
      />
      <Menu
        label="Someday for selected"
        className="btn small"
        trigger={<span>Someday</span>}
        items={[
          {
            label: "Move to Someday",
            icon: "cloud" as const,
            onSelect: async () => {
              if (await act.moveManyToSomeday(ids)) done();
            },
          },
          ...scheduleChoices(app.today).map((c, i) => ({
            label: scheduleLabel(c),
            separator: i === 0,
            onSelect: async () => {
              if (await act.scheduleMany(ids, c.date)) done();
            },
          })),
          {
            label: "Schedule…",
            icon: "calendar" as const,
            onSelect: () => setScheduling(true),
          },
        ]}
      />
      <Menu
        label="Set status of selected"
        className="btn small"
        trigger={<span>Status</span>}
        items={(["todo", "doing", "waiting", "done", "cancelled"] as const).map(
          (s) => ({ label: STATUS_LABEL[s], onSelect: () => void status(s) }),
        )}
      />
      <Button
        small
        variant="danger"
        icon="trash"
        onClick={async () => {
          const ok = await confirm({
            title: `Delete ${ids.length} task${ids.length === 1 ? "" : "s"}?`,
            message: "They are deleted with their subtasks. History stays.",
            confirmLabel: "Delete",
            danger: true,
          });
          if (ok) markDeletedHere(ids);
          if (
            ok &&
            (await act.run(api.bulk({ ids, action: "delete" }), "Deleted"))
          )
            done();
        }}
      >
        Delete
      </Button>
      <Button small variant="ghost" onClick={done}>
        Clear
      </Button>
      <DatePickModal
        open={picking}
        title={`Postpone ${ids.length} to`}
        onClose={() => setPicking(false)}
        onPick={(to) => void postpone({ to })}
      />
      <DatePickModal
        open={scheduling}
        title={`Schedule ${ids.length} for`}
        initial={app.today}
        confirmLabel="Schedule"
        onClose={() => setScheduling(false)}
        onPick={async (date) => {
          if (await act.scheduleMany(ids, date)) done();
        }}
      />
    </div>
  );
}
