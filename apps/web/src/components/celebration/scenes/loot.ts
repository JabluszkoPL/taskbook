/**
 * "Loot drop": an arcade shower of pixel coins.
 *
 * It opens with two quick rings and a puff of pixels from behind the banner.
 * Coins then rain from the top edge and two fountains of coins arc in from
 * the side edges, a few diamonds among them. Every coin spins through four
 * frames, lands on the bottom edge with a twinkle and a little dust, hops
 * once or twice and fades. A ring of plus-shaped twinkles runs round the
 * banner and flashes to close.
 *
 * The art is our own: an 8 x 8 coin with a check mark on its face and a
 * 7 x 7 diamond, both painted with fillRect on whole device pixels, so
 * they stay crisp, without seams, at any size and pixel ratio. One sprite
 * pixel is 2 to 6 CSS px, by window size.
 * Falls are measured in window heights, so they take the same time in a
 * small window as in a large one.
 */
import {
  between,
  createCues,
  createEdgeGlow,
  createEmitter,
  createSparks,
  drawShockwave,
  mix,
  progress,
  wholePixels,
  type Scene,
  type SceneEnv,
} from "../engine";

const DURATION_MS = 4200;
const TAU = Math.PI * 2;

/** The banner's middle, as a share of the height (see celebration.css). */
const CENTRE_Y = 0.43;

/** Opening: two rings and a puff of pixels from behind the banner. */
const POP_RING_MS = 520;
const POP_RING_LAG_MS = 90;
const POP_SPARKS = 26;
const POP_SPARK_MS = 700;

/** Top edge: the rain. Counts are for a laptop window (see `density`). */
const RAIN_FROM_MS = 80;
const RAIN_TO_MS = 1500;
const RAIN_COINS = 58;
const GEMS_FROM_MS = 350;
const GEMS_TO_MS = 1350;
const GEMS = 8;
/** One rain coin in four is a pixel larger: a little depth. */
const BIG_SHARE = 0.25;

/** Side edges: a fountain each, this far down the edge. */
const FOUNTAIN_FROM_MS = 260;
const FOUNTAIN_TO_MS = 1160;
const FOUNTAIN_COINS = 13;
const FOUNTAIN_Y = 0.72;

/** Window heights per second squared: top to bottom in about 0.85 s. */
const GRAVITY = 2.4;
/** How much speed a landing keeps, and the most it may keep (heights/s). */
const BOUNCE_MIN = 0.3;
const BOUNCE_MAX = 0.44;
const BOUNCE_TOP_SPEED = 1.1;
/** A coin fades over this long once it has landed for the last time. */
const FADE_MS = 260;
const TWINKLE_MS = 240;

/** The closing ring: twinkles lit one by one, then all at once. */
const RING_POINTS = 16;
const RING_FROM_MS = 2900;
const RING_STEP_MS = 28;
const RING_SWEEP_TWINKLE_MS = 300;
/** When the last twinkle of the sweep has gone out. */
const RING_FLASH_MS = 3620;
const RING_FLASH_TWINKLE_MS = 380;
const RING_FLASH_SPARKS = 3;
const RING_SWEEP_MS = Array.from(
  { length: RING_POINTS },
  (_, k) => RING_FROM_MS + k * RING_STEP_MS,
);

/** The top and side edges glow while the loot comes in. */
const EDGE_GLOW_MS = 1800;
const GLOW_EDGES = ["top", "left", "right"] as const;

// 70 rain coins, 32 from the fountains and 10 diamonds at the most.
const LOOT_CAP = 120;
const TWINKLE_CAP = 80;
const SPARK_CAP = 120;

/**
 * One half turn of the coin: face on, turning away, edge on, and its
 * plain back turning in. o rim, g face, h highlight, s shade, k the check
 * mark.
 */
const COIN_FRAMES: readonly (readonly string[])[] = [
  [
    "..oooo..",
    ".ohhggo.",
    "ohggggko",
    "ohgggkgo",
    "ogkgkgso",
    "oggkgsso",
    ".ogssso.",
    "..oooo..",
  ],
  [
    "..oo..",
    ".ohgo.",
    "ohggko",
    "ohgkgo",
    "okgkso",
    "ogksso",
    ".osso.",
    "..oo..",
  ],
  ["oo", "ho", "hs", "hs", "gs", "gs", "os", "oo"],
  [
    "..oo..",
    ".ohgo.",
    "ohggso",
    "ohggso",
    "ogggso",
    "oggsso",
    ".osso.",
    "..oo..",
  ],
];
const COIN_KEYS = "oghsk";

