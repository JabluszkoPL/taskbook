import { screen, within } from "@testing-library/react";
import type { Attachment, AttachmentKind } from "@taskbook/core";
import { renderApp } from "../../test/render";
import { task, TODAY } from "../../test/fixtures";

function att(
  id: string,
  kind: AttachmentKind,
  over: Partial<Attachment>,
): Attachment {
  return {
    id,
    taskId: "t1",
    projectId: null,
    kind,
    url: "",
    title: "",
    channel: "",
    author: "",
    quote: "",
    key: "",
    status: "",
    statusUpdatedAt: null,
    doneSuggestedFor: "",
    sortOrder: 0,
    createdAt: "2026-12-01T09:00:00.000Z",
    ...over,
  };
}

const T = task({
  id: "t1",
  title: "Read the spec",
  projectId: "alpha",
  dueDate: TODAY,
  attachments: [
    att("a1", "link", {
      url: "https://acme.atlassian.net/wiki/spaces/X/pages/1",
      title: "Game spec",
    }),
    att("a3", "slack_channel", { channel: "#alpha", sortOrder: 2 }),
    att("a4", "jira", { key: "ABC-1", sortOrder: 3 }),
  ],
});

const agenda = () => ({
  today: TODAY,
  overdue: [],
  dueToday: [T],
  upcoming: [],
  waiting: [],
  days: 7,
});

describe("link chips", () => {
  it("name a Confluence page as one, and the rest by kind", async () => {
    renderApp("/", { "GET /api/agenda": agenda });
    const row = (await screen.findByText("Read the spec")).closest(
      ".task-row",
    ) as HTMLElement;
    const chip = (text: string) =>
      within(row).getByText(text).closest(".att-chip") as HTMLElement;
    expect(chip("Game spec")).toHaveClass("att-confluence");
    expect(
      within(chip("Game spec")).getByTitle(/^Confluence page: /),
    ).toBeTruthy();
    expect(chip("#alpha")).toHaveClass("att-slack_channel");
    expect(chip("ABC-1")).toHaveClass("att-jira");
  });
});
