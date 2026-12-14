import {
  dayMonthToDate,
  parseQuickAdd,
  type QuickAddContext,
} from "./quickAdd";

// Monday.
const TODAY = "2026-12-14";

const ctx: QuickAddContext = {
  today: TODAY,
  projects: [
    { id: "p-inbox", name: "Inbox" },
    { id: "p-alpha", name: "Alpha" },
    { id: "p-3ps", name: "Third Party Slots (3PS)" },
    { id: "p-old", name: "Legacy", status: "archived" },
  ],
  stages: [
    { id: "s-pre", projectId: "p-alpha", name: "Pre-production" },
    { id: "s-beta", projectId: "p-alpha", name: "Beta" },
    { id: "s-3beta", projectId: "p-3ps", name: "Beta test" },
  ],
  people: [{ id: "u-jess", handle: "jess", name: "Jess" }],
};

const parse = (line: string, extra: Partial<QuickAddContext> = {}) =>
  parseQuickAdd(line, { ...ctx, ...extra });

describe("quick add: dates", () => {
  it.each([
    ["today", "2026-12-14"],
    ["tomorrow", "2026-12-15"],
    ["dziś", "2026-12-14"],
    ["dzis", "2026-12-14"],
    ["jutro", "2026-12-15"],
    ["pojutrze", "2026-12-16"],
    ["mon", "2026-12-21"],
    ["fri", "2026-12-18"],
    ["on friday", "2026-12-18"],
    ["Sunday", "2026-12-20"],
    ["next week", "2026-12-21"],
    ["next fri", "2026-12-25"],
    ["+3d", "2026-12-17"],
    ["+2w", "2026-12-28"],
    ["in 3 days", "2026-12-17"],
    ["in 2 weeks", "2026-12-28"],
    ["in a week", "2026-12-21"],
    ["2027-01-15", "2027-01-15"],
    ["15.01", "2027-01-15"],
    ["20.12", "2026-12-20"],
    ["14.12", "2026-12-14"],
    ["3.2.2027", "2027-02-03"],
    ["📅 2026-12-11", "2026-12-11"],
  ])("%s -> %s", (token, date) => {
    const r = parse(`Call vendor ${token}`);
    expect(r.dueDate).toBe(date);
    expect(r.title).toBe("Call vendor");
    expect(r.tokens.find((t) => t.kind === "date")?.label).toBe(date);
  });

  it("takes the first date and leaves the rest in the title", () => {
    const r = parse("Plan tomorrow review for friday");
    expect(r.dueDate).toBe("2026-12-15");
    expect(r.title).toBe("Plan review for friday");
  });

  it("does not read impossible dates", () => {
    const r = parse("Version 31.02 notes");
    expect(r.dueDate).toBeNull();
    expect(r.title).toBe("Version 31.02 notes");
  });

  it("does not eat words that merely contain a weekday", () => {
    expect(parse("Monday-ish sunset review")).toMatchObject({
      dueDate: null,
      title: "Monday-ish sunset review",
    });
    expect(parse("Review sunset").dueDate).toBeNull();
  });

  // Regressions from review: ordinary words and numbers are not dates.
  it.each([
    "Release 1.2.3 notes",
    "Estimate 2.5 days",
    "Review v2 build 3.12",
    "Sun icon redesign",
    "Sat down with art",
    "Version 2026-12-30-beta",
  ])("%s keeps its title and has no date", (line) => {
    const r = parse(line);
    expect(r.dueDate).toBeNull();
    expect(r.title).toBe(line);
  });

  it("never reads a mention as a date", () => {
    const r = parse("Call @mon about budget");
    expect(r).toMatchObject({ dueDate: null, title: "Call @mon about budget" });
    expect(r.people.map((p) => p.handle)).toEqual(["mon"]);
    expect(parse("Ask @jutro 15.01").dueDate).toBe("2027-01-15");
  });

  it("takes the preceding 'on' with the date", () => {
    expect(parse("Ping on 13.12")).toMatchObject({
      title: "Ping",
      dueDate: "2027-12-13",
    });
    expect(parse("Ping on fri")).toMatchObject({
      title: "Ping",
      dueDate: "2026-12-18",
    });
    expect(parse("Ping on Friday about it")).toMatchObject({
      title: "Ping about it",
      dueDate: "2026-12-18",
    });
  });

  it("reads short weekday names only after on/next or as the last word", () => {
    expect(parse("Call vendor fri 15:00")).toMatchObject({
      title: "Call vendor",
      dueDate: "2026-12-18",
      dueTime: "15:00",
    });
    expect(parse("Plan next tue sync").dueDate).toBe("2026-12-22");
    expect(parse("Wed plan review").dueDate).toBeNull();
  });

  it("tries later matches when an earlier one is invalid", () => {
    expect(parse("Fix 31.02 bug by 20.12")).toMatchObject({
      dueDate: "2026-12-20",
      title: "Fix 31.02 bug by",
    });
    expect(parse("Plan 2026-02-30 then 2027-01-04").dueDate).toBe("2027-01-04");
  });
});

