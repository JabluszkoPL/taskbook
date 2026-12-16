import { dayMonthToDate, parseDateText } from "./dateText";
import { parseQuickAdd, type QuickAddContext } from "./quickAdd";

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
/** The date read from what was typed; null when the line named none. */
const typed = (line: string) =>
  parse(line).tokens.find((t) => t.kind === "date" && t.text)?.label ?? null;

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

  it("dates a line with no date today, shown as an implied token", () => {
    const r = parse("Call vendor");
    expect(r.dueDate).toBe(TODAY);
    expect(r.title).toBe("Call vendor");
    expect(r.tokens).toContainEqual({ kind: "date", text: "", label: TODAY });
  });

  it("does not read impossible dates", () => {
    const r = parse("Version 31.02 notes");
    expect(typed("Version 31.02 notes")).toBeNull();
    expect(r.dueDate).toBe(TODAY);
    expect(r.title).toBe("Version 31.02 notes");
  });

  it("does not eat words that merely contain a weekday", () => {
    expect(parse("Monday-ish sunset review").title).toBe(
      "Monday-ish sunset review",
    );
    expect(typed("Monday-ish sunset review")).toBeNull();
    expect(typed("Review sunset")).toBeNull();
  });

  // Regressions from review: ordinary words and numbers are not dates.
  it.each([
    "Release 1.2.3 notes",
    "Estimate 2.5 days",
    "Review v2 build 3.12",
    "Sun icon redesign",
    "Sat down with art",
    "Version 2026-12-30-beta",
    "Plan weekend trip",
    "Pack 3/4 of the boxes",
    "Read chapter 1/2",
    "Ask about it",
    "Spotkać się 20 osób",
    "Monday.com integration",
  ])("%s keeps its title and has no typed date", (line) => {
    const r = parse(line);
    expect(typed(line)).toBeNull();
    expect(r.dueDate).toBe(TODAY);
    expect(r.title).toBe(line);
  });

  it("never reads a mention as a date", () => {
    const r = parse("Call @mon about budget");
    expect(r.title).toBe("Call @mon about budget");
    expect(typed("Call @mon about budget")).toBeNull();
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
    expect(typed("Wed plan review")).toBeNull();
  });

  it("tries later matches when an earlier one is invalid", () => {
    expect(parse("Fix 31.02 bug by 20.12")).toMatchObject({
      dueDate: "2026-12-20",
      title: "Fix 31.02 bug",
    });
    expect(parse("Plan 2026-02-30 then 2027-01-04").dueDate).toBe("2027-01-04");
  });
});

