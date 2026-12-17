import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { Recurrence } from "@taskbook/core";
import { dispatchLiveEvent, invalidate } from "../../lib/live";
import { renderApp } from "../../test/render";
import { detail, task } from "../../test/fixtures";

const T = task({
  id: "t1",
  title: "Send the retro form",
  projectId: "alpha",
  dueDate: "2026-12-15",
});
const U = task({ id: "t2", title: "Another task" });

function setup(extra = {}) {
  return renderApp("/?task=t1", {
    "GET /api/tasks/:id": (_req, p) => detail(p.id === "t2" ? U : T),
    "PATCH /api/tasks/:id": (req) => ({ ...T, ...(req.body as object) }),
    "POST /api/tasks/:id/comments": () => ({ status: 201, body: {} }),
    ...extra,
  });
}

describe("task panel: values are committed, not every keystroke", () => {
  it("saves a typed due date once, on blur (no 0002 / 0027 saves)", async () => {
    const { server } = setup();
    const due = await screen.findByLabelText("Due date");
    due.focus();
    for (const v of ["0002-12-15", "0020-12-15", "0202-12-15", "2027-12-15"])
      fireEvent.change(due, { target: { value: v } });
    expect(server.called("PATCH /api/tasks/t1")).toHaveLength(0);
    fireEvent.blur(due);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/tasks/t1")[0]!.body).toEqual({
      dueDate: "2027-12-15",
    });
  });

  it("refuses a year outside 2000-2100 and reverts", async () => {
    const { server } = setup();
    const due = await screen.findByLabelText("Due date");
    due.focus();
    fireEvent.change(due, { target: { value: "1999-12-15" } });
    fireEvent.blur(due);
    expect(
      await screen.findByText("Pick a year from 2000 to 2100."),
    ).toBeInTheDocument();
    expect(due).toHaveValue("2026-12-15");
    expect(server.called("PATCH /api/tasks/t1")).toHaveLength(0);
  });

  it("never clears the due date: an emptied field is refused", async () => {
    const { server } = setup();
    const due = await screen.findByLabelText("Due date");
    due.focus();
    fireEvent.change(due, { target: { value: "" } });
    fireEvent.keyDown(due, { key: "Enter" });
    expect(
      await screen.findByText("Every task needs a due date."),
    ).toBeInTheDocument();
    expect(server.called("PATCH /api/tasks/t1")).toHaveLength(0);
    expect(screen.queryByLabelText("Clear due date")).toBeNull();
  });

  it("saves the reminder on blur only", async () => {
    const { server } = setup();
    const rem = await screen.findByLabelText("Reminder");
    rem.focus();
    fireEvent.change(rem, { target: { value: "0002-12-15T09:30" } });
    fireEvent.change(rem, { target: { value: "2026-12-15T09:30" } });
    expect(server.called("PATCH /api/tasks/t1")).toHaveLength(0);
    fireEvent.blur(rem);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        reminderAt: "2026-12-15T09:30",
      }),
    );
  });

  it("saves a monthly repeat day on blur, not per digit", async () => {
    const { user, server } = setup();
    await user.selectOptions(await screen.findByLabelText("Repeat"), "monthly");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1),
    );
    server.on("GET /api/tasks/:id", () =>
      detail({ ...T, recurrence: { kind: "monthly", day: 15 } }),
    );
    act(() => invalidate(["tasks"]));
    const day = await screen.findByLabelText("Day of month");
    await waitFor(() => expect(day).toHaveValue(15));
    await user.clear(day);
    await user.type(day, "28");
    expect(server.called("PATCH /api/tasks/t1")).toHaveLength(1);
    fireEvent.blur(day);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[1]?.body).toEqual({
        recurrence: { kind: "monthly", day: 28 },
      }),
    );
  });

  it("repeats every N months (quarterly) and keeps the day", async () => {
    const { user, server } = setup();
    server.on("GET /api/tasks/:id", () =>
      detail({ ...T, recurrence: { kind: "monthly", day: 8 } }),
    );
    act(() => invalidate(["tasks"]));
    const months = await screen.findByLabelText("Every how many months");
    expect(months).toHaveValue(1);
    await user.clear(months);
    await user.type(months, "3");
    fireEvent.blur(months);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1").at(-1)?.body).toEqual({
        recurrence: { kind: "monthly", day: 8, months: 3 },
      }),
    );
  });
});

