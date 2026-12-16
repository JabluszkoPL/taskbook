/**
 * Achievements: badges the user unlocks by finishing tasks in certain ways
 * (late at night, many in a day, several days in a row, ...).
 *
 * This file holds the catalog and the rules, pure. The store gathers the
 * facts when a change marks tasks done (see store/achievements.ts), asks
 * {@link newlyUnlocked} which badges they earn, and keeps the unlocks
 * forever. A task counts once: the first time it is marked done by the user
 * or an AI assistant. Times of day are Europe/Warsaw.
 */
import { diffDays, isoWeekday, warsawParts } from "./dates";
import type { Actor, ID, Instant, IsoDate } from "./types";

/** One task marked done for the first time, in the change being judged. */
export interface CompletionFact {
  taskId: ID;
  /** When it was marked done. */
  at: Instant;
  actor: Actor;
  createdAt: Instant;
  dueDate: IsoDate;
  projectId: ID;
  recurring: boolean;
  /** People on the task. */
  people: number;
  /** Its subtasks, and how many of them are done after the change. */
  subtasks: number;
  subtasksDone: number;
}

/** Counted over every task ever completed (the store's completion log). */
export interface AchievementStats {
  total: number;
  /** Tasks done today (Europe/Warsaw). */
  today: number;
  /** Different projects with a task done today. */
  projectsToday: number;
  /** Days in a row, up to today, with at least one task done. */
  currentStreak: number;
  bestStreak: number;
  /** The most tasks done in one day. */
  bestDay: number;
  /** Completions of repeating tasks. */
  recurring: number;
  /** Tasks an AI assistant marked done over MCP. */
  byAssistant: number;
}

export const EMPTY_STATS: AchievementStats = {
  total: 0,
  today: 0,
  projectsToday: 0,
  currentStreak: 0,
  bestStreak: 0,
  bestDay: 0,
  recurring: 0,
  byAssistant: 0,
};

export interface AchievementFacts {
  today: IsoDate;
  /** Tasks this change marked done for the first time. */
  completions: CompletionFact[];
  /** After the change. */
  stats: AchievementStats;
  /** A stage of at least {@link STAGE_CLEAR_MIN} tasks has none open now. */
  stageCleared: boolean;
  /** The change closed the Inbox's last open task. */
  inboxEmptied: boolean;
  /** Nothing open is due today or earlier, and today saw some work. */
  agendaCleared: boolean;
  /** Warsaw minutes of the day of every task done today, this change's too. */
  todayMinutes: number[];
}

export type AchievementCategory =
  "time" | "milestones" | "daily" | "streaks" | "craft";

export const ACHIEVEMENT_CATEGORIES: readonly {
  id: AchievementCategory;
  label: string;
}[] = [
  { id: "milestones", label: "Milestones" },
  { id: "daily", label: "Big days" },
  { id: "streaks", label: "Streaks" },
  { id: "time", label: "Around the clock" },
  { id: "craft", label: "Style points" },
];

/** A stat that measures progress toward a counted badge. */
export type ProgressStat = Exclude<keyof AchievementStats, "currentStreak">;

export interface AchievementDef {
  id: string;
  title: string;
  /** What to do, said to the user ("Complete a task after 22:00."). */
  description: string;
  emoji: string;
  category: AchievementCategory;
  /** Shown as "???" until unlocked. */
  secret?: boolean;
  /** Counted badges: the stat and the number to reach (shown as progress). */
  goal?: { stat: ProgressStat; target: number };
  /** Rules for badges that are not a plain count. */
  test?: (f: AchievementFacts) => boolean;
}

export interface AchievementUnlock {
  id: string;
  unlockedAt: Instant;
  /** The task whose completion earned it, when one did. */
  taskId: ID | null;
}

/** Minutes after Warsaw midnight, 0 to 1439. */
export function warsawMinutes(at: Instant): number {
  const [h, m] = warsawParts(new Date(at)).time.split(":").map(Number);
  return h! * 60 + m!;
}

function doneDay(c: CompletionFact): IsoDate {
  return warsawParts(new Date(c.at)).date;
}

function createdDay(c: CompletionFact): IsoDate {
  return warsawParts(new Date(c.createdAt)).date;
}

const any =
  (pred: (c: CompletionFact) => boolean) =>
  (f: AchievementFacts): boolean =>
    f.completions.some(pred);

/** In [from, to) minutes of the day; wraps past midnight when from > to. */
const between = (from: number, to: number) => (c: CompletionFact) => {
  const m = warsawMinutes(c.at);
  return from <= to ? m >= from && m < to : m >= from || m < to;
};

const H = 60;
export const NIGHT_OWL_FROM = 22 * H;
export const NIGHT_OWL_TO = 2 * H;
export const EARLY_BIRD_TO = 6 * H;
export const STAGE_CLEAR_MIN = 5;
export const SPEED_DEMON_MS = 5 * 60_000;

