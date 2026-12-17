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
      "Reply https://acme.slack.com/archives/C0C1SBQSPC4/p1796813696961559 see https://example.atlassian.net/browse/QA-1 tomorrow",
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

describe("quick add: repeats", () => {
  const W = (...weekdays: number[]) => ({ kind: "weekly", weekdays });
  const N = (n: number) => ({ kind: "every_n_days", n });
  const M = (day: number, months?: number) =>
    months ? { kind: "monthly", day, months } : { kind: "monthly", day };
  const DAILY = { kind: "daily" };

  // Today is Monday 2026-12-14; no date typed, so the first occurrence is
  // the first day the rule falls on from today.
  it.each([
    ["every day", DAILY, TODAY],
    ["daily", DAILY, TODAY],
    ["each day", DAILY, TODAY],
    ["every weekday", W(1, 2, 3, 4, 5), TODAY],
    ["every workday", W(1, 2, 3, 4, 5), TODAY],
    ["every working day", W(1, 2, 3, 4, 5), TODAY],
    ["every monday", W(1), TODAY],
    ["every tue and fri", W(2, 5), "2026-12-15"],
    ["every mon and thu", W(1, 4), TODAY],
    ["every mon, wed, fri", W(1, 3, 5), TODAY],
    ["every wed, fri and sun", W(3, 5, 7), "2026-12-16"],
    ["every thursdays", W(4), "2026-12-17"],
    ["weekly on fri", W(5), "2026-12-18"],
    ["weekly", W(1), TODAY],
    ["every week", W(1), TODAY],
    ["every 2 weeks", N(14), TODAY],
    ["every two weeks", N(14), TODAY],
    ["every other week", N(14), TODAY],
    ["biweekly", N(14), TODAY],
    ["fortnightly", N(14), TODAY],
    ["every 3 days", N(3), TODAY],
    ["every other day", N(2), TODAY],
    ["every 1 day", DAILY, TODAY],
    ["monthly", M(14), TODAY],
    ["every month", M(14), TODAY],
    ["every month on the 5th", M(5), "2027-01-05"],
    ["every month on day 20", M(20), "2026-12-20"],
    ["monthly on the 1st", M(1), "2027-01-01"],
    ["monthly on the 14th", M(14), TODAY],
    ["every 3 months", M(14, 3), TODAY],
    ["every 2 months on the 31st", M(31, 2), "2026-12-31"],
    ["every quarter", M(14, 3), TODAY],
    ["quarterly", M(14, 3), TODAY],
    ["codziennie", DAILY, TODAY],
    ["co dzień", DAILY, TODAY],
    ["co dzien", DAILY, TODAY],
    ["każdego dnia", DAILY, TODAY],
    ["w dni robocze", W(1, 2, 3, 4, 5), TODAY],
    ["co poniedziałek", W(1), TODAY],
    ["w każdy poniedziałek", W(1), TODAY],
    ["w każdą środę", W(3), "2026-12-16"],
    ["co piątek", W(5), "2026-12-18"],
    ["co pon i czw", W(1, 4), TODAY],
    ["co wt, pt", W(2, 5), "2026-12-15"],
    ["co tydzień", W(1), TODAY],
    ["co tydzień w piątek", W(5), "2026-12-18"],
    ["co 2 tygodnie", N(14), TODAY],
    ["co dwa tygodnie", N(14), TODAY],
    ["co drugi tydzień", N(14), TODAY],
    ["co 3 dni", N(3), TODAY],
    ["co drugi dzień", N(2), TODAY],
    ["co miesiąc", M(14), TODAY],
    ["co miesiąc dnia 10", M(10), "2027-01-10"],
    ["co 3 miesiące", M(14, 3), TODAY],
    ["co kwartał", M(14, 3), TODAY],
  ])("%s", (phrase, rule, due) => {
    const r = parse(`Water plants ${phrase}`);
    expect(r.title).toBe("Water plants");
    expect(r.recurrence).toEqual(rule);
    expect(r.dueDate).toBe(due);
  });

  const NW = (nth: number, weekday: number, months?: number) =>
    months
      ? { kind: "monthly_weekday", weekday, nth, months }
      : { kind: "monthly_weekday", weekday, nth };
  const LD = (months?: number) =>
    months
      ? { kind: "monthly_last_day", months }
      : { kind: "monthly_last_day" };
  const AD = (n: number, unit: string) => ({ kind: "after_done", n, unit });

  // Richer repeats. December 2026: Tuesdays 1, 8...; Fridays ...18, 25;
  // January 2027 starts on a Friday.
  it.each([
    ["every 2nd tuesday", NW(2, 2), "2027-01-12"],
    ["every second tuesday of the month", NW(2, 2), "2027-01-12"],
    ["second tuesday of every month", NW(2, 2), "2027-01-12"],
    ["every 2nd tue", NW(2, 2), "2027-01-12"],
    ["every first monday of the month", NW(1, 1), "2027-01-04"],
    ["every 2nd monday", NW(2, 1), TODAY],
    ["every third wednesday", NW(3, 3), "2026-12-16"],
    ["every 4th monday of every month", NW(4, 1), "2026-12-28"],
    ["every last friday", NW(-1, 5), "2026-12-25"],
    ["every last fri of the month", NW(-1, 5), "2026-12-25"],
    ["last friday of every month", NW(-1, 5), "2026-12-25"],
    ["the last friday of each month", NW(-1, 5), "2026-12-25"],
    ["first monday of every quarter", NW(1, 1, 3), "2027-01-04"],
    ["last sunday of every 2 months", NW(-1, 7, 2), "2026-12-27"],
    ["every 3 months on the last friday", NW(-1, 5, 3), "2026-12-25"],
    ["every other month on the 2nd monday", NW(2, 1, 2), TODAY],
    ["every quarter on the first monday", NW(1, 1, 3), "2027-01-04"],
    ["monthly on the 3rd wednesday", NW(3, 3), "2026-12-16"],
    ["every month on the last thursday", NW(-1, 4), "2026-12-31"],
    ["every month on the last day", LD(), "2026-12-31"],
    ["monthly on the last day", LD(), "2026-12-31"],
    ["end of every month", LD(), "2026-12-31"],
    ["last day of every month", LD(), "2026-12-31"],
    ["the last day of each quarter", LD(3), "2026-12-31"],
    ["every last day of the month", LD(), "2026-12-31"],
    ["every 3 months on the last day", LD(3), "2026-12-31"],
    ["every 2 weeks after done", AD(2, "week"), TODAY],
    ["every 3 days after completion", AD(3, "day"), TODAY],
    ["every month after done", AD(1, "month"), TODAY],
    ["every other week from completion", AD(2, "week"), TODAY],
    ["every day after it's done", AD(1, "day"), TODAY],
    ["every quarter after completing it", AD(3, "month"), TODAY],
    ["every week after done", AD(1, "week"), TODAY],
    ["weekly after done", AD(1, "week"), TODAY],
    ["w każdy drugi wtorek miesiąca", NW(2, 2), "2027-01-12"],
    ["co drugi wtorek miesiąca", NW(2, 2), "2027-01-12"],
    ["w każdą pierwszą środę miesiąca", NW(1, 3), "2027-01-06"],
    ["co ostatni piątek miesiąca", NW(-1, 5), "2026-12-25"],
    ["co ostatni piątek każdego miesiąca", NW(-1, 5), "2026-12-25"],
    ["ostatni piątek każdego miesiąca", NW(-1, 5), "2026-12-25"],
    ["w ostatnią niedzielę każdego miesiąca", NW(-1, 7), "2026-12-27"],
    ["co miesiąc w ostatni piątek", NW(-1, 5), "2026-12-25"],
    ["co kwartał w pierwszy poniedziałek", NW(1, 1, 3), "2027-01-04"],
    ["ostatniego dnia miesiąca", LD(), "2026-12-31"],
    ["ostatniego dnia każdego miesiąca", LD(), "2026-12-31"],
    ["w ostatni dzień miesiąca", LD(), "2026-12-31"],
    ["co miesiąc ostatniego dnia", LD(), "2026-12-31"],
    ["co 3 miesiące ostatniego dnia", LD(3), "2026-12-31"],
    ["na koniec każdego miesiąca", LD(), "2026-12-31"],
    ["co 2 tygodnie od wykonania", AD(2, "week"), TODAY],
    ["co 3 dni po wykonaniu", AD(3, "day"), TODAY],
    ["co miesiąc od wykonania", AD(1, "month"), TODAY],
    ["codziennie po wykonaniu", AD(1, "day"), TODAY],
    ["co tydzień od ostatniego wykonania", AD(1, "week"), TODAY],
  ])("%s", (phrase, rule, due) => {
    const r = parse(`Water plants ${phrase}`);
    expect(r.title).toBe("Water plants");
    expect(r.recurrence).toEqual(rule);
    expect(r.dueDate).toBe(due);
  });

  it("describes the richer repeats in words", () => {
    const label = (line: string) =>
      parse(line).tokens.find((t) => t.kind === "repeat")?.label;
    expect(label("Pay every last friday")).toBe("Every last Fri");
    expect(label("Sync every 2nd tuesday")).toBe("Every 2nd Tue");
    expect(label("Invoice end of every month")).toBe("Last day of month");
    expect(label("Haircut every 2 weeks after done")).toBe(
      "Every 2 weeks after done",
    );
    expect(label("Review every 3 months on the last friday")).toBe(
      "Every 3 months on the last Fri",
    );
  });

  it("keeps a typed date as the first occurrence of a richer repeat", () => {
    const r = parse("Pay every last friday 2027-01-08");
    expect(r.dueDate).toBe("2027-01-08");
    expect(r.recurrence).toEqual(NW(-1, 5));
    const after = parse("Haircut every 3 weeks after done tomorrow");
    expect(after.title).toBe("Haircut");
    expect(after.dueDate).toBe("2026-12-15");
    expect(after.recurrence).toEqual(AD(3, "week"));
  });

  it("leaves a deadline on the last day of the month a date, not a repeat", () => {
    expect(parse("Zapłać do ostatniego dnia miesiąca").recurrence).toBeNull();
    const ref = parse("Raport z ostatniego dnia miesiąca");
    expect(ref.recurrence).toBeNull();
    expect(ref.title).toBe("Raport z ostatniego dnia miesiąca");
    // "after done" only follows a days, weeks or months rule.
    const r = parse("Gym every monday after done");
    expect(r.recurrence).toEqual(W(1));
    expect(r.title).toBe("Gym after done");
  });

  it("reads after done only where the phrase ends", () => {
    // The words go on: a plain rule, the rest stays in the title.
    for (const [line, rule, title] of [
      [
        "Stretch every day after finishing work",
        DAILY,
        "Stretch after finishing work",
      ],
      [
        "Review every week after completing the sprint",
        W(1),
        "Review after completing the sprint",
      ],
      [
        "Sprzątanie co tydzień po zrobieniu zakupów",
        W(1),
        "Sprzątanie po zrobieniu zakupów",
      ],
      [
        "Retro every 2 weeks after completion of the sprint",
        N(14),
        "Retro after completion of the sprint",
      ],
    ] as const) {
      const r = parse(line);
      expect(r.recurrence).toEqual(rule);
      expect(r.title).toBe(title);
    }
    const adjective = parse("Check logs daily after done reviewing");
    expect(adjective.recurrence).toBeNull();
    expect(adjective.title).toBe("Check logs daily after done reviewing");
    // At the end, before punctuation, a mention or a date it counts.
    expect(parse("Stretch every day after finishing").recurrence).toEqual(
      AD(1, "day"),
    );
    expect(parse("Mop co tydzień po zrobieniu @jess").recurrence).toEqual(
      AD(1, "week"),
    );
    const dated = parse("Mow every 10 days after done on friday");
    expect(dated.recurrence).toEqual(AD(10, "day"));
    expect(dated.dueDate).toBe("2026-12-18");
    expect(dated.title).toBe("Mow");
  });

  it("leaves look-alike titles alone", () => {
    for (const line of [
      "Prepare second tuesday report",
      "End of month review",
      "Plan after done items",
    ]) {
      expect(parse(line).recurrence).toBeNull();
    }
    // "every second tuesday" means every other one: not the monthly rule.
    expect(parse("Gym every second tuesday").recurrence).toBeNull();
    const end = parse("Plan the end of each quarter");
    expect(end.recurrence).toEqual(LD(3));
    expect(end.title).toBe("Plan");
  });

  it("ignores case and Polish diacritics", () => {
    expect(parse("Gym EVERY MONDAY").recurrence).toEqual(W(1));
    expect(parse("Rent EVERY LAST FRIDAY").recurrence).toEqual(NW(-1, 5));
    expect(parse("Czynsz CO OSTATNI PIATEK MIESIACA").recurrence).toEqual(
      NW(-1, 5),
    );
    expect(parse("Siłownia Co Poniedzialek").recurrence).toEqual(W(1));
    expect(parse("Siłownia W KAŻDY PIĄTEK").recurrence).toEqual(W(5));
    expect(parse("Raport CO KWARTAL").recurrence).toEqual(M(14, 3));
  });

  it("shows the rule as a token, in words", () => {
    const r = parse("Gym every mon and thu 7:00");
    expect(r.tokens).toContainEqual({
      kind: "repeat",
      text: "every mon and thu",
      label: "Weekly on Mon, Thu",
    });
    // The date came from the rule, not the line: it is implied.
    expect(r.tokens).toContainEqual({ kind: "date", text: "", label: TODAY });
    expect(r.dueTime).toBe("07:00");
    expect(parse("Pay rent monthly").tokens).toContainEqual({
      kind: "repeat",
      text: "monthly",
      label: "Monthly on day 14",
    });
  });

  it("starts on the date typed, which anchors a rule without a day", () => {
    const weekly = parse("Sync weekly friday");
    expect(weekly.title).toBe("Sync");
    expect(weekly.dueDate).toBe("2026-12-18");
    expect(weekly.recurrence).toEqual(W(5));
    expect(parse("Report every month 20.12").recurrence).toEqual(M(20));
    expect(parse("Report co kwartał 20 grudnia").recurrence).toEqual(M(20, 3));
    expect(parse("Sync every 2 weeks on wed").dueDate).toBe("2026-12-16");
    // A rule with its own days keeps them; the date is still the first one.
    const gym = parse("Gym every monday tomorrow");
    expect(gym.recurrence).toEqual(W(1));
    expect(gym.dueDate).toBe("2026-12-15");
  });

  it("starts on the next day the rule falls on from today", () => {
    const wednesday = { today: "2026-12-16" };
    expect(parse("Gym every monday", wednesday).dueDate).toBe("2026-12-21");
    expect(parse("Gym co poniedziałek", wednesday).dueDate).toBe("2026-12-21");
    expect(parse("Standup daily", wednesday).dueDate).toBe("2026-12-16");
    expect(parse("Rent monthly on the 5th", wednesday).dueDate).toBe(
      "2027-01-05",
    );
    expect(parse("Review every weekday", { today: "2026-12-19" }).dueDate).toBe(
      "2026-12-21",
    );
  });

  it("starts tomorrow when a time alone has already passed today", () => {
    const late = { nowTime: "10:00" };
    expect(parse("Standup daily 9:00", late).dueDate).toBe("2026-12-15");
    expect(parse("Standup daily 11:00", late).dueDate).toBe(TODAY);
    expect(parse("Gym every monday 8:00", late).dueDate).toBe("2026-12-21");
  });

  it("does not read a repeat's weekday as a date too", () => {
    const r = parse("Every Monday standup with @jess 15:00");
    expect(r.title).toBe("standup with @jess");
    expect(r.recurrence).toEqual(W(1));
    expect(typed("Gym every mon")).toBeNull();
    expect(typed("Siłownia co pon i czw")).toBeNull();
  });

  it("keeps a plain Polish weekday a date", () => {
    const r = parse("Zadzwonić do banku w piątek");
    expect(r.recurrence).toBeNull();
    expect(r.dueDate).toBe("2026-12-18");
    expect(r.title).toBe("Zadzwonić do banku");
  });

  it("reads the adjectives only at the end or right before the date", () => {
    expect(parse("Prepare daily report").recurrence).toBeNull();
    expect(parse("Prepare daily report").title).toBe("Prepare daily report");
    expect(parse("Weekly sync").recurrence).toBeNull();
    expect(parse("Monthly report tomorrow").title).toBe("Monthly report");
    const standup = parse("Standup daily 9:30 @jess");
    expect(standup.recurrence).toEqual(DAILY);
    expect(standup.title).toBe("Standup @jess");
    const rent = parse("Pay monthly on the 1st rent");
    expect(rent.recurrence).toEqual(M(1));
    expect(rent.title).toBe("Pay rent");
  });

  it("leaves impossible or partial phrases in the title", () => {
    for (const line of [
      "Check every 0 days",
      "Check every 60 weeks",
      "Check every 13 months",
      "Read every day's log",
      "Zapytaj co z raportem",
    ]) {
      expect(parse(line).recurrence).toBeNull();
      expect(parse(line).title).toBe(line);
    }
  });

  it("never reads a mention as a repeat", () => {
    const r = parse("Ping @daily");
    expect(r.recurrence).toBeNull();
    expect(r.title).toBe("Ping @daily");
  });

  it("has no repeat when none is typed", () => {
    expect(parse("Call vendor tomorrow").recurrence).toBeNull();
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

describe("quick add: star", () => {
  it("reads a standalone ! as starred and drops it from the title", () => {
    const r = parse("Fix crash ! tomorrow");
    expect(r.starred).toBe(true);
    expect(r.title).toBe("Fix crash");
    expect(r.dueDate).toBe("2026-12-15");
    expect(r.tokens).toContainEqual({
      kind: "star",
      text: "!",
      label: "Starred",
    });
  });

  it.each(["! Fix crash", "Fix crash !", "Fix ! crash #alpha"])(
    "reads ! at any position: %s",
    (line) => {
      const r = parse(line);
      expect(r.starred).toBe(true);
      expect(r.title).toBe("Fix crash");
    },
  );

  it.each([
    "Wow! It works",
    "Fix !important flag",
    "Ship it!!",
    "Read https://example.com/a!b now",
    "Ping @jess!",
    "Use !! for emphasis",
  ])("leaves a ! inside words, URLs or a !! alone: %s", (line) => {
    const r = parse(line);
    expect(r.starred).toBe(false);
    expect(r.tokens.some((t) => t.kind === "star")).toBe(false);
  });

  it.each([
    "Check https://example.com!",
    "See https://example.com/x?a=1! tomorrow",
    "Read https://example.com/a! now",
  ])("leaves a ! glued to a URL alone: %s", (line) => {
    const r = parse(line);
    expect(r.starred).toBe(false);
    expect(r.tokens.some((t) => t.kind === "star")).toBe(false);
    expect(r.attachments).toHaveLength(1);
  });

  it("stars with a standalone ! next to a URL, keeping the link", () => {
    const r = parse("Read https://example.com/a ! now");
    expect(r.starred).toBe(true);
    expect(r.attachments.map((a) => a.url)).toEqual(["https://example.com/a"]);
    expect(r.title).toBe("Read now");
  });

  it("keeps a later standalone ! in the title (the first wins)", () => {
    const r = parse("Fix ! now !");
    expect(r.starred).toBe(true);
    expect(r.title).toBe("Fix now !");
  });

  it("is not starred without one", () => {
    expect(parse("Plain task").starred).toBe(false);
  });
});
