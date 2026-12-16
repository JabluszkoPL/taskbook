import {
  between,
  createConfetti,
  createCues,
  createEdgeGlow,
  createEmitter,
  createGlow,
  createSparks,
  drawShockwave,
  easeOutCubic,
  easeOutQuart,
  MAX_DT_MS,
  mix,
  parseColor,
  progress,
  readPalette,
  runScene,
  seededRand,
  sizeScale,
  wholePixels,
  withAlpha,
  type Scene,
} from "./engine";
import { makeEnv, makeFakeContext, TEST_PALETTE } from "./fakeContext";

/** requestAnimationFrame by hand: `flush(ms)` runs what is waiting. */
function manualFrames() {
  let queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    queue.set(nextId, cb);
    return nextId++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    queue.delete(id);
  });
  return {
    waiting: () => queue.size,
    flush(stamp: number) {
      const due = queue;
      queue = new Map();
      for (const cb of due.values()) cb(stamp);
    },
  };
}

/** A scene that paints one square a frame and records its clock. */
function probe(durationMs = 100) {
  const frames: Array<{ t: number; dt: number }> = [];
  let started = 0;
  const scene: Scene = {
    durationMs,
    headline: "Probe",
    start() {
      started += 1;
      return {
        live: () => 0,
        frame(ctx, t, dt, env) {
          frames.push({ t, dt });
          ctx.fillStyle = env.palette.gold;
          ctx.fillRect(0, 0, 10, 10);
        },
      };
    },
  };
  return { scene, frames, started: () => started };
}

function canvasWith(ctx: CanvasRenderingContext2D | null): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.getContext = (() => ctx) as typeof canvas.getContext;
  return canvas;
}

describe("colour helpers", () => {
  it("parses hex and rgb colours", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor(" #3f7d4e ")).toEqual({ r: 63, g: 125, b: 78, a: 1 });
    expect(parseColor("#00000080")?.a).toBeCloseTo(0.5, 2);
    expect(parseColor("rgb(10, 20, 30)")).toEqual({
      r: 10,
      g: 20,
      b: 30,
      a: 1,
    });
    expect(parseColor("rgba(43, 35, 22, 0.32)")?.a).toBe(0.32);
    expect(parseColor("rgb(10 20 30 / 50%)")?.a).toBe(0.5);
  });

  it("answers null for what is not a colour it knows", () => {
    expect(parseColor("")).toBeNull();
    expect(parseColor("tomato")).toBeNull();
    expect(parseColor("#12")).toBeNull();
    expect(parseColor("var(--accent)")).toBeNull();
  });

  it("mixes two colours", () => {
    expect(mix("#000000", "#ffffff", 0)).toBe("rgb(0, 0, 0)");
    expect(mix("#000000", "#ffffff", 1)).toBe("rgb(255, 255, 255)");
    expect(mix("#000000", "#ffffff", 0.5)).toBe("rgb(128, 128, 128)");
    expect(mix("#ff0000", "rgb(0, 0, 255)", 0.25)).toBe("rgb(191, 0, 64)");
    // Out of range is clamped; an unknown colour is left as it was.
    expect(mix("#000000", "#ffffff", 7)).toBe("rgb(255, 255, 255)");
    expect(mix("tomato", "#ffffff", 0.5)).toBe("tomato");
  });

  it("changes a colour's opacity", () => {
    expect(withAlpha("#ff8000", 0.5)).toBe("rgba(255, 128, 0, 0.5)");
    expect(withAlpha("#ff8000", 0)).toBe("rgba(255, 128, 0, 0)");
    expect(withAlpha("rgba(1, 2, 3, 0.2)", 1)).toBe("rgb(1, 2, 3)");
    expect(withAlpha("tomato", 0.5)).toBe("tomato");
  });
});