const count = (
  id: string,
  title: string,
  description: string,
  emoji: string,
  category: AchievementCategory,
  stat: ProgressStat,
  target: number,
): AchievementDef => ({
  id,
  title,
  description,
  emoji,
  category,
  goal: { stat, target },
});

/** Every badge, in the order the Achievements page shows them. */
export const ACHIEVEMENTS: readonly AchievementDef[] = [
  // Milestones: tasks done, ever.
  count(
    "first-step",
    "First Step",
    "Complete your first task.",
    "🌱",
    "milestones",
    "total",
    1,
  ),
  count(
    "getting-going",
    "Getting Going",
    "Complete 10 tasks.",
    "🚶",
    "milestones",
    "total",
    10,
  ),
  count(
    "half-century",
    "Half Century",
    "Complete 50 tasks.",
    "🎯",
    "milestones",
    "total",
    50,
  ),
  count(
    "centurion",
    "Centurion",
    "Complete 100 tasks.",
    "💯",
    "milestones",
    "total",
    100,
  ),
  count(
    "task-titan",
    "Task Titan",
    "Complete 500 tasks.",
    "🏛️",
    "milestones",
    "total",
    500,
  ),
  count(
    "legend",
    "Legend",
    "Complete 1,000 tasks.",
    "👑",
    "milestones",
    "total",
    1000,
  ),

  // Big days.
  count(
    "on-a-roll",
    "On a Roll",
    "Complete 10 tasks in one day.",
    "🔥",
    "daily",
    "bestDay",
    10,
  ),
  count(
    "unstoppable",
    "Unstoppable",
    "Complete 20 tasks in one day.",
    "⚡",
    "daily",
    "bestDay",
    20,
  ),
  {
    id: "juggler",
    title: "Juggler",
    description: "Complete tasks in 4 different projects in one day.",
    emoji: "🤹",
    category: "daily",
    goal: { stat: "projectsToday", target: 4 },
  },
  {
    id: "clean-sweep",
    title: "Clean Sweep",
    description: "Mark 5 or more tasks done in one go.",
    emoji: "🧹",
    category: "daily",
    test: (f) => f.completions.length >= 5,
  },
  {
    id: "all-clear",
    title: "All Clear",
    description:
      "Finish everything due today and before (at least 3 done today).",
    emoji: "☀️",
    category: "daily",
    test: (f) => f.agendaCleared && f.stats.today >= 3,
  },
  {
    id: "friday-finisher",
    title: "Friday Finisher",
    description: "Complete 5 tasks on a Friday.",
    emoji: "🍻",
    category: "daily",
    test: (f) =>
      isoWeekday(f.today) === 5 &&
      f.stats.today >= 5 &&
      f.completions.some((c) => doneDay(c) === f.today),
  },

  // Streaks: days in a row with something done.
  count(
    "hat-trick",
    "Hat Trick",
    "Complete tasks 3 days in a row.",
    "🎩",
    "streaks",
    "bestStreak",
    3,
  ),
  count(
    "week-warrior",
    "Week Warrior",
    "Complete tasks 7 days in a row.",
    "📅",
    "streaks",
    "bestStreak",
    7,
  ),
  count(
    "fortnight",
    "Fortnight Force",
    "Complete tasks 14 days in a row.",
    "🛡️",
    "streaks",
    "bestStreak",
    14,
  ),
  count(
    "unbreakable",
    "Unbreakable",
    "Complete tasks 30 days in a row.",
    "💎",
    "streaks",
    "bestStreak",
    30,
  ),

  // Around the clock (Europe/Warsaw).
  {
    id: "night-owl",
    title: "Night Owl",
    description: "Complete a task between 22:00 and 02:00.",
    emoji: "🦉",
    category: "time",
    test: any(between(NIGHT_OWL_FROM, NIGHT_OWL_TO)),
  },
  {
    id: "early-bird",
    title: "Early Bird",
    description: "Complete a task between 02:00 and 06:00.",
    emoji: "🐦",
    category: "time",
    test: any(between(NIGHT_OWL_TO, EARLY_BIRD_TO)),
  },
  {
    id: "weekend-warrior",
    title: "Weekend Warrior",
    description: "Complete a task on a Saturday or Sunday.",
    emoji: "⚔️",
    category: "time",
    test: any((c) => isoWeekday(doneDay(c)) >= 6),
  },
  {
    id: "lunch-break",
    title: "Lunch Break Hero",
    description: "Complete 3 tasks between 12:00 and 13:00 in one day.",
    emoji: "🥪",
    category: "time",
    test: (f) => {
      const lunch = (m: number) => m >= 12 * H && m < 13 * H;
      return (
        f.todayMinutes.filter(lunch).length >= 3 &&
        f.completions.some(
          (c) => doneDay(c) === f.today && lunch(warsawMinutes(c.at)),
        )
      );
    },
  },
  {
    id: "midnight-oil",
    title: "Midnight Oil",
    description: "Complete a task at exactly 00:00.",
    emoji: "🕯️",
    category: "time",
    secret: true,
    test: any((c) => warsawMinutes(c.at) === 0),
  },
  {
    id: "leet",
    title: "Leet",
    description: "Complete a task at 13:37.",
    emoji: "👾",
    category: "time",
    secret: true,
    test: any((c) => warsawMinutes(c.at) === 13 * H + 37),
  },

  // Style points: how a task got done.
  {
    id: "speed-demon",
    title: "Speed Demon",
    description: "Complete a task within 5 minutes of adding it.",
    emoji: "🏎️",
    category: "craft",
    test: any((c) => {
      const ms = Date.parse(c.at) - Date.parse(c.createdAt);
      return ms >= 0 && ms <= SPEED_DEMON_MS;
    }),
  },
  {
    id: "ahead-of-schedule",
    title: "Ahead of Schedule",
    description: "Complete a task a week or more before it is due.",
    emoji: "⏩",
    category: "craft",
    test: any((c) => diffDays(doneDay(c), c.dueDate) >= 7),
  },
  {
    id: "better-late",
    title: "Better Late Than Never",
    description: "Complete a task two weeks or more past its due date.",
    emoji: "🐢",
    category: "craft",
    test: any((c) => diffDays(c.dueDate, doneDay(c)) >= 14),
  },
  {
    id: "archaeologist",
    title: "Archaeologist",
    description: "Complete a task added 60 or more days ago.",
    emoji: "🦴",
    category: "craft",
    test: any((c) => diffDays(createdDay(c), doneDay(c)) >= 60),
  },
  {
    id: "divide-and-conquer",
    title: "Divide and Conquer",
    description: "Complete a task with 3 or more subtasks, all of them done.",
    emoji: "🧩",
    category: "craft",
    test: any((c) => c.subtasks >= 3 && c.subtasksDone === c.subtasks),
  },
  {
    id: "team-player",
    title: "Team Player",
    description: "Complete a task with 3 or more people on it.",
    emoji: "🤝",
    category: "craft",
    test: any((c) => c.people >= 3),
  },
  {
    id: "stage-clear",
    title: "Stage Clear",
    description: `Close the last open task of a stage with ${STAGE_CLEAR_MIN} or more tasks.`,
    emoji: "🏁",
    category: "craft",
    test: (f) => f.stageCleared,
  },
  {
    id: "inbox-zero",
    title: "Inbox Zero",
    description:
      "Empty the Inbox by completing its last open task (at least 3 done today).",
    emoji: "📭",
    category: "craft",
    test: (f) => f.inboxEmptied && f.stats.today >= 3,
  },
  count(
    "creature-of-habit",
    "Creature of Habit",
    "Complete repeating tasks 25 times.",
    "🔁",
    "craft",
    "recurring",
    25,
  ),
  {
    id: "robot-sidekick",
    title: "Robot Sidekick",
    description: "Have your AI assistant complete a task for you.",
    emoji: "🤖",
    category: "craft",
    goal: { stat: "byAssistant", target: 1 },
  },
];

const BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));

export function achievementById(id: string): AchievementDef | undefined {
  return BY_ID.get(id);
}

/** Whether the facts meet the badge's rule. */
export function meets(def: AchievementDef, f: AchievementFacts): boolean {
  if (def.goal && f.stats[def.goal.stat] < def.goal.target) return false;
  if (def.test && !def.test(f)) return false;
  return !!(def.goal || def.test);
}

/**
 * The badges these facts earn that are not unlocked yet, in catalog order.
 * Nothing without a completion: badges are earned by finishing tasks.
 */
export function newlyUnlocked(
  f: AchievementFacts,
  unlocked: ReadonlySet<string>,
): AchievementDef[] {
  if (f.completions.length === 0) return [];
  return ACHIEVEMENTS.filter((a) => !unlocked.has(a.id) && meets(a, f));
}

/**
 * Days in a row ending at `today` (or yesterday, while today is still
 * empty: a streak is not lost until the day is over) and the longest run.
 * `days` are distinct dates with at least one task done, in any order.
 */
export function streaks(
  days: readonly IsoDate[],
  today: IsoDate,
): { current: number; best: number } {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let prev: IsoDate | null = null;
  for (const d of sorted) {
    run = prev !== null && diffDays(prev, d) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  const last = sorted[sorted.length - 1];
  const current =
    last !== undefined &&
    diffDays(last, today) <= 1 &&
    diffDays(last, today) >= 0
      ? run
      : 0;
  return { current, best };
}

/** Progress toward a counted badge, 0 to 1 (null for rule-only ones). */
export function achievementProgress(
  def: AchievementDef,
  stats: AchievementStats,
): { value: number; target: number } | null {
  if (!def.goal) return null;
  return {
    value: Math.min(stats[def.goal.stat], def.goal.target),
    target: def.goal.target,
  };
}
