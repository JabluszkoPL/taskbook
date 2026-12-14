import { GOOGLE_DOC_FIXTURE } from "./fixtures/googleDoc";
import { HISTORY_PROJECT_NAME, parseGoogleDocMarkdown } from "./importer";

const NOW = new Date("2026-12-14T12:00:00Z");
const parse = (md: string) => parseGoogleDocMarkdown(md, { now: NOW });

describe("Google Doc importer: the synthetic example", () => {
  const plan = parse(GOOGLE_DOC_FIXTURE);
  const project = (name: string) => plan.projects.find((p) => p.name === name)!;
  const task = (projectName: string, title: string) =>
    project(projectName).tasks.find((t) => t.title === title)!;

  it("makes one project per heading, merging repeats, with History special", () => {
    expect(plan.projects.map((p) => p.name)).toEqual([
      "Recurring",
      "Alpha",
      "Ping",
      HISTORY_PROJECT_NAME,
    ]);
    expect(project(HISTORY_PROJECT_NAME).archived).toBe(true);
    expect(project("Alpha").archived).toBe(false);
  });

  it("counts everything and skips nothing", () => {
    expect(plan.counts).toEqual({
      projects: 4,
      stages: 1,
      tasks: 11,
      open: 6,
      done: 5,
      attachments: 3,
    });
    expect(plan.skipped).toEqual([]);
  });

  it("reads due dates and times, keeping text after the date", () => {
    expect(task("Recurring", "Weekly sync prep")).toMatchObject({
      dueDate: "2027-01-15",
      dueTime: null,
      done: false,
    });
    expect(
      task("Alpha", "Vendor env setup - waiting for vendor"),
    ).toMatchObject({
      dueDate: "2026-12-11",
      dueTime: "15:00",
    });
  });

  it("accepts a garbled due marker", () => {
    expect(task("Alpha", 'Meet art team - booked: "Alpha art"')).toMatchObject({
      dueDate: "2026-12-14",
      dueTime: "11:30",
    });
  });

  it("turns links into attachments and unescapes channels", () => {
    const refresh = task("Recurring", "Refresh features status");
    expect(refresh.attachments).toEqual([
      expect.objectContaining({
        kind: "link",
        url: "https://example.atlassian.net/wiki/x",
        title: "huuugegames.atlassian.net",
      }),
    ]);
    expect(
      task("Alpha", "Post on #alpha-squad: first playable build"),
    ).toMatchObject({ done: true });
    const retro = task("Alpha", "Send the retro form");
    expect(retro.attachments[0]).toMatchObject({
      kind: "slack_message",
      title: "thread",
    });
    expect(retro.dueDate).toBe("2026-12-09");
  });

  it("makes stages from ## headings with the date as note", () => {
    const alpha = project("Alpha");
    expect(alpha.stages).toEqual([
      {
        name: "Gate checklist",
        note: "2026-12-08\nDeck: [Gate deck](https://docs.google.com/presentation/d/abc/edit)",
        links: [
          expect.objectContaining({
            kind: "link",
            title: "Gate deck",
            url: "https://docs.google.com/presentation/d/abc/edit",
          }),
        ],
      },
    ]);
    expect(task("Alpha", "Get the build for the squad playtest").stage).toBe(
      "Gate checklist",
    );
    expect(task("Alpha", "Send the retro form").stage).toBe("Gate checklist");
    // The second "# Alpha" section starts outside any stage.
    expect(task("Alpha", "Ask Maya about the release date").stage).toBeNull();
    expect(
      task("Alpha", "Vendor env setup - waiting for vendor").stage,
    ).toBeNull();
  });

  it("puts toggles and following lines into the preceding task's notes", () => {
    expect(task("Alpha", "Get the build for the squad playtest").notes).toBe(
      "▸ Draft - Day 0 reminder\n:alarm_clock: *Gate is today*\n• Links are pinned.",
    );
    expect(task(HISTORY_PROJECT_NAME, "Info for Hen").notes).toBe(
      "- pass not supported during a season",
    );
  });

  it("puts a toggle with no preceding task into the project's description", () => {
    expect(project("Alpha").description).toBe("▸ Alpha closed tasks");
  });

  it("treats History year toggles as labels", () => {
    expect(project(HISTORY_PROJECT_NAME).description).toBe("");
    expect(project(HISTORY_PROJECT_NAME).tasks.map((t) => t.title)).toEqual([
      "Info for Hen",
      "skip tokens - task",
    ]);
  });

  it("completes done items at their date, or now when undated", () => {
    expect(task(HISTORY_PROJECT_NAME, "Info for Hen").completedAt).toBe(
      "2026-02-11T08:00:00.000Z",
    );
    expect(task(HISTORY_PROJECT_NAME, "skip tokens - task").completedAt).toBe(
      NOW.toISOString(),
    );
    expect(
      task("Ping", "abbreviations - waits for a talk with Product"),
    ).toMatchObject({
      done: false,
      completedAt: null,
      dueDate: null,
    });
  });
});