describe("quick add: more date formats (English and Polish)", () => {
  // Today is Monday 2026-12-14.
  it.each([
    // relative
    ["Jutro", "2026-12-15"],
    ["JUTRO", "2026-12-15"],
    ["dzisiaj", "2026-12-14"],
    ["Dzisiaj", "2026-12-14"],
    ["do jutra", "2026-12-15"],
    ["na jutro", "2026-12-15"],
    ["tonight", "2026-12-14"],
    ["tmrw", "2026-12-15"],
    ["day after tomorrow", "2026-12-16"],
    // English weekdays
    ["by Friday", "2026-12-18"],
    ["due friday", "2026-12-18"],
    ["due on fri", "2026-12-18"],
    ["this monday", "2026-12-14"],
    ["this fri", "2026-12-18"],
    ["next monday", "2026-12-21"],
    // Polish weekdays
    ["w piątek", "2026-12-18"],
    ["w piatek", "2026-12-18"],
    ["we wtorek", "2026-12-15"],
    ["w środę", "2026-12-16"],
    ["w srode", "2026-12-16"],
    ["do czwartku", "2026-12-17"],
    ["w sobotę", "2026-12-19"],
    ["w niedzielę", "2026-12-20"],
    ["w poniedziałek", "2026-12-21"],
    ["Piątek", "2026-12-18"],
    ["w pt", "2026-12-18"],
    ["we wt", "2026-12-15"],
    ["pt", "2026-12-18"],
    ["w przyszły piątek", "2026-12-25"],
    ["następna środa", "2026-12-23"],
    ["w przyszłą środę", "2026-12-23"],
    ["w ten piątek", "2026-12-18"],
    ["najbliższy poniedziałek", "2026-12-14"],
    // periods
    ["next month", "2027-01-01"],
    ["end of week", "2026-12-18"],
    ["eow", "2026-12-18"],
    ["end of the month", "2026-12-31"],
    ["this weekend", "2026-12-19"],
    ["w weekend", "2026-12-19"],
    ["przyszły tydzień", "2026-12-21"],
    ["w przyszłym tygodniu", "2026-12-21"],
    ["w przyszłym miesiącu", "2027-01-01"],
    ["do końca tygodnia", "2026-12-18"],
    ["koniec miesiąca", "2026-12-31"],
    // offsets
    ["in two weeks", "2026-12-28"],
    ["in a month", "2027-01-14"],
    ["in 3 months", "2027-03-14"],
    ["3 days from now", "2026-12-17"],
    ["za tydzień", "2026-12-21"],
    ["za tydzien", "2026-12-21"],
    ["za 3 dni", "2026-12-17"],
    ["za dwa tygodnie", "2026-12-28"],
    ["za miesiąc", "2027-01-14"],
    ["za 5 dni", "2026-12-19"],
    // numeric
    ["2026/12/20", "2026-12-20"],
    ["20/12/2026", "2026-12-20"],
    ["20-12-2026", "2026-12-20"],
    ["12/20/2026", "2026-12-20"],
    ["20/12", "2026-12-20"],
    ["12/20", "2026-12-20"],
    ["20.12.", "2026-12-20"],
    ["05.01.2027", "2027-01-05"],
    // month names
    ["20 December", "2026-12-20"],
    ["20 dec", "2026-12-20"],
    ["Dec 20", "2026-12-20"],
    ["December 20th", "2026-12-20"],
    ["Dec. 20", "2026-12-20"],
    ["20th of December", "2026-12-20"],
    ["on January 5", "2027-01-05"],
    ["Jan 5, 2028", "2028-01-05"],
    ["3 March 2027", "2027-03-03"],
    ["20 grudnia", "2026-12-20"],
    ["1 stycznia", "2027-01-01"],
    ["15 lutego 2027", "2027-02-15"],
    ["15 lutego 2027 r.", "2027-02-15"],
    ["dnia 20 grudnia", "2026-12-20"],
    ["do 5 stycznia", "2027-01-05"],
    ["3 maja", "2027-05-03"],
    ["20 gru", "2026-12-20"],
    ["grudzień 20", "2026-12-20"],
    ["5 października", "2027-10-05"],
    ["5 pazdziernika", "2027-10-05"],
    // day of month
    ["on the 20th", "2026-12-20"],
    ["the 5th", "2027-01-05"],
    ["the 14th", "2026-12-14"],
  ])("%s -> %s", (token, date) => {
    const r = parse(`Call vendor ${token}`);
    expect(r.dueDate).toBe(date);
    expect(r.title).toBe("Call vendor");
  });

  it("reads a date at the start of the line too", () => {
    expect(parse("Jutro zadzwonić do banku")).toMatchObject({
      title: "zadzwonić do banku",
      dueDate: "2026-12-15",
    });
    expect(parse("W piątek oddać raport")).toMatchObject({
      title: "oddać raport",
      dueDate: "2026-12-18",
    });
  });

  it("keeps an English 'do' that is not a Polish connector", () => {
    expect(parse("Things to do tomorrow")).toMatchObject({
      title: "Things to do",
      dueDate: "2026-12-15",
    });
  });

  it("rejects impossible named dates", () => {
    expect(typed("Plan 31 February")).toBeNull();
    expect(typed("Plan 30 lutego")).toBeNull();
  });

  it("reads Polish times after 'o'", () => {
    expect(parse("Spotkanie jutro o 15:30")).toMatchObject({
      title: "Spotkanie",
      dueDate: "2026-12-15",
      dueTime: "15:30",
    });
    expect(parse("Spotkanie w piątek o 9.15")).toMatchObject({
      title: "Spotkanie",
      dueDate: "2026-12-18",
      dueTime: "09:15",
    });
  });
});

describe("parseDateText", () => {
  it.each([
    ["2026-12-20", "2026-12-20"],
    ["jutro", "2026-12-15"],
    ["Jutro", "2026-12-15"],
    ["next friday", "2026-12-25"],
    ["20 grudnia", "2026-12-20"],
    ["Dec 20", "2026-12-20"],
    ["w piątek", "2026-12-18"],
    ["by friday", "2026-12-18"],
  ])("%s -> %s", (text, date) => {
    expect(parseDateText(text, TODAY)).toBe(date);
  });

  it.each(["", "soon", "2026-02-30", "call friday", "friday call"])(
    "%s -> null",
    (text) => {
      expect(parseDateText(text, TODAY)).toBeNull();
    },
  );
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
    expect(r.dueDate).toBe(TODAY);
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