describe("palette", () => {
  afterEach(() => document.documentElement.removeAttribute("style"));

  it("is null without design tokens", () => {
    expect(readPalette()).toBeNull();
  });

  it("reads the tokens and tells light from ink in either theme", () => {
    const root = document.documentElement.style;
    TEST_PALETTE.cats.forEach((c, i) => root.setProperty(`--cat-${i}`, c));
    root.setProperty("--warn-mark", TEST_PALETTE.gold);
    root.setProperty("--accent", TEST_PALETTE.accent);
    root.setProperty("--today", TEST_PALETTE.hot);
    // A dark theme: the panel is the dark one.
    root.setProperty("--panel", TEST_PALETTE.ink);
    root.setProperty("--text", TEST_PALETTE.light);
    const palette = readPalette();
    expect(palette?.cats).toEqual(TEST_PALETTE.cats);
    expect(palette?.gold).toBe(TEST_PALETTE.gold);
    expect(palette?.hot).toBe(TEST_PALETTE.hot);
    expect(palette?.light).toBe(TEST_PALETTE.light);
    expect(palette?.ink).toBe(TEST_PALETTE.ink);
    // A token that is missing falls back to a categorical hue.
    expect(TEST_PALETTE.cats).toContain(palette?.purple);
  });

  it("makes the glint a colour that shows on the theme's panel", () => {
    const root = document.documentElement.style;
    const { gold, hot, light, ink } = TEST_PALETTE;
    root.setProperty("--cat-0", TEST_PALETTE.cats[0]!);
    root.setProperty("--warn-mark", gold);
    root.setProperty("--today", hot);
    // Dark theme: a pale gold, toward the light text.
    root.setProperty("--panel", ink);
    root.setProperty("--text", light);
    expect(readPalette()?.glint).toBe(mix(gold, light, 0.4));
    // Light theme: pale gold is the panel's own colour there, so a deep
    // gold instead, toward the warm red.
    root.setProperty("--panel", light);
    root.setProperty("--text", ink);
    const onLight = readPalette();
    expect(onLight?.light).toBe(light);
    expect(onLight?.glint).toBe(mix(gold, hot, 0.4));
    // The test palette is a light theme and carries the same colour.
    expect(mix(TEST_PALETTE.glint, TEST_PALETTE.glint, 0)).toBe(onLight?.glint);
  });
});

describe("numbers and timing", () => {
  it("eases from 0 to 1", () => {
    for (const ease of [easeOutCubic, easeOutQuart]) {
      expect(ease(0)).toBeCloseTo(0, 5);
      expect(ease(1)).toBeCloseTo(1, 5);
      expect(ease(0.5)).toBeGreaterThan(0.5);
    }
  });

  it("measures progress between two times", () => {
    expect(progress(50, 100, 200)).toBe(0);
    expect(progress(150, 100, 200)).toBe(0.5);
    expect(progress(900, 100, 200)).toBe(1);
  });

  it("repeats a seeded random sequence", () => {
    const a = seededRand(7);
    const b = seededRand(7);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect(first.every((n) => n >= 0 && n < 1)).toBe(true);
    expect(new Set(first).size).toBe(3);
    const n = between(seededRand(3), 10, 20);
    expect(n).toBeGreaterThanOrEqual(10);
    expect(n).toBeLessThan(20);
  });

  it("scales with the window, within limits", () => {
    expect(sizeScale({ w: 1000, h: 1000 })).toBe(1);
    expect(sizeScale({ w: 200, h: 200 })).toBe(0.45);
    expect(sizeScale({ w: 4000, h: 3000 })).toBe(1.4);
  });

  it("rounds a size to whole device pixels", () => {
    // Whole CSS pixels already are whole device pixels at 1x and 2x.
    expect(wholePixels(4, 1)).toBe(4);
    expect(wholePixels(3, 2)).toBe(3);
    // 4 px at 110% is 4.4 device pixels: 4 of them, a little under 4 px.
    expect(wholePixels(4, 1.1) * 1.1).toBeCloseTo(4, 10);
    expect(wholePixels(3, 1.5) * 1.5).toBeCloseTo(5, 10);
    expect(wholePixels(2, 1.25) * 1.25).toBeCloseTo(3, 10);
    // Never thinner than one device pixel; a broken ratio counts as 1.
    expect(wholePixels(0.2, 2)).toBe(0.5);
    expect(wholePixels(4, 0)).toBe(4);
    expect(wholePixels(4, Number.NaN)).toBe(4);
  });

  it("fires each cue once, late frames included", () => {
    const cues = createCues([0, 100, 120]);
    expect(cues.next(0)).toBe(0);
    expect(cues.next(0)).toBe(-1);
    expect(cues.next(50)).toBe(-1);
    // One long frame passed two cues.
    expect(cues.next(300)).toBe(1);
    expect(cues.next(300)).toBe(2);
    expect(cues.next(300)).toBe(-1);
  });

  it("emits a steady stream that adds up", () => {
    const emitter = createEmitter(100, 500, 40);
    let total = 0;
    expect(emitter.due(50)).toBe(0);
    for (let t = 0; t <= 600; t += 16) total += emitter.due(t);
    expect(total).toBe(40);
    expect(emitter.due(9000)).toBe(0);
  });
});

