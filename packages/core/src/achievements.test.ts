import {
  ACHIEVEMENTS,
  EMPTY_STATS,
  achievementById,
  achievementProgress,
  newlyUnlocked,
  streaks,
  warsawMinutes,
  type AchievementFacts,
  type CompletionFact,
} from "./achievements";

// December: Warsaw is UTC+1.
const at = (warsaw: string) => {
  const [d, t] = warsaw.split(" ");
  const [h, m] = t!.split(":").map(Number);
  const utc = new Date(`${d}T00:00:00Z`);
  utc.setUTCMinutes(h! * 60 + m! - 60);
  return utc.toISOString();
};

function done(over: Partial<CompletionFact> = {}): CompletionFact {
  return {
    taskId: "t1",
    at: at("2026-12-14 10:00"),
    actor: "user",
    createdAt: at("2026-12-14 09:00"),
    dueDate: "2026-12-14",
    projectId: "p1",
    recurring: false,
    people: 0,
    subtasks: 0,
    subtasksDone: 0,
    ...over,
  };
}

function facts(over: Partial<AchievementFacts> = {}): AchievementFacts {
  return {
    today: "2026-12-14",
    completions: [done()],
    stats: { ...EMPTY_STATS, total: 1, today: 1, projectsToday: 1 },
    stageCleared: false,
    inboxEmptied: false,
    agendaCleared: false,
    todayMinutes: [600],
    ...over,
  };
}

const ids = (f: AchievementFacts, have: string[] = []) =>
  newlyUnlocked(f, new Set(have)).map((a) => a.id);

