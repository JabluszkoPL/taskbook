import { CELEBRATION_VARIANTS } from "../../../lib/celebrate";
import { MAX_DT_MS, mix, PARTICLE_CAP, withAlpha } from "../engine";
import {
  makeEnv,
  makeFakeContext,
  TEST_PALETTE,
  type FakeCall,
} from "../fakeContext";
import { cannons } from "./cannons";
import { SCENES } from "./index";
import { loot } from "./loot";
import { placePops, stage, type PopSpot } from "./stage";

const WINDOWS = [
  { w: 1280, h: 800 },
  { w: 420, h: 640 },
  // A large screen, an ultrawide one and a wide, low window.
  { w: 2560, h: 1400 },
  { w: 3440, h: 1400 },
  { w: 1920, h: 540 },
];
const STEPS_MS = [16, MAX_DT_MS];

/** Play a whole scene the way the engine does, at a fixed frame rate. */
function play(
  variant: keyof typeof SCENES,
  w: number,
  h: number,
  step: number,
) {
  const scene = SCENES[variant];
  const env = makeEnv(w, h, 42);
  const fake = makeFakeContext();
  const run = scene.start(env);
  let peak = 0;
  let frames = 0;
  for (let t = 0; t < scene.durationMs; t += step) {
    run.frame(fake.ctx, t, t === 0 ? 0 : step, env);
    peak = Math.max(peak, run.live());
    frames += 1;
  }
  return { fake, peak, frames, run };
}

describe("celebration scenes", () => {
  it("has a scene for every variant", () => {
    expect(Object.keys(SCENES).sort()).toEqual(
      [...CELEBRATION_VARIANTS].sort(),
    );
  });

  describe.each(CELEBRATION_VARIANTS)("%s", (variant) => {
    const scene = SCENES[variant];

    it("has a headline and a sensible length", () => {
      expect(scene.headline.trim()).not.toBe("");
      expect(scene.durationMs).toBeGreaterThanOrEqual(2000);
      expect(scene.durationMs).toBeLessThanOrEqual(6000);
    });

    it.each(
      WINDOWS.flatMap((size) => STEPS_MS.map((step) => ({ ...size, step }))),
    )("plays through at $w x $h in $step ms steps", ({ w, h, step }) => {
      const { fake, peak } = play(variant, w, h, step);
      expect(fake.draws()).toBeGreaterThan(100);
      expect(fake.nonFinite).toEqual([]);
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(PARTICLE_CAP);
    });

    it("plays the same way twice from the same seed", () => {
      const a = play(variant, 1280, 800, 16);
      const b = play(variant, 1280, 800, 16);
      expect(b.fake.calls).toEqual(a.fake.calls);
      expect(b.peak).toBe(a.peak);
    });

    it("survives a resize and a stalled frame in the middle", () => {
      const env = makeEnv(1280, 800, 7);
      const fake = makeFakeContext();
      const run = scene.start(env);
      run.frame(fake.ctx, 0, 0, env);
      run.frame(fake.ctx, 16, 16, env);
      env.w = 300;
      env.h = 200;
      // The window was hidden for a second: t jumps, dt stays clamped.
      run.frame(fake.ctx, 1200, MAX_DT_MS, env);
      for (let t = 1216; t < scene.durationMs; t += 16)
        run.frame(fake.ctx, t, 16, env);
      expect(fake.nonFinite).toEqual([]);
      expect(run.live()).toBeLessThanOrEqual(PARTICLE_CAP);
    });
  });
});

/** The fills in solid colours (gradients are light, not art). */
function solidRects(log: readonly FakeCall[]): FakeCall[] {
  return log.filter((c) => c.name === "fillRect" && typeof c.fill === "string");
}