describe("particle pools", () => {
  it("never holds more confetti than its cap", () => {
    const env = makeEnv(800, 600);
    const paper = createConfetti(env, { cap: 50 });
    paper.burst(400, 300, -Math.PI / 2, 0.5, 500, 900, 80);
    expect(paper.live()).toBe(50);
    expect(paper.spawn(0, 0, 0, 0)).toBe(false);
  });

  it("lets confetti fall, flip, fade and die", () => {
    const env = makeEnv(800, 600);
    const paper = createConfetti(env, { cap: 100 });
    const fake = makeFakeContext();
    paper.burst(400, 600, -Math.PI / 2, 0.5, 1500, 3000, 100);
    const styles = new Set<unknown>();
    for (let t = 0; t < 4000; t += 16) {
      paper.step(16, env);
      paper.draw(fake.ctx, env);
      styles.add(fake.props.fillStyle);
    }
    expect(paper.live()).toBe(0);
    expect(fake.draws()).toBeGreaterThan(1000);
    expect(fake.nonFinite).toEqual([]);
    // Fronts, darker backs and lighter sheens: more shades than hues.
    expect(styles.size).toBeGreaterThan(13);
    // The context is handed back at the plain device scale.
    expect(fake.props.globalAlpha).toBe(1);
  });

  it("drops confetti faster when asked to", () => {
    /** How far one piece let go at the top has fallen after a second. */
    const fallen = (fall?: number) => {
      const env = makeEnv(800, 4000, 3);
      const paper = createConfetti(env, { cap: 1 });
      const fake = makeFakeContext({ log: ["setTransform"] });
      paper.spawn(400, 0, 0, 0);
      for (let t = 0; t < 1000; t += 16) paper.step(16, env, fall);
      paper.draw(fake.ctx, env);
      return fake.log[0]!.args[5]!;
    };
    const plain = fallen();
    // About 220 px/s once the air holds it, a little less from a standstill.
    expect(plain).toBeGreaterThan(150);
    expect(plain).toBeLessThan(220);
    expect(fallen(1)).toBe(plain);
    expect(fallen(2)).toBeCloseTo(plain * 2, 3);
    expect(fallen(0.5)).toBeCloseTo(plain / 2, 3);
  });

  it("lets sparks fly out, fade and die", () => {
    const env = makeEnv(800, 600);
    const sparks = createSparks(env, { cap: 30, square: true, snap: 4 });
    const fake = makeFakeContext();
    sparks.ring(400, 300, 40, 100, 300, 500, 4);
    expect(sparks.live()).toBe(30);
    expect(sparks.spawn(0, 0, 0, 0, 0, 4)).toBe(false);
    for (let t = 0; t < 700; t += 33) {
      sparks.step(33, env);
      sparks.draw(fake.ctx, env);
    }
    expect(sparks.live()).toBe(0);
    expect(fake.calls.fillRect).toBeGreaterThan(30);
    expect(fake.nonFinite).toEqual([]);
  });

  it("draws rings and glows only while they are on", () => {
    const env = makeEnv(800, 600);
    const fake = makeFakeContext();
    drawShockwave(fake.ctx, 10, 10, 0, 100, TEST_PALETTE.gold);
    drawShockwave(fake.ctx, 10, 10, 1, 100, TEST_PALETTE.gold);
    expect(fake.draws()).toBe(0);
    drawShockwave(fake.ctx, 10, 10, 0.5, 100, TEST_PALETTE.gold);
    expect(fake.calls.stroke).toBe(1);

    const glow = createGlow(TEST_PALETTE.gold);
    glow.draw(fake.ctx, 10, 10, 0, 1);
    glow.draw(fake.ctx, 10, 10, 50, 0);
    expect(fake.calls.fillRect ?? 0).toBe(0);
    glow.draw(fake.ctx, 10, 10, 50, 0.5);
    expect(fake.calls.fillRect).toBe(1);
    // One gradient for the canvas, scaled into place: none per frame.
    glow.draw(fake.ctx, 200, 90, 80, 0.4);
    expect(fake.calls.fillRect).toBe(2);
    expect(fake.calls.createRadialGradient).toBe(1);
    expect(fake.calls.save).toBe(fake.calls.restore);

    const edges = createEdgeGlow(TEST_PALETTE.accent);
    edges.draw(fake.ctx, env, 0.3);
    edges.draw(fake.ctx, env, 0.3, ["left", "right"]);
    expect(fake.calls.fillRect).toBe(8);
    // The gradients are built once for a window size.
    expect(fake.calls.createLinearGradient).toBe(4);
    env.w = 900;
    edges.draw(fake.ctx, env, 0.3);
    expect(fake.calls.createLinearGradient).toBe(8);
    expect(fake.nonFinite).toEqual([]);
  });
});

