import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/render";
import { detail, task, TODAY } from "../../test/fixtures";
import { draftPreview } from "../../lib/clipboard";

const DRAFT = "\n  Hi Jess,\nthe build is on staging.";
const T = task({
  id: "t1",
  title: "Answer Jess",
  projectId: "alpha",
  dueDate: TODAY,
  draft: DRAFT,
});
const PLAIN = task({
  id: "t2",
  title: "Nothing to paste",
  projectId: "alpha",
  dueDate: TODAY,
});

function today() {
  return renderApp("/", {
    "GET /api/agenda": () => ({
      today: TODAY,
      overdue: [],
      dueToday: [T, PLAIN],
      upcoming: [],
      waiting: [],
      days: 7,
    }),
  });
}

describe("task drafts", () => {
  it("previews the draft on one line", () => {
    expect(draftPreview(DRAFT)).toBe("Hi Jess, the build is on staging.");
    expect(draftPreview(" \n ")).toBe("");
  });

  it("shows a copy chip on the row that copies the whole draft", async () => {
    const { user } = today();
    const chip = await screen.findByRole("button", {
      name: 'Copy draft of "Answer Jess"',
    });
    expect(chip).toHaveTextContent("Hi Jess,");
    expect(
      screen.queryByRole("button", { name: /Copy draft of "Nothing/ }),
    ).toBeNull();
    await user.click(chip);
    expect(await navigator.clipboard.readText()).toBe(DRAFT);
    expect(await screen.findByText("Draft copied")).toBeInTheDocument();
    // Copying does not open the task.
    expect(screen.queryByRole("dialog", { name: "Task details" })).toBeNull();
  });

  it("copies from the row menu too", async () => {
    const { user } = today();
    await user.click(
      await screen.findByRole("button", {
        name: 'More actions for "Answer Jess"',
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Copy draft" }));
    expect(await navigator.clipboard.readText()).toBe(DRAFT);
  });

  it("is edited in the task panel, saved on blur and copied from there", async () => {
    const { user, server } = renderApp("/?task=t1", {
      "GET /api/tasks/:id": () => detail(T),
      "PATCH /api/tasks/:id": (req) => ({ ...T, ...(req.body as object) }),
    });
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    const field = within(panel).getByRole("textbox", { name: "Draft" });
    expect(field).toHaveValue(DRAFT);
    await user.click(within(panel).getByRole("button", { name: "Copy" }));
    expect(await navigator.clipboard.readText()).toBe(DRAFT);

    await user.clear(field);
    await user.type(field, "Hi Jess, done.");
    fireEvent.blur(field);
    await waitFor(() =>
      expect(server.called("PATCH /api/tasks/t1")[0]?.body).toEqual({
        draft: "Hi Jess, done.",
      }),
    );
  });
});
