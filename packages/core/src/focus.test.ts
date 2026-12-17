import {
  clockText,
  focusDurationText,
  focusElapsed,
  focusEndsAt,
  focusRemaining,
  isFocusMinutes,
  shortTitle,
} from "./focus";

const T0 = Date.parse("2026-12-14T10:00:00Z");
const at = (minutes: number, seconds = 0) =>
  T0 + minutes * 60_000 + seconds * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

describe("focus timing", () => {
  const running = {
    seconds: 0,
    plannedMinutes: 25,
    resumedAt: iso(T0),
    endedAt: null,
  };

  it("counts a running session from its stretch", () => {
    expect(focusElapsed(running, at(10, 30))).toBe(630);
    expect(focusRemaining(running, at(10, 30))).toBe(25 * 60 - 630);
    expect(focusEndsAt(running)).toBe(at(25));
  });

  it("never counts past the plan", () => {
    expect(focusElapsed(running, at(90))).toBe(1500);
    expect(focusRemaining(running, at(90))).toBe(0);
  });

  it("adds a paused session's banked seconds", () => {
    const paused = { ...running, seconds: 600, resumedAt: null };
    expect(focusElapsed(paused, at(500))).toBe(600);
    expect(focusRemaining(paused, at(500))).toBe(900);
    expect(focusEndsAt(paused)).toBeNull();
    // Resumed at minute 30: ends 15 minutes later.
    const resumed = { ...paused, resumedAt: iso(at(30)) };
    expect(focusEndsAt(resumed)).toBe(at(45));
    expect(focusElapsed(resumed, at(31))).toBe(660);
  });

  it("an ended session is its seconds", () => {
    const ended = { ...running, seconds: 1200, endedAt: iso(at(20)) };
    expect(focusElapsed(ended, at(60))).toBe(1200);
    expect(focusEndsAt(ended)).toBeNull();
  });

  it("accepts whole minutes from 1 to 240", () => {
    expect(isFocusMinutes(25)).toBe(true);
    expect(isFocusMinutes(240)).toBe(true);
    expect(isFocusMinutes(0)).toBe(false);
    expect(isFocusMinutes(241)).toBe(false);
    expect(isFocusMinutes(2.5)).toBe(false);
    expect(isFocusMinutes("25")).toBe(false);
  });
});

describe("focus text", () => {
  it("says durations in minutes and hours", () => {
    expect(focusDurationText(20)).toBe("under a minute");
    expect(focusDurationText(1500)).toBe("25 min");
    expect(focusDurationText(89)).toBe("1 min");
    expect(focusDurationText(3600)).toBe("1 h");
    expect(focusDurationText(3900)).toBe("1 h 5 min");
  });

  it("shows a countdown", () => {
    expect(clockText(0)).toBe("0:00");
    expect(clockText(5)).toBe("0:05");
    expect(clockText(1122)).toBe("18:42");
    expect(clockText(3723)).toBe("1:02:03");
  });

  it("cuts a long title near a word", () => {
    expect(shortTitle("Short one")).toBe("Short one");
    expect(shortTitle("Write the release notes for beta")).toBe(
      "Write the release…",
    );
    expect(shortTitle("Supercalifragilisticexpialidocious")).toBe(
      "Supercalifragilisti…",
    );
    expect(shortTitle("  many   spaces  here ")).toBe("many spaces here");
  });
});