describe("runScene", () => {
  it("paints frames from the frame clock and ends once", () => {
    const frames = manualFrames();
    const fake = makeFakeContext();
    const { scene, frames: seen, started } = probe(100);
    const onDone = vi.fn();
    const canvas = canvasWith(fake.ctx);
    runScene(canvas, scene, { count: 5, onDone, palette: TEST_PALETTE });
    expect(started()).toBe(1);
    expect(canvas.width).toBe(window.innerWidth);

    frames.flush(1000);
    frames.flush(1016);
    // A stall: the scene's clock jumps, its step does not.
    frames.flush(1090);
    expect(seen).toEqual([
      { t: 0, dt: 0 },
      { t: 16, dt: 16 },
      { t: 90, dt: MAX_DT_MS },
    ]);
    expect(fake.calls.clearRect).toBe(3);
    expect(fake.calls.fillRect).toBe(3);
    expect(onDone).not.toHaveBeenCalled();

    frames.flush(1100);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(3);
    expect(frames.waiting()).toBe(0);
  });

  it("fades the canvas out at the end", () => {
    const frames = manualFrames();
    const { scene } = probe(1000);
    const canvas = canvasWith(makeFakeContext().ctx);
    runScene(canvas, scene, {
      count: 5,
      onDone: () => {},
      palette: TEST_PALETTE,
    });
    frames.flush(0);
    frames.flush(500);
    expect(canvas.style.opacity).toBe("");
    frames.flush(875);
    expect(Number(canvas.style.opacity)).toBeCloseTo(0.5, 5);
  });

  it("still ends on time when there is no 2D context", () => {
    const frames = manualFrames();
    const { scene, frames: seen, started } = probe(100);
    const onDone = vi.fn();
    runScene(canvasWith(null), scene, {
      count: 5,
      onDone,
      palette: TEST_PALETTE,
    });
    frames.flush(0);
    frames.flush(60);
    expect(onDone).not.toHaveBeenCalled();
    frames.flush(120);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(started()).toBe(0);
    expect(seen).toEqual([]);
  });

  it("paints nothing without a palette and still ends on time", () => {
    const frames = manualFrames();
    const fake = makeFakeContext();
    const { scene, started } = probe(100);
    const onDone = vi.fn();
    // No tokens in tests: readPalette() answers null.
    runScene(canvasWith(fake.ctx), scene, { count: 5, onDone });
    frames.flush(0);
    frames.flush(200);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(started()).toBe(0);
    expect(fake.calls).toEqual({});
  });

  it("stops frames on cancel and does not call onDone", () => {
    const frames = manualFrames();
    const fake = makeFakeContext();
    const { scene, frames: seen } = probe(100);
    const onDone = vi.fn();
    const cancel = runScene(canvasWith(fake.ctx), scene, {
      count: 5,
      onDone,
      palette: TEST_PALETTE,
    });
    frames.flush(0);
    expect(seen).toHaveLength(1);
    cancel();
    expect(frames.waiting()).toBe(0);
    frames.flush(16);
    frames.flush(500);
    expect(seen).toHaveLength(1);
    expect(onDone).not.toHaveBeenCalled();
    // Cancelling twice, or after the end, is harmless.
    cancel();
  });

  it("follows the window when it is resized", () => {
    const frames = manualFrames();
    const sizes: number[] = [];
    const scene: Scene = {
      durationMs: 100,
      headline: "Probe",
      start: () => ({
        live: () => 0,
        frame: (_ctx, _t, _dt, env) => void sizes.push(env.w),
      }),
    };
    const canvas = canvasWith(makeFakeContext().ctx);
    const cancel = runScene(canvas, scene, {
      count: 5,
      onDone: () => {},
      palette: TEST_PALETTE,
    });
    frames.flush(0);
    const before = window.innerWidth;
    vi.stubGlobal("innerWidth", before + 200);
    window.dispatchEvent(new Event("resize"));
    frames.flush(16);
    expect(sizes).toEqual([before, before + 200]);
    expect(canvas.width).toBe(before + 200);
    cancel();
  });

  it("stops painting a scene that throws and still ends", () => {
    const frames = manualFrames();
    let calls = 0;
    const scene: Scene = {
      durationMs: 100,
      headline: "Broken",
      start: () => ({
        live: () => 0,
        frame() {
          calls += 1;
          throw new Error("boom");
        },
      }),
    };
    const onDone = vi.fn();
    runScene(canvasWith(makeFakeContext().ctx), scene, {
      count: 5,
      onDone,
      palette: TEST_PALETTE,
    });
    frames.flush(0);
    frames.flush(16);
    frames.flush(32);
    expect(calls).toBe(1);
    frames.flush(100);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