describe("stage clear: the fireworks and the banner", () => {
  /**
   * The stage banner as the browser lays it out (celebration.css): 394 x
   * 178 px at the most and never wider than 92vw, its middle at 43% of the
   * height, with a hard shadow 8 px to the right and below.
   */
  function banner(w: number, h: number) {
    const half = Math.min(197, w * 0.46);
    return {
      left: w / 2 - half,
      right: w / 2 + half + 8,
      top: h * 0.43 - 89,
      bottom: h * 0.43 + 89 + 8,
    };
  }

  // From the smallest window to a large screen: portrait, square, the Mac
  // app's minimum, half a screen, laptops.
  const SIZES = [
    [420, 640],
    [640, 640],
    [700, 700],
    [820, 560],
    [864, 1080],
    [900, 600],
    [1000, 700],
    [1100, 800],
    [1280, 800],
    [1440, 900],
    [1920, 1080],
    [2560, 1400],
  ] as const;

  /** The cell and the foot of the pole, as the scene has them at 1x. */
  function grid(w: number, h: number) {
    const u = Math.min(8, Math.max(2, Math.round(Math.min(w, h) / 180)));
    const footX = Math.ceil(w / u) * u - 51 * u;
    const footY = Math.ceil(h / u) * u - 46 * u;
    return { u, footX, footY };
  }

  function spots(w: number, h: number) {
    const { u, footX, footY } = grid(w, h);
    const out: PopSpot[] = [0, 1, 2].map(() => ({ x: 0, y: 0, scale: 1 }));
    placePops({ w, h }, u, footX, footY, out);
    return { u, footX, footY, out };
  }

  it("leaves the pops where they were drawn in a laptop window", () => {
    const { u, footX, footY, out } = spots(1280, 800);
    expect(out).toEqual([
      { x: footX - 14 * u, y: footY - 64 * u, scale: 1 },
      { x: footX + 20 * u, y: footY - 60 * u, scale: 1 },
      { x: footX + 4 * u, y: footY - 86 * u, scale: 1 },
    ]);
  });

  it("keeps every spark of every pop out from behind the banner", () => {
    // Every window from 420 x 640 to 2560 x 1400, in steps.
    const bad: unknown[] = [];
    for (let w = 420; w <= 2560; w += 20) {
      for (let h = 640; h <= 1400; h += 20) {
        const { u, out } = spots(w, h);
        const b = banner(w, h);
        for (const spot of out) {
          // Sparks fly 35 cells x (1 - e^-2.04) out, each 2 cells wide.
          const reach = (30.5 * spot.scale + 2.5) * u;
          const clear =
            spot.x - reach >= b.right ||
            spot.x + reach <= b.left ||
            spot.y + reach <= b.top ||
            spot.y - reach >= b.bottom;
          // Not shrunk to nothing, on the grid, its centre in the window.
          const sound =
            spot.scale >= 0.55 &&
            spot.scale <= 1 &&
            spot.x % u === 0 &&
            spot.y % u === 0 &&
            spot.x > 0 &&
            spot.x < w &&
            spot.y > 0 &&
            spot.y < h;
          if (!clear || !sound) bad.push({ w, h, clear, spot: { ...spot } });
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it.each(SIZES)("still shows three pops apart at %i x %i", (w, h) => {
    const { u, out } = spots(w, h);
    for (let a = 0; a < out.length; a++) {
      for (let b = a + 1; b < out.length; b++) {
        const apart = Math.hypot(out[a]!.x - out[b]!.x, out[a]!.y - out[b]!.y);
        expect(apart).toBeGreaterThanOrEqual(12 * u);
      }
    }
  });

  it.each(SIZES)("paints no rocket or pop behind it at %i x %i", (w, h) => {
    const env = makeEnv(w, h, 42);
    const fake = makeFakeContext({ log: ["fillRect"] });
    const run = stage.start(env);
    const b = banner(w, h);
    let seen = 0;
    const hidden: unknown[] = [];
    for (let t = 0; t < stage.durationMs; t += 16) {
      fake.log.length = 0;
      run.frame(fake.ctx, t, t === 0 ? 0 : 16, env);
      // From the first rocket to the score's flash, the glint is the
      // colour of the rockets and of each pop's flash and first sparks
      // (and of the star centres, up along the top edge).
      if (t < 1420 || t >= 2340) continue;
      for (const c of fake.log) {
        if (c.fill !== TEST_PALETTE.glint) continue;
        const [x, y, rw, rh] = c.args as [number, number, number, number];
        seen += 1;
        const behind =
          x < b.right && x + rw > b.left && y < b.bottom && y + rh > b.top;
        if (behind && hidden.length < 5) hidden.push({ t, rect: c.args });
      }
    }
    expect(hidden).toEqual([]);
    expect(seen).toBeGreaterThan(200);
  });
});

describe("pixel scenes at a fractional pixel ratio", () => {
  // Windows 110%, 125% and 150%, and two browser zoom levels.
  const RATIOS = [1.1, 1.25, 1.5, 1.6667, 1.8257];
  const cases = (["stage", "loot"] as const).flatMap((variant) =>
    [
      { w: 1280, h: 800 },
      { w: 820, h: 560 },
    ].flatMap((size) => RATIOS.map((dpr) => ({ variant, ...size, dpr }))),
  );

  it.each(cases)(
    "$variant fills whole device pixels at $w x $h, ratio $dpr",
    ({ variant, w, h, dpr }) => {
      const scene = variant === "stage" ? stage : loot;
      const env = makeEnv(w, h, 42, dpr);
      const fake = makeFakeContext({ log: ["fillRect"] });
      const run = scene.start(env);
      let seen = 0;
      const off: unknown[] = [];
      for (let t = 0; t < scene.durationMs; t += MAX_DT_MS) {
        fake.log.length = 0;
        run.frame(fake.ctx, t, t === 0 ? 0 : MAX_DT_MS, env);
        for (const c of solidRects(fake.log)) {
          const [x, y, rw, rh] = c.args as [number, number, number, number];
          seen += 1;
          // An edge between two device pixels is drawn as a faint line,
          // and so is anything thinner than one.
          const edges = [x, y, x + rw, y + rh].map((edge) => edge * dpr);
          const whole = edges.every(
            (px) => Math.abs(px - Math.round(px)) < 1e-6,
          );
          const thick = rw * dpr > 0.99 && rh * dpr > 0.99;
          if (!(whole && thick) && off.length < 5)
            off.push({ t, rect: c.args });
        }
      }
      expect(off).toEqual([]);
      expect(seen).toBeGreaterThan(5000);
    },
  );

  it("draws the same picture as before at 1x and 2x", () => {
    // Whole CSS pixels are whole device pixels there: nothing moves.
    for (const scene of [stage, loot]) {
      const play = (dpr: number) => {
        const env = makeEnv(1280, 800, 42, dpr);
        const fake = makeFakeContext({ log: ["fillRect"] });
        const run = scene.start(env);
        for (let t = 0; t <= 1900; t += 16)
          run.frame(fake.ctx, t, t === 0 ? 0 : 16, env);
        return solidRects(fake.log).map((c) => c.args);
      };
      const at1 = play(1);
      expect(at1.every((r) => r.every(Number.isInteger))).toBe(true);
      if (scene === stage) expect(play(2)).toEqual(at1);
    }
  });
});

describe("confetti cannons in windows of every shape", () => {
  /** Where the paper is at `at` ms: the confetti pool moves the canvas to
   * each piece (setTransform) and resets it once at the end. */
  function paperAt(w: number, h: number, at: number) {
    const env = makeEnv(w, h, 42);
    const fake = makeFakeContext({ log: ["setTransform", "fillRect"] });
    const run = cannons.start(env);
    let peak = 0;
    for (let t = 0; t <= at; t += 16) {
      fake.log.length = 0;
      run.frame(fake.ctx, t, t === 0 ? 0 : 16, env);
      peak = Math.max(peak, run.live());
    }
    const moves = fake.log.filter((c) => c.name === "setTransform");
    const pts = moves.slice(0, -1).map((c) => ({
      x: c.args[4]! / w,
      y: c.args[5]! / h,
    }));
    const inside = pts.filter(
      (p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1,
    );
    // The share of the paper on screen in each fifth of the width.
    const fifths = [0, 0, 0, 0, 0];
    for (const p of inside)
      fifths[Math.min(4, Math.floor(p.x * 5))]! += 1 / inside.length;
    const mean = (pick: (p: { x: number; y: number }) => number) =>
      pts.reduce((sum, p) => sum + pick(p), 0) / pts.length;
    const widest = Math.max(...solidRects(fake.log).map((c) => c.args[2]!));
    return {
      n: pts.length,
      inside: inside.length,
      fifths,
      x: mean((p) => p.x),
      y: mean((p) => p.y),
      widest,
      peak,
    };
  }

  it("plays in a laptop window as it always did", () => {
    // Numbers taken from the scene before it learned about other sizes.
    const early = paperAt(1280, 800, 704);
    expect(early.n).toBe(298);
    expect(early.x * 1280 * early.n).toBeCloseTo(179010, 0);
    expect(early.y * 800 * early.n).toBeCloseTo(83437, 0);
    const mid = paperAt(1280, 800, 1504);
    expect(mid.n).toBe(345);
    expect(mid.x * 1280 * mid.n).toBeCloseTo(225488.8, 0);
    expect(mid.y * 800 * mid.n).toBeCloseTo(133988.8, 0);
    const late = paperAt(1280, 800, 3008);
    expect(late.n).toBe(227);
    expect(late.x * 1280 * late.n).toBeCloseTo(147729.7, 0);
    expect(late.y * 800 * late.n).toBeCloseTo(136912.9, 0);
    expect(late.widest).toBeLessThanOrEqual(12);
  });

  it.each([
    [2560, 1400],
    [3440, 1400],
    [1920, 540],
    [1728, 1080],
  ])("fills a %i x %i window the way it fills a laptop one", (w, h) => {
    for (const at of [704, 1504, 3008]) {
      const ref = paperAt(1280, 800, at);
      const big = paperAt(w, h, at);
      // As much paper, on screen, spread the same way across and down.
      expect(big.n).toBeGreaterThanOrEqual(ref.n * 0.95);
      expect(big.inside).toBeGreaterThanOrEqual(ref.inside * 0.95);
      for (let i = 0; i < 5; i++)
        expect(Math.abs(big.fifths[i]! - ref.fifths[i]!)).toBeLessThan(0.03);
      expect(Math.abs(big.y - ref.y)).toBeLessThan(0.03);
      expect(big.peak).toBeLessThanOrEqual(PARTICLE_CAP);
    }
  });

  it("cuts larger paper for a larger window, to cover as much of it", () => {
    expect(paperAt(1920, 1080, 704).widest).toBeGreaterThan(15);
    const big = paperAt(2560, 1400, 704).widest;
    expect(big).toBeGreaterThan(19);
    // 12 px at the most in a laptop window, 1.8 times that anywhere.
    expect(big).toBeLessThanOrEqual(12 * 1.8);
    // A wide, low window is no larger than a laptop one.
    expect(paperAt(1920, 540, 704).widest).toBeLessThan(12.5);
  });
});

describe("highlights over the page", () => {
  // A colour no scene could mix by itself.
  const GLINT = "rgb(1, 2, 3)";

  it.each(CELEBRATION_VARIANTS)("%s paints its glints in the glint", (v) => {
    const env = makeEnv(1280, 800, 42);
    env.palette = { ...TEST_PALETTE, glint: GLINT };
    const fake = makeFakeContext();
    const scene = SCENES[v];
    const run = scene.start(env);
    for (let t = 0; t < scene.durationMs; t += 16)
      run.frame(fake.ctx, t, t === 0 ? 0 : 16, env);
    expect(fake.colors).toContain(GLINT);
  });

  it("keeps pale gold, the panel's own colour on light, off the page", () => {
    const { gold, light } = TEST_PALETTE;
    const play = (variant: keyof typeof SCENES) => {
      const env = makeEnv(1280, 800, 42);
      const fake = makeFakeContext();
      const scene = SCENES[variant];
      const run = scene.start(env);
      for (let t = 0; t < scene.durationMs; t += 16)
        run.frame(fake.ctx, t, t === 0 ? 0 : 16, env);
      return fake.colors;
    };
    // What the sparks, the flare and the pops used to be mixed as.
    expect(play("stage")).not.toContain(mix(gold, light, 0.4));
    expect(play("cannons")).not.toContain(mix(gold, light, 0.6));
    expect(play("loot")).not.toContain(mix(gold, light, 0.35));
    expect(play("fireworks")).not.toContain(withAlpha(light, 1));
    // Highlights inside a sprite sit on coloured art and stay light.
    expect(play("stage")).toContain(mix(TEST_PALETTE.purple, light, 0.74));
    expect(play("loot")).toContain(mix(gold, light, 0.6));
  });
});
