import { screen, waitFor } from "@testing-library/react";
import type { ImportReport } from "@taskbook/contracts";
import { renderApp } from "../../test/render";

const MD =
  "# **Alpha**\n☐ Vendor env setup 📅 2026-12-11 15:00\n☑ Get the build 📅 2026-12-07\n";

function report(dryRun: boolean): ImportReport {
  return {
    dryRun,
    parsed: {
      projects: 1,
      stages: 0,
      tasks: 2,
      open: 1,
      done: 1,
      attachments: 0,
    },
    created: { projects: 1, stages: 0, tasks: 2, attachments: 0, people: 0 },
    existingTasks: 0,
    projects: [
      {
        name: "Alpha",
        created: true,
        archived: false,
        newStages: 0,
        newTasks: 2,
        existingTasks: 0,
      },
    ],
    skipped: [{ line: 9, text: "stray", reason: "before the first heading" }],
  };
}

describe("Google Doc import", () => {
  it("previews with a dry run, then applies", async () => {
    const { user, server } = renderApp("/settings/import", {
      "POST /api/import/markdown": (req) =>
        report((req.body as { dryRun: boolean }).dryRun),
    });
    const apply = await screen.findByRole("button", { name: "Apply import" });
    expect(apply).toBeDisabled();

    await user.click(screen.getByRole("textbox", { name: "Markdown" }));
    await user.paste(MD);
    await user.click(screen.getByRole("button", { name: "Preview" }));

    expect(
      await screen.findByText("Preview: nothing has changed yet"),
    ).toBeInTheDocument();
    expect(server.called("POST /api/import/markdown")[0]!.body).toEqual({
      markdown: MD,
      dryRun: true,
    });
    expect(screen.getByRole("cell", { name: "Alpha" })).toBeInTheDocument();
    expect(screen.getByText("1 line skipped")).toBeInTheDocument();

    await user.click(apply);
    await waitFor(() =>
      expect(server.called("POST /api/import/markdown")).toHaveLength(2),
    );
    expect(server.called("POST /api/import/markdown")[1]!.body).toEqual({
      markdown: MD,
      dryRun: false,
    });
    expect(
      await screen.findByText("Imported", { selector: ".callout-title" }),
    ).toBeInTheDocument();
  });

  it("needs a new preview after the text changes", async () => {
    const { user } = renderApp("/settings/import", {
      "POST /api/import/markdown": () => report(true),
    });
    const text = await screen.findByRole("textbox", { name: "Markdown" });
    await user.click(text);
    await user.paste(MD);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByText("Preview: nothing has changed yet");
    await user.type(text, "x");
    expect(screen.getByRole("button", { name: "Apply import" })).toBeDisabled();
  });
});