/** The diamond: o outline, c body, l lit facet, h glint, d dark facet. */
const GEM_ROWS: readonly string[] = [
  "...o...",
  "..olo..",
  ".olhco.",
  "olhccdo",
  ".occdo.",
  "..odo..",
  "...o...",
];
const GEM_KEYS = "oclhd";
/** Where the glint sits in GEM_KEYS: it blinks as the diamond falls. */
const GEM_GLINT = 3;
/** The categorical hues the diamonds are cut from. */
const GEM_HUES = [1, 3, 4, 5] as const;

/** Rows of a sprite above its middle: what rests on the bottom edge. */
const COIN_HALF = 4;
const GEM_HALF = 3.5;

/** A plus that grows, opens up and ends as four dots: [from, to] per arm. */
const TWINKLE_ARMS = [0, 1, 0, 2, 1, 3, 3, 3] as const;

interface Sprite {
  /** Width in sprite pixels. */
  w: number;
  /** Per colour key: runs of pixels as x, y, length triples. */
  layers: Int8Array[];
}

/**
 * Turn rows of key letters into horizontal runs per colour. The first
 * `nested` keys are painted as undercoats (each also covers every later
 * key), which takes fewer rectangles than painting each pixel once.
 */
function compile(
  rows: readonly string[],
  keys: string,
  nested: number,
): Sprite {
  const layers = [...keys].map((_, c) => {
    const runs: number[] = [];
    rows.forEach((row, y) => {
      let from = -1;
      for (let x = 0; x <= row.length; x++) {
        const k = x < row.length ? keys.indexOf(row[x]!) : -1;
        const on = c < nested ? k >= c : k === c;
        if (on && from < 0) from = x;
        if (!on && from >= 0) {
          runs.push(from, y, x - from);
          from = -1;
        }
      }
    });
    return Int8Array.from(runs);
  });
  return { w: rows[0]?.length ?? 0, layers };
}

const COIN_SPRITES = COIN_FRAMES.map((rows) => compile(rows, COIN_KEYS, 2));
const GEM_SPRITE = compile(GEM_ROWS, GEM_KEYS, 2);

/**
 * Paint a sprite centred on `x` with `half` of its rows above `y`, `p` px
 * to a sprite pixel. Its corner and its pixel are moved to whole device
 * pixels: the runs of a sprite touch, and at a pixel ratio like 1.1 the
 * page would show through between them.
 */
function stamp(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite,
  colors: readonly string[],
  x: number,
  y: number,
  half: number,
  p: number,
  dpr: number,
  skip = -1,
): void {
  const cell = wholePixels(p, dpr);
  const left = Math.round((x - (sprite.w * cell) / 2) * dpr) / dpr;
  const top = Math.round((y - half * cell) * dpr) / dpr;
  const { layers } = sprite;
  for (let c = 0; c < layers.length; c++) {
    const runs = layers[c]!;
    if (runs.length === 0 || c === skip) continue;
    ctx.fillStyle = colors[c]!;
    for (let k = 0; k < runs.length; k += 3)
      ctx.fillRect(
        left + runs[k]! * cell,
        top + runs[k + 1]! * cell,
        runs[k + 2]! * cell,
        cell,
      );
  }
}

/** One sprite pixel in CSS px: 2 in a small window, 6 in a very large one. */
function pixel(env: SceneEnv): number {
  const p = Math.round(Math.min(env.w, env.h) / 215);
  return Math.min(6, Math.max(2, p));
}

/** A small window gets less loot and a very large one a little more. */
function density(env: SceneEnv): number {
  return Math.min(1.2, Math.max(0.55, (env.w * env.h) / (1280 * 800)));
}