describe("task panel: the richer repeats", () => {
  const withRule = (
    server: { on: (k: string, f: () => unknown) => void },
    recurrence: Recurrence,
  ) => {
    server.on("GET /api/tasks/:id", () => detail({ ...T, recurrence }));
    act(() => invalidate(["tasks"]));
  };

  it("repeats on the due date's week and weekday of the month", async () => {
    // Due Tuesday 15 Dec: the 3rd Tuesday.
    const { user, server } = setup();
    await user.selectOptions(
      await screen.findByLabelText("Repeat"),
      "monthly_weekday",
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        recurrence: { kind: "monthly_weekday", weekday: 2, nth: 3 },
      }),
    );
    withRule(server, { kind: "monthly_weekday", weekday: 2, nth: 3 });
    expect(await screen.findByText("Every 3rd Tue")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Week of the month"), "-1");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1").at(-1)?.body).toEqual({
        recurrence: { kind: "monthly_weekday", weekday: 2, nth: -1 },
      }),
    );
    await user.selectOptions(screen.getByLabelText("Weekday"), "5");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1").at(-1)?.body).toEqual({
        recurrence: { kind: "monthly_weekday", weekday: 5, nth: 3 },
      }),
    );
    const months = screen.getByLabelText("Every how many months");
    await user.clear(months);
    await user.type(months, "3");
    fireEvent.blur(months);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1").at(-1)?.body).toEqual({
        recurrence: { kind: "monthly_weekday", weekday: 2, nth: 3, months: 3 },
      }),
    );
  });

  it("repeats on the month's last day", async () => {
    const { user, server } = setup();
    await user.selectOptions(
      await screen.findByLabelText("Repeat"),
      "monthly_last_day",
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        recurrence: { kind: "monthly_last_day" },
      }),
    );
    withRule(server, { kind: "monthly_last_day" });
    expect(await screen.findByText("Last day of month")).toBeInTheDocument();
  });

  it("repeats some time after done, in days, weeks or months", async () => {
    const { user, server } = setup();
    await user.selectOptions(
      await screen.findByLabelText("Repeat"),
      "after_done",
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        recurrence: { kind: "after_done", n: 1, unit: "week" },
      }),
    );
    withRule(server, { kind: "after_done", n: 20, unit: "day" });
    expect(
      await screen.findByText("Every 20 days after done"),
    ).toBeInTheDocument();
    // A count too big for the new unit is cut to its largest.
    await user.selectOptions(screen.getByLabelText("Unit"), "month");
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1").at(-1)?.body).toEqual({
        recurrence: { kind: "after_done", n: 12, unit: "month" },
      }),
    );
    const n = screen.getByLabelText("How many after done");
    await user.clear(n);
    await user.type(n, "3");
    fireEvent.blur(n);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1").at(-1)?.body).toEqual({
        recurrence: { kind: "after_done", n: 3, unit: "day" },
      }),
    );
  });
});

describe("task panel: lifecycle", () => {
  it("closes with a toast when the task is deleted elsewhere", async () => {
    const { server, user } = setup({
      "POST /api/trash/:id/restore": () => T,
    });
    await screen.findByRole("dialog", { name: "Task details" });
    server.on("GET /api/tasks/:id", () => ({
      status: 404,
      body: { error: { code: "not_found", message: "No task t1." } },
    }));
    act(() =>
      dispatchLiveEvent({
        type: "change",
        actor: "mcp",
        entities: ["tasks"],
        taskIds: ["t1"],
        projectIds: [],
        at: "",
      }),
    );
    expect(
      await screen.findByText("Task was moved to the trash"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Task details" }),
      ).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(server.called("POST /api/trash/t1/restore")).toHaveLength(1),
    );
  });

  it("closes quietly after deleting the task from the panel itself", async () => {
    const { user, server } = setup({
      "DELETE /api/tasks/:id": () => ({ status: 204 }),
      "POST /api/undo": () => ({ status: 204 }),
    });
    await user.click(
      await screen.findByRole("button", { name: "Delete task" }),
    );
    // No question: it goes to the trash, and the toast can undo it.
    expect(
      await screen.findByText("Moved to trash: Send the retro form"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Task details" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByText("Task was moved to the trash"),
    ).not.toBeInTheDocument();
    // The toast's Undo brings it back.
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(server.called("POST /api/undo")).toHaveLength(1),
    );
  });

  it("saves a title still being typed when another task opens", async () => {
    const { user, server } = setup();
    const title = await screen.findByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "Send the survey");
    act(() => dispatchLiveEvent({ type: "open_task", taskId: "t2" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
        "Another task",
      ),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        title: "Send the survey",
      }),
    );
  });

  it("saves notes being typed when the page unloads", async () => {
    const { user, server } = setup();
    const notes = await screen.findByRole("combobox", { name: "Notes" });
    await user.type(notes, "half a thought");
    act(() => {
      window.dispatchEvent(new Event("beforeunload"));
    });
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        notes: "half a thought",
      }),
    );
  });

  it("sends a comment with Cmd+Enter even while the @ list is open", async () => {
    const { user, server } = setup();
    const box = await screen.findByRole("combobox", { name: "Add a comment" });
    await user.type(box, "Thanks @ma");
    expect(screen.getByRole("listbox", { name: "People" })).toBeInTheDocument();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() =>
      expect(server.called("POST /api/tasks/t1/comments")).toHaveLength(1),
    );
    expect(server.called("POST /api/tasks/t1/comments")[0]!.body).toEqual({
      text: "Thanks @ma",
    });
  });
});
