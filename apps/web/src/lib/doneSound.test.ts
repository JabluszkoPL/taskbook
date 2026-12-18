/**
 * Which done sound plays, and whether one plays at all. The audio layer is
 * spied on: jsdom has no Web Audio (lib/celebrationSound.test.ts covers the
 * sounds themselves against a fake context).
 */
import type { MockInstance } from "vitest";
import { DONE_SOUNDS, type DoneSound } from "./celebrationSound";
import { doneSound, pickDoneSound } from "./doneSound";

describe("pickDoneSound", () => {
  it("never picks the last one again, whatever the dice say", () => {
    for (const last of [null, ...DONE_SOUNDS])
      for (const roll of [0, 0.2, 0.25, 0.5, 0.75, 0.999999])
        expect(pickDoneSound(last, () => roll)).not.toBe(last);
  });

  it("can reach every other sound, evenly", () => {
    const last: DoneSound = "pluck";
    const picks = [0, 0.25, 0.5, 0.75].map((roll) =>
      pickDoneSound(last, () => roll),
    );
    expect(new Set(picks)).toEqual(
      new Set(DONE_SOUNDS.filter((s) => s !== last)),
    );
  });

  it("picks from all five before anything has played", () => {
    const picks = [0, 0.2, 0.4, 0.6, 0.8].map((roll) =>
      pickDoneSound(null, () => roll),
    );
    expect(picks).toEqual([...DONE_SOUNDS]);
  });

  it("keeps a roll of 1 or below 0 inside the list", () => {
    expect(DONE_SOUNDS).toContain(pickDoneSound("bell", () => 1));
    expect(DONE_SOUNDS).toContain(pickDoneSound("bell", () => -0.1));
  });
});

describe("doneSound", () => {
  let play: MockInstance<typeof doneSound.play>;
  beforeEach(() => {
    play = vi.spyOn(doneSound, "play").mockImplementation(() => {});
  });
  afterEach(() => play.mockRestore());

  it("is silent until the setting says on, and again once it says off", () => {
    doneSound.completed();
    expect(play).not.toHaveBeenCalled();
    doneSound.configure(true);
    doneSound.completed();
    expect(play).toHaveBeenCalledTimes(1);
    doneSound.configure(false);
    doneSound.completed();
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("never plays the same sound twice in a row", () => {
    doneSound.configure(true);
    for (let i = 0; i < 200; i++) doneSound.completed();
    const names = play.mock.calls.map(([name]) => name);
    expect(names).toHaveLength(200);
    names.slice(1).forEach((name, i) => expect(name).not.toBe(names[i]));
    // Random enough to use them all.
    expect(new Set(names)).toEqual(new Set(DONE_SOUNDS));
  });

  it("previews one whatever the setting, keeping the no-repeat rule", () => {
    doneSound.preview();
    doneSound.configure(true);
    doneSound.completed();
    expect(play).toHaveBeenCalledTimes(2);
    expect(play.mock.calls[1]![0]).not.toBe(play.mock.calls[0]![0]);
  });
});