export const loot: Scene = {
  durationMs: DURATION_MS,
  headline: "Loot drop!",
  start(env) {
    const { palette, rand } = env;
    const gold = palette.gold;
    const goldLight = mix(gold, palette.light, 0.6);
    // In COIN_KEYS order.
    const coinColors = [
      mix(gold, palette.ink, 0.5),
      gold,
      goldLight,
      mix(gold, palette.ink, 0.2),
      mix(gold, palette.ink, 0.62),
    ];
    // In GEM_KEYS order, one set per hue.
    const gemColors = GEM_HUES.map((i) => {
      const c = palette.cats[i % palette.cats.length]!;
      return [
        mix(c, palette.ink, 0.5),
        c,
        mix(c, palette.light, 0.4),
        mix(c, palette.light, 0.85),
        mix(c, palette.ink, 0.25),
      ];
    });
    // Mid tones only: they show on the light theme and on the dark one.
    const amber = mix(gold, palette.hot, 0.45);
    const twinkleColors = [gold, amber];
    const edges = createEdgeGlow(gold, 70);
    // The glint, not a pale gold: the sparks fly over the page itself.
    const sparks = createSparks(env, {
      cap: SPARK_CAP,
      colors: [gold, amber, palette.glint],
      gravity: 900,
      drag: 2,
      square: true,
      snap: wholePixels(pixel(env), env.dpr),
    });

    // --- the loot: coins (kind 0) and diamonds (kind 1 + hue) ---
    const x = new Float32Array(LOOT_CAP);
    const y = new Float32Array(LOOT_CAP);
    const vx = new Float32Array(LOOT_CAP);
    const vy = new Float32Array(LOOT_CAP);
    const spin = new Float32Array(LOOT_CAP);
    const vspin = new Float32Array(LOOT_CAP);
    const keep = new Float32Array(LOOT_CAP);
    /** Seconds since the fade began; negative while the piece is solid. */
    const fade = new Float32Array(LOOT_CAP);
    const px = new Uint8Array(LOOT_CAP);
    const kind = new Uint8Array(LOOT_CAP);
    const hits = new Uint8Array(LOOT_CAP);
    const lives = new Uint8Array(LOOT_CAP);
    let n = 0;

    function drop(
      k: number,
      at: number,
      top: number,
      pvx: number,
      pvy: number,
      p: number,
      landings: number,
    ): void {
      if (n >= LOOT_CAP) return;
      const i = n++;
      x[i] = at;
      y[i] = top;
      vx[i] = pvx;
      vy[i] = pvy;
      spin[i] = rand() * TAU;
      vspin[i] = between(rand, 9, 14);
      keep[i] = between(rand, BOUNCE_MIN, BOUNCE_MAX);
      fade[i] = -1;
      px[i] = p;
      kind[i] = k;
      hits[i] = 0;
      lives[i] = landings;
    }

    function remove(i: number): void {
      n -= 1;
      if (i === n) return;
      x[i] = x[n]!;
      y[i] = y[n]!;
      vx[i] = vx[n]!;
      vy[i] = vy[n]!;
      spin[i] = spin[n]!;
      vspin[i] = vspin[n]!;
      keep[i] = keep[n]!;
      fade[i] = fade[n]!;
      px[i] = px[n]!;
      kind[i] = kind[n]!;
      hits[i] = hits[n]!;
      lives[i] = lives[n]!;
    }

    // --- twinkles ---
    const tx = new Float32Array(TWINKLE_CAP);
    const ty = new Float32Array(TWINKLE_CAP);
    const tAge = new Float32Array(TWINKLE_CAP);
    const tLife = new Float32Array(TWINKLE_CAP);
    const tPx = new Uint8Array(TWINKLE_CAP);
    const tColor = new Uint8Array(TWINKLE_CAP);
    let twinkles = 0;

    function twinkle(
      at: number,
      top: number,
      lifeMs: number,
      p: number,
      color: number,
    ): void {
      if (twinkles >= TWINKLE_CAP) return;
      const i = twinkles++;
      tx[i] = at;
      ty[i] = top;
      tAge[i] = 0;
      tLife[i] = lifeMs / 1000;
      tPx[i] = p;
      tColor[i] = color;
    }

    /** A first landing: a twinkle where it touched and a little dust. */
    function land(at: number, e: SceneEnv, p: number): void {
      twinkle(
        at + between(rand, -2, 2) * p,
        e.h - between(rand, 2, 4) * p,
        TWINKLE_MS,
        p,
        rand() < 0.5 ? 0 : 1,
      );
      const u = p / 3;
      for (let k = 0; k < 2; k++) {
        sparks.spawn(
          at,
          e.h - p,
          between(rand, -150, 150) * u,
          -between(rand, 180, 420) * u,
          between(rand, 240, 420),
          1.6 * p,
        );
      }
    }

    function stepLoot(dt: number, e: SceneEnv): void {
      const g = GRAVITY * e.h;
      const topSpeed = BOUNCE_TOP_SPEED * e.h;
      for (let i = 0; i < n; i++) {
        if (fade[i]! >= 0) fade[i] = fade[i]! + dt;
        vy[i] = vy[i]! + g * dt;
        x[i] = x[i]! + vx[i]! * dt;
        y[i] = y[i]! + vy[i]! * dt;
        spin[i] = spin[i]! + vspin[i]! * dt;
        const p = px[i]!;
        // As tall as it is drawn (see `stamp`), so it rests on the edge.
        const floor =
          e.h - (kind[i] === 0 ? COIN_HALF : GEM_HALF) * wholePixels(p, e.dpr);
        if (y[i]! >= floor && vy[i]! > 0) {
          y[i] = floor;
          vy[i] = -Math.min(vy[i]! * keep[i]!, topSpeed);
          vx[i] = vx[i]! * 0.8;
          if (hits[i] === 0) land(x[i]!, e, p);
          hits[i] = hits[i]! + 1;
          if (hits[i]! >= lives[i]! && fade[i]! < 0) fade[i] = 0;
        }
        const side = 12 * p;
        if (fade[i]! * 1000 >= FADE_MS || x[i]! < -side || x[i]! > e.w + side) {
          remove(i);
          i -= 1;
        }
      }
    }

    function drawLoot(ctx: CanvasRenderingContext2D, dpr: number): void {
      let alpha = 1;
      for (let i = 0; i < n; i++) {
        const a =
          fade[i]! < 0 ? 1 : Math.max(0, 1 - (fade[i]! * 1000) / FADE_MS);
        if (a !== alpha) {
          alpha = a;
          ctx.globalAlpha = a;
        }
        const p = px[i]!;
        const k = kind[i]!;
        if (k === 0) {
          const sprite =
            COIN_SPRITES[Math.floor(spin[i]! / (Math.PI / 4)) & 3]!;
          stamp(ctx, sprite, coinColors, x[i]!, y[i]!, COIN_HALF, p, dpr);
        } else {
          stamp(
            ctx,
            GEM_SPRITE,
            gemColors[(k - 1) % gemColors.length]!,
            x[i]!,
            y[i]!,
            GEM_HALF,
            p,
            dpr,
            Math.sin(spin[i]!) > 0 ? -1 : GEM_GLINT,
          );
        }
      }
      ctx.globalAlpha = 1;
    }

    function stepTwinkles(dt: number): void {
      for (let i = 0; i < twinkles; i++) {
        tAge[i] = tAge[i]! + dt;
        if (tAge[i]! >= tLife[i]!) {
          twinkles -= 1;
          if (i < twinkles) {
            tx[i] = tx[twinkles]!;
            ty[i] = ty[twinkles]!;
            tAge[i] = tAge[twinkles]!;
            tLife[i] = tLife[twinkles]!;
            tPx[i] = tPx[twinkles]!;
            tColor[i] = tColor[twinkles]!;
          }
          i -= 1;
        }
      }
    }

    function drawTwinkles(ctx: CanvasRenderingContext2D, dpr: number): void {
      let style = -1;
      for (let i = 0; i < twinkles; i++) {
        if (tColor[i] !== style) {
          style = tColor[i]!;
          ctx.fillStyle = twinkleColors[style]!;
        }
        const step = Math.min(3, Math.floor((tAge[i]! / tLife[i]!) * 4));
        const from = TWINKLE_ARMS[step * 2]!;
        const to = TWINKLE_ARMS[step * 2 + 1]!;
        const p = wholePixels(tPx[i]!, dpr);
        // The top left corner of the middle pixel, on a device pixel.
        const cx = Math.round((tx[i]! - p / 2) * dpr) / dpr;
        const cy = Math.round((ty[i]! - p / 2) * dpr) / dpr;
        if (from === 0) {
          const span = (to * 2 + 1) * p;
          ctx.fillRect(cx - to * p, cy, span, p);
          ctx.fillRect(cx, cy - to * p, p, span);
        } else {
          const len = (to - from + 1) * p;
          ctx.fillRect(cx - to * p, cy, len, p);
          ctx.fillRect(cx + from * p, cy, len, p);
          ctx.fillRect(cx, cy - to * p, p, len);
          ctx.fillRect(cx, cy + from * p, p, len);
        }
      }
    }

    /** Light point `k` of the ring round the banner. */
    function ringPoint(
      e: SceneEnv,
      k: number,
      lifeMs: number,
      puff: boolean,
    ): void {
      const p = pixel(e);
      const cx = e.w / 2;
      const cy = e.h * CENTRE_Y;
      const margin = 6 * p;
      const rx = Math.min(
        Math.max(e.w / 2 - margin, margin),
        Math.min(420, Math.max(290, e.w * 0.24)),
      );
      const ry = Math.min(
        Math.max(cy - margin, margin),
        Math.min(240, Math.max(150, e.h * 0.25)),
      );
      // From the top, clockwise.
      const a = -Math.PI / 2 + (k / RING_POINTS) * TAU;
      const at = cx + Math.cos(a) * rx;
      const top = cy + Math.sin(a) * ry;
      twinkle(at, top, lifeMs, Math.min(9, Math.round(p * 1.5)), k % 2);
      if (!puff) return;
      const u = p / 3;
      for (let j = 0; j < RING_FLASH_SPARKS; j++) {
        const v = between(rand, 160, 460) * u;
        const out = a + between(rand, -0.6, 0.6);
        sparks.spawn(
          at,
          top,
          Math.cos(out) * v,
          Math.sin(out) * v,
          between(rand, 280, 460),
          2 * p,
        );
      }
    }

    const amount = density(env);
    const pop = createCues([0]);
    const rain = createEmitter(
      RAIN_FROM_MS,
      RAIN_TO_MS,
      Math.round(RAIN_COINS * amount),
    );
    const gems = createEmitter(
      GEMS_FROM_MS,
      GEMS_TO_MS,
      Math.round(GEMS * amount),
    );
    const fountains = createEmitter(
      FOUNTAIN_FROM_MS,
      FOUNTAIN_TO_MS,
      Math.round(FOUNTAIN_COINS * amount),
    );
    const sweep = createCues(RING_SWEEP_MS);
    const flash = createCues([RING_FLASH_MS]);
    // Where the rain falls: steps of the golden ratio spread it evenly, so
    // no two pieces in a row share a column and no gap stays open.
    let column = rand();
    let gemHue = Math.floor(rand() * GEM_HUES.length);

    function nextColumn(e: SceneEnv): number {
      column = (column + 0.618034) % 1;
      return (0.03 + 0.94 * column) * e.w;
    }

    return {
      live: () => n + twinkles + sparks.live(),
      frame(ctx, t, dtMs, e) {
        const dt = dtMs / 1000;
        const p = pixel(e);
        const u = p / 3;
        const cx = e.w / 2;
        const cy = e.h * CENTRE_Y;

        while (pop.next(t) >= 0)
          sparks.ring(
            cx,
            cy,
            POP_SPARKS,
            420 * u,
            980 * u,
            POP_SPARK_MS,
            3 * p,
          );
        for (let k = rain.due(t); k > 0; k--) {
          const big = rand() < BIG_SHARE ? 1 : 0;
          drop(
            0,
            nextColumn(e),
            -(COIN_HALF + 1) * (p + big),
            between(rand, -0.04, 0.04) * e.w,
            between(rand, 0.1, 0.35) * e.h,
            p + big,
            rand() < 0.65 ? 2 : 1,
          );
        }
        for (let k = gems.due(t); k > 0; k--) {
          gemHue = (gemHue + 1) % GEM_HUES.length;
          drop(
            1 + gemHue,
            nextColumn(e),
            -(GEM_HALF + 1) * p,
            between(rand, -0.03, 0.03) * e.w,
            between(rand, 0.05, 0.2) * e.h,
            p,
            1,
          );
        }
        for (let k = fountains.due(t); k > 0; k--) {
          // One coin from each side, up and inward.
          for (let side = -1; side <= 1; side += 2) {
            drop(
              0,
              side === 1 ? -COIN_HALF * p : e.w + COIN_HALF * p,
              e.h * FOUNTAIN_Y + between(rand, -2, 2) * p,
              side * between(rand, 0.06, 0.26) * e.w,
              -between(rand, 0.95, 1.5) * e.h,
              p,
              rand() < 0.4 ? 2 : 1,
            );
          }
        }
        for (let k = sweep.next(t); k >= 0; k = sweep.next(t))
          ringPoint(e, k, RING_SWEEP_TWINKLE_MS, false);
        while (flash.next(t) >= 0) {
          for (let k = 0; k < RING_POINTS; k++)
            ringPoint(e, k, RING_FLASH_TWINKLE_MS, true);
        }

        if (dt > 0) {
          stepLoot(dt, e);
          stepTwinkles(dt);
        }
        sparks.step(dtMs, e);

        // Light first, then the loot, the twinkles on top.
        const glow = progress(t, 0, EDGE_GLOW_MS);
        if (glow < 1) {
          const pulse = Math.sin(glow * Math.PI);
          edges.draw(ctx, e, 0.2 * pulse, GLOW_EDGES);
        }
        const reach = Math.min(e.w, e.h);
        drawShockwave(
          ctx,
          cx,
          cy,
          progress(t, 0, POP_RING_MS),
          reach * 0.48,
          gold,
          3 * p,
        );
        drawShockwave(
          ctx,
          cx,
          cy,
          progress(t, POP_RING_LAG_MS, POP_RING_LAG_MS + POP_RING_MS),
          reach * 0.32,
          amber,
          2 * p,
        );
        sparks.draw(ctx, e);
        drawLoot(ctx, e.dpr);
        drawTwinkles(ctx, e.dpr);
      },
    };
  },
};