describe("achievement catalog", () => {
  it("has unique ids, and every badge has a rule", () => {
    const all = ACHIEVEMENTS.map((a) => a.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeGreaterThanOrEqual(25);
    for (const a of ACHIEVEMENTS) expect(!!(a.goal || a.test)).toBe(true);
    expect(achievementById("night-owl")?.title).toBe("Night Owl");
  });
});

describe("newlyUnlocked", () => {
  it("unlocks First Step on the first task and never twice", () => {
    expect(ids(facts())).toEqual(["first-step"]);
    expect(ids(facts(), ["first-step"])).toEqual([]);
  });

  it("needs a completion", () => {
    expect(ids(facts({ completions: [] }))).toEqual([]);
  });

  it.each([
    ["22:00", "night-owl"],
    ["23:59", "night-owl"],
    ["01:59", "night-owl"],
    ["02:00", "early-bird"],
    ["05:59", "early-bird"],
  ])("a task done at %s is %s", (time, id) => {
    const f = facts({ completions: [done({ at: at(`2026-12-15 ${time}`) })] });
    expect(ids(f, ["first-step"])).toContain(id);
  });

  it("gives no time badge in the day", () => {
    const f = facts({ completions: [done({ at: at("2026-12-14 06:00") })] });
    expect(ids(f, ["first-step"])).toEqual([]);
    const g = facts({ completions: [done({ at: at("2026-12-14 21:59") })] });
    expect(ids(g, ["first-step"])).toEqual([]);
  });

  it("knows the secret minutes", () => {
    const f = facts({ completions: [done({ at: at("2026-12-14 13:37") })] });
    expect(ids(f, ["first-step"])).toEqual(["leet"]);
    const g = facts({ completions: [done({ at: at("2026-12-15 00:00") })] });
    expect(ids(g, ["first-step"])).toEqual(["night-owl", "midnight-oil"]);
  });

  it("counts milestones, big days and streaks from the stats", () => {
    const f = facts({
      stats: {
        ...EMPTY_STATS,
        total: 100,
        today: 20,
        bestDay: 20,
        bestStreak: 7,
        currentStreak: 7,
        projectsToday: 4,
      },
    });
    expect(ids(f)).toEqual(
      expect.arrayContaining([
        "first-step",
        "getting-going",
        "half-century",
        "centurion",
        "on-a-roll",
        "unstoppable",
        "juggler",
        "hat-trick",
        "week-warrior",
      ]),
    );
    expect(ids(f)).not.toContain("task-titan");
    expect(ids(f)).not.toContain("fortnight");
  });

  it("judges how a task was done", () => {
    const style = (c: Partial<CompletionFact>) =>
      ids(facts({ completions: [done(c)] }), ["first-step"]);
    expect(style({ createdAt: at("2026-12-14 09:56") })).toEqual([
      "speed-demon",
    ]);
    expect(style({ dueDate: "2026-12-21" })).toEqual(["ahead-of-schedule"]);
    expect(style({ dueDate: "2026-11-30" })).toEqual(["better-late"]);
    expect(style({ createdAt: at("2026-10-15 10:00") })).toEqual([
      "archaeologist",
    ]);
    expect(style({ subtasks: 3, subtasksDone: 3 })).toEqual([
      "divide-and-conquer",
    ]);
    expect(style({ subtasks: 3, subtasksDone: 2 })).toEqual([]);
    expect(style({ people: 3 })).toEqual(["team-player"]);
  });

  it("knows Saturdays and Fridays", () => {
    const sat = facts({
      today: "2026-12-19",
      completions: [done({ at: at("2026-12-19 11:00") })],
    });
    expect(ids(sat, ["first-step"])).toEqual(["weekend-warrior"]);
    const fri = facts({
      today: "2026-12-18",
      completions: [done({ at: at("2026-12-18 11:00") })],
      stats: { ...EMPTY_STATS, total: 5, today: 5, projectsToday: 1 },
    });
    expect(ids(fri, ["first-step"])).toEqual(["friday-finisher"]);
  });

  it("has a Clean Sweep for five in one go and a lunch hour", () => {
    const five = [1, 2, 3, 4, 5].map((n) => done({ taskId: `t${n}` }));
    expect(ids(facts({ completions: five }), ["first-step"])).toEqual([
      "clean-sweep",
    ]);
    const lunch = facts({
      completions: [done({ at: at("2026-12-14 12:40") })],
      todayMinutes: [12 * 60 + 5, 12 * 60 + 20, 12 * 60 + 40],
    });
    expect(ids(lunch, ["first-step"])).toEqual(["lunch-break"]);
  });

  it("passes the store's flags through", () => {
    const f = facts({
      stageCleared: true,
      inboxEmptied: true,
      agendaCleared: true,
      stats: { ...EMPTY_STATS, total: 3, today: 3, projectsToday: 1 },
    });
    expect(ids(f, ["first-step"])).toEqual([
      "all-clear",
      "stage-clear",
      "inbox-zero",
    ]);
  });
});

describe("streaks", () => {
  it("finds the current and the longest run", () => {
    const days = [
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-13",
      "2026-12-14",
    ];
    expect(streaks(days, "2026-12-14")).toEqual({ current: 2, best: 3 });
    // Today still empty: yesterday's run is alive.
    expect(streaks(days, "2026-12-15")).toEqual({ current: 2, best: 3 });
    expect(streaks(days, "2026-12-16")).toEqual({ current: 0, best: 3 });
    expect(streaks([], "2026-12-14")).toEqual({ current: 0, best: 0 });
  });
});

describe("helpers", () => {
  it("reads Warsaw minutes", () => {
    expect(warsawMinutes(at("2026-12-14 22:30"))).toBe(22 * 60 + 30);
    // Summer time: UTC+2.
    expect(warsawMinutes("2026-07-01T20:30:00.000Z")).toBe(22 * 60 + 30);
  });

  it("reports progress toward a counted badge", () => {
    const c = achievementById("centurion")!;
    expect(achievementProgress(c, { ...EMPTY_STATS, total: 42 })).toEqual({
      value: 42,
      target: 100,
    });
    expect(
      achievementProgress(achievementById("night-owl")!, EMPTY_STATS),
    ).toBe(null);
  });
});