describe("Google Doc importer: edge cases", () => {
  it("accepts UTF-8 mojibake of the calendar emoji", () => {
    const plan = parse("# P\n☐ Task one ðŸ“… 2026-12-11 09:15 after");
    expect(plan.projects[0].tasks[0]).toMatchObject({
      title: "Task one after",
      dueDate: "2026-12-11",
      dueTime: "09:15",
    });
  });

  it("ignores a date without a marker and impossible dates", () => {
    const plan = parse("# P\n☐ Plan 2026-12-11 review\n☐ Bad 📅 2026-02-30");
    expect(plan.projects[0].tasks[0]).toMatchObject({
      title: "Plan 2026-12-11 review",
      dueDate: null,
    });
    expect(plan.projects[0].tasks[1].dueDate).toBeNull();
  });

  it("reads markdown checkboxes and angle-bracket URLs", () => {
    const plan = parse(
      "# P\n- [ ] open <https://example.com/a>\n- [x] closed ABC",
    );
    expect(plan.projects[0].tasks[0]).toMatchObject({
      title: "open",
      done: false,
    });
    expect(plan.projects[0].tasks[0].attachments[0].url).toBe(
      "https://example.com/a",
    );
    expect(plan.projects[0].tasks[1]).toMatchObject({
      title: "closed ABC",
      done: true,
    });
  });

  it("reports lines before the first heading and empty tasks", () => {
    const plan = parse(
      "stray line\n☐ orphan\n## Stage first\n# P\n☐ \n☐ [](https://example.com)",
    );
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      "text before the first heading",
      "task before any project heading",
      "stage heading before any project heading",
      "task without a title",
    ]);
    // A task that is only a link takes the link as its title.
    expect(plan.projects[0].tasks[0].title).toBe("example.com");
  });

  it("merges stages of the same name and handles CRLF", () => {
    const plan = parse("# P\r\n## S\r\n☐ a\r\n## s\r\n☐ b\r\n");
    expect(plan.projects[0].stages).toHaveLength(1);
    expect(plan.projects[0].tasks.map((t) => t.stage)).toEqual(["S", "S"]);
  });

  it("keeps the bare URL in a task as an attachment", () => {
    const plan = parse("# P\n☐ Read https://example.com/x and reply");
    expect(plan.projects[0].tasks[0]).toMatchObject({
      title: "Read and reply",
    });
    expect(plan.projects[0].tasks[0].attachments).toHaveLength(1);
  });

  // Regressions from review.
  it("accepts a variation selector after the box", () => {
    const plan = parse("# P\n☑\uFE0F done thing\n☐\uFE0F open thing");
    expect(plan.projects[0].tasks.map((t) => [t.title, t.done])).toEqual([
      ["done thing", true],
      ["open thing", false],
    ]);
  });

  it("reports duplicates in one document as skipped, per stage", () => {
    const plan = parse(
      "# P\n☐ a 📅 2026-12-11\n- note\n☐ a 📅 2026-12-11\n- dropped\n## S\n☐ a 📅 2026-12-11",
    );
    expect(
      plan.projects[0].tasks.map((t) => [t.title, t.stage, t.notes]),
    ).toEqual([
      ["a", null, "- note"],
      ["a", "S", ""],
    ]);
    expect(plan.skipped).toEqual([
      { line: 4, text: "☐ a 📅 2026-12-11", reason: "duplicate of line 2" },
    ]);
  });

  it("only consumes a valid time and allows punctuation after the date", () => {
    const plan = parse(
      "# P\n☐ Call 📅 2026-12-11 25:99 later\n☐ Ship 📅 2026-12-12.\n☐ Pay (📅 2026-12-13)",
    );
    expect(
      plan.projects[0].tasks.map((t) => [t.title, t.dueDate, t.dueTime]),
    ).toEqual([
      ["Call 25:99 later", "2026-12-11", null],
      ["Ship.", "2026-12-12", null],
      ["Pay", "2026-12-13", null],
    ]);
  });

  it("keeps parentheses and unescapes link URLs", () => {
    const plan = parse(
      "# P\n☐ Read [the page](https://w.example/wiki/Foo_(bar)) and [doc](https://x.example/a\\_b)",
    );
    expect(plan.projects[0].tasks[0].title).toBe("Read and");
    expect(plan.projects[0].tasks[0].attachments.map((a) => a.url)).toEqual([
      "https://w.example/wiki/Foo_(bar)",
      "https://x.example/a_b",
    ]);
  });

  it("refuses links with other schemes, keeping their label", () => {
    const plan = parse(
      "# P\nSee [f](file:///etc/x)\n☐ Click [here](javascript:alert(1)) now",
    );
    expect(plan.projects[0].tasks[0]).toMatchObject({
      title: "Click here now",
      attachments: [],
    });
    expect(plan.skipped.map((x) => [x.line, x.reason])).toEqual([
      [2, "link left out: file: URLs are not allowed (file:///etc/x)"],
      [
        3,
        "link left out: javascript: URLs are not allowed (javascript:alert(1))",
      ],
    ]);
  });

  it("makes project-level links project links and keeps the text", () => {
    const plan = parse(
      "# P\nSpec: [Confluence](https://example.atlassian.net/wiki/spaces/X) and HC-1",
    );
    expect(plan.projects[0].description).toBe(
      "Spec: [Confluence](https://example.atlassian.net/wiki/spaces/X) and HC-1",
    );
    expect(plan.projects[0].links).toEqual([
      expect.objectContaining({ title: "Confluence", kind: "link" }),
    ]);
  });

  it("never completes in the future", () => {
    const plan = parse("# P\n☑ early 📅 2027-01-10");
    expect(plan.projects[0].tasks[0].completedAt).toBe(NOW.toISOString());
  });
});