describe("quick add: times", () => {
  it.each([
    ["15:00", "15:00"],
    ["at 9:30", "09:30"],
    ["3pm", "15:00"],
    ["9:15am", "09:15"],
    ["12am", "00:00"],
    ["12pm", "12:00"],
  ])("%s -> %s", (token, time) => {
    const r = parse(`Sync ${token} tomorrow`);
    expect(r.dueTime).toBe(time);
    expect(r.dueDate).toBe("2026-12-15");
    expect(r.title).toBe("Sync");
  });

  it("dates a time alone today, or tomorrow once it has passed", () => {
    expect(parse("Sync 15:00", { nowTime: "10:00" })).toMatchObject({
      dueDate: "2026-12-14",
      dueTime: "15:00",
      title: "Sync",
    });
    expect(parse("Sync 9:30", { nowTime: "10:00" })).toMatchObject({
      dueDate: "2026-12-15",
      dueTime: "09:30",
    });
    expect(parse("Sync 10:00", { nowTime: "10:00" }).dueDate).toBe(
      "2026-12-15",
    );
    expect(parse("Sync 15:00 fri", { nowTime: "16:00" }).dueDate).toBe(
      "2026-12-18",
    );
  });

  it("does not read version numbers as times", () => {
    expect(parse("Patch 1:2:3 build").dueTime).toBeNull();
  });

  it("ignores invalid times", () => {
    expect(parse("Score 25:99").dueTime).toBeNull();
  });
});

describe("quick add: project, stage, people, links", () => {
  it("matches #project fuzzily and removes it", () => {
    expect(parse("Fix bug #alpha").projectId).toBe("p-alpha");
    expect(parse("Fix bug #3ps").projectId).toBe("p-3ps");
    expect(parse("Fix bug #third").projectId).toBe("p-3ps");
    expect(parse("Fix bug #tps").projectId).toBe("p-3ps"); // initials
    expect(parse("Fix bug #alpha").title).toBe("Fix bug");
  });

  it("leaves an unmatched #word (a Slack channel) in the title", () => {
    const r = parse("Post on #general-chat the build");
    expect(r.projectId).toBeNull();
    expect(r.title).toBe("Post on #general-chat the build");
  });

  it("only matches archived projects by exact name", () => {
    expect(parse("x #leg").projectId).toBeNull();
    expect(parse("x #legacy").projectId).toBe("p-old");
  });

  it("matches /stage within the chosen project or the list's project", () => {
    const r = parse("Gate review #alpha /beta");
    expect(r.stageId).toBe("s-beta");
    expect(r.title).toBe("Gate review");
    expect(
      parse("Gate review /pre", { defaultProjectId: "p-alpha" }).stageId,
    ).toBe("s-pre");
    expect(parse("Gate review /beta #3ps").stageId).toBe("s-3beta");
    // No project: /word stays.
    const loose = parse("and/or /beta");
    expect(loose.stageId).toBeNull();
    expect(loose.title).toBe("and/or /beta");
  });

  it("finds people, known and new, and keeps them in the title", () => {
    const r = parse("Ask @jess and @maya.k about art");
    expect(r.title).toBe("Ask @jess and @maya.k about art");
    expect(r.people).toEqual([
      { handle: "jess", personId: "u-jess", name: "Jess" },
      { handle: "maya.k", personId: null, name: "Maya K" },
    ]);
    expect(
      r.tokens.filter((t) => t.kind === "person").map((t) => t.label),
    ).toEqual(["Jess", "Maya K (new)"]);
  });

  it("turns URLs into attachments and removes them", () => {
    const r = parse(
      "Reply https://acme.slack.com/archives/C0C1SBQSPC4/p1796813696961559 see https://example.atlassian.net/browse/HC-1 tomorrow",
    );
    expect(r.title).toBe("Reply see");
    expect(r.attachments.map((a) => a.kind)).toEqual(["slack_message", "jira"]);
    expect(r.dueDate).toBe("2026-12-15");
  });

  it("does not read dates inside URLs", () => {
    const r = parse("Read https://example.com/2026-12-30/notes");
    expect(r.dueDate).toBeNull();
    expect(r.attachments).toHaveLength(1);
  });

  it("parses a full line", () => {
    const r = parse(
      "Send deck to @jess #alpha /pre jutro 15:00 https://docs.example.com/d",
    );
    expect(r).toMatchObject({
      title: "Send deck to @jess",
      projectId: "p-alpha",
      stageId: "s-pre",
      dueDate: "2026-12-15",
      dueTime: "15:00",
    });
    expect(r.tokens.map((t) => t.kind).sort()).toEqual([
      "attachment",
      "date",
      "person",
      "project",
      "stage",
      "time",
    ]);
  });

  it("returns an empty title when only tokens were typed", () => {
    expect(parse("tomorrow #alpha").title).toBe("");
  });
});

describe("dayMonthToDate", () => {
  it("rolls over to next year when the day has passed", () => {
    expect(dayMonthToDate(1, 1, TODAY)).toBe("2027-01-01");
    expect(dayMonthToDate(31, 12, TODAY)).toBe("2026-12-31");
    expect(dayMonthToDate(31, 2, TODAY)).toBeNull();
    expect(dayMonthToDate(29, 2, "2027-03-01")).toBe("2028-02-29");
  });
});
