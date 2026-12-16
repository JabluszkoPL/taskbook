/**
 * "Fireworks finale": a night of fireworks that still reads on a light
 * panel.
 *
 * The window frame glows in the accent colour and beats with every burst.
 * Seven shells rise from the bottom edge on ember trails and burst one
 * after another, high up and out at the sides so the banner stays clear:
 * rings, a slow gold willow and two crackling shells whose stars pop into
 * embers as they die. Ribbon streamers swoop in from the two top corners,
 * twisting as they fall. Two big double rings close the show.
 *
 * No additive blending: on a light panel it washes everything out. A star
 * is a short streak in one palette colour over a slightly darker outline,
 * with a light core at its head, so it holds on both themes. The engine
 * clears the canvas every frame, so trails are particles and streaks, not
 * a slow fade of old frames.
 *
 * Follows scenes/cannons.ts: constants on top, everything allocated in
 * `start`, pools stepped and drawn every frame. The star and ribbon pools
 * are local because no other scene needs them.
 */
import {
  between,
  clamp01,
  createCues,
  createEdgeGlow,
  createGlow,
  createSparks,
  deg,
  drawShockwave,
  easeOutCubic,
  lerp,
  mix,
  progress,
  type Scene,
  type SceneEnv,
} from "../engine";

const DURATION_MS = 4400;
const TAU = Math.PI * 2;

// --- the show ---

/** Indices into the scene's colours, in the order `start` builds them. */
const HOT = 0;
const GOLD = 1;
const BLUE = 2;
const PURPLE = 3;
const TEAL = 4;
const ROSE = 5;
const ORANGE = 6;

/** What a shell does at the top of its climb. */
const RING = 0;
const WILLOW = 1;
const CRACKLE = 2;
const FINALE = 3;

/**
 * Every shell: when it leaves the bottom edge and where it bursts, as
 * shares of the window. The banner sits in the middle, so bursts go along
 * the top and low on the two sides.
 */
const SHELLS = [
  { at: 0, x: 0.17, y: 0.25, kind: RING, color: HOT },
  { at: 170, x: 0.83, y: 0.22, kind: RING, color: BLUE },
  { at: 360, x: 0.5, y: 0.15, kind: CRACKLE, color: PURPLE },
  { at: 560, x: 0.1, y: 0.63, kind: RING, color: TEAL },
  { at: 780, x: 0.9, y: 0.61, kind: RING, color: ROSE },
  { at: 1000, x: 0.31, y: 0.19, kind: WILLOW, color: GOLD },
  { at: 1220, x: 0.69, y: 0.2, kind: CRACKLE, color: ORANGE },
  { at: 1760, x: 0.25, y: 0.23, kind: FINALE, color: HOT },
  { at: 1850, x: 0.75, y: 0.21, kind: FINALE, color: GOLD },
] as const;

/** How long a shell climbs. */
const RISE_MIN_MS = 640;
const RISE_MAX_MS = 760;
const FINALE_RISE_MS = 780;
/** A burst point moves this share of the window from its plan, at most. */
const JITTER_X = 0.03;
const JITTER_Y = 0.02;
/** A shell leaves the edge this share of the width off its burst point. */
const LEAN = 0.07;
const WOBBLE_PX = 5;
/**
 * A climbing shell is a comet: this many stretches of its own path, each
 * this long, thinner the further back they are.
 */
const COMET_PARTS = 5;
const COMET_PART_MS = 30;
const COMET_WIDTH = 4.6;
const COMET_MS = COMET_PARTS * COMET_PART_MS;
const EMBER_EVERY_MS = 30;

/** Stars per burst; a small window gets fewer (see `density`). */
const RING_STARS = 36;
const RING_INNER_STARS = 10;
const WILLOW_STARS = 44;
const CRACKLE_STARS = 40;
const FINALE_OUTER_STARS = 56;
const FINALE_INNER_STARS = 32;
/** This share of a crackling shell's stars pops into embers. */
const POP_SHARE = 0.55;
const POP_EMBERS = 3;

const FLASH_MS = 170;
const FLASH_RADIUS = 150;
const FINALE_FLASH_RADIUS = 250;
const WAVE_MS = 520;
const WAVE_RADIUS = 160;
const FINALE_WAVE_RADIUS = 250;

/** The frame: a slow beat, a kick for every burst, gold for the finale. */
const EDGE_DEPTH = 90;
const EDGE_BASE = 0.28;
const EDGE_BEAT_HZ = 1.15;
const EDGE_KICK = 0.22;
const EDGE_KICK_MS = 420;
const EDGE_FINALE_KICK = 0.26;
/** The most either light may reach, however many kicks pile up. */
const EDGE_MAX = 0.55;
const EDGE_FINALE_MAX = 0.36;
const EDGE_IN_MS = 300;
const EDGE_OUT_FROM_MS = 3300;
const EDGE_OUT_TO_MS = 3900;

/** Streamers: two waves from the top corners, the angles below level. */
const RIBBON_WAVES_MS = [280, 1480] as const;
const RIBBON_AIMS = [
  [deg(15), deg(33), deg(52)],
  [deg(23), deg(44)],
] as const;
const RIBBON_COLORS = [
  [HOT, GOLD, PURPLE],
  [BLUE, ROSE],
] as const;
const RIBBON_SPEED_MIN = 760;
const RIBBON_SPEED_MAX = 1160;
const RIBBON_WIDTH = 7.5;

// The four caps add up to PARTICLE_CAP. Measured over a run: about 320
// alive at the second finale burst, 285 of them stars. Climbing shells
// shed about 13 embers each, four at a time.
const STAR_CAP = 300;
const TRAIL_CAP = 54;
const POP_CAP = 36;
const RIBBON_CAP = 10;

/**
 * The scene's unit: 1 in a window whose short side is 800 px. Speeds,
 * reaches and gravity are multiplied by it, so a burst covers the same
 * share of a small window and of a large one.
 */
function unit(env: SceneEnv): number {
  return Math.min(1.75, Math.max(0.5, Math.min(env.w, env.h) / 800));
}

/** Line widths grow more slowly than distances. */
function thickness(u: number): number {
  return 0.44 + 0.52 * u;
}

/** A small window gets fewer stars per burst, not a solid disc. */
function density(env: SceneEnv): number {
  return Math.min(1, Math.max(0.65, Math.min(env.w, env.h) / 800));
}

// --- stars ---

/** How a star flies; also the index into the tables below. */
const STAR_RING = 0;
const STAR_WILLOW = 1;
const STAR_CRACKLE = 2;
/** A crackle star that pops into embers when it dies. */
const STAR_POPPER = 3;

/** px/s^2 at unit 1, by kind. */
const STAR_GRAVITY = [220, 320, 240, 240] as const;
/** Speed lost per second, by kind: reach is launch speed over this. */
const STAR_DRAG = [2.4, 1.4, 2.8, 2.8] as const;
/** Seconds of its own path a star's streak covers, by kind. */
const STAR_TAIL = [0.05, 0.11, 0.035, 0.035] as const;
/** A star flickers over this last share of its life. */
const STAR_FLICKER = 0.3;
const STAR_FLICKER_RATE = 42;
const STAR_OUTLINE = 1.6;

interface Stars {
  live(): number;
  /** One star; `lifeMs` long, `size` px wide. False when the pool is full. */
  spawn(
    x: number,
    y: number,
    vx: number,
    vy: number,
    lifeMs: number,
    size: number,
    color: number,
    kind: number,
  ): boolean;
  /** Move every star by `dt` ms; `u` is the scene's unit. */
  step(dt: number, env: SceneEnv, u: number): void;
  draw(ctx: CanvasRenderingContext2D): void;
}

/**
 * Firework stars: they leave the burst fast, lose their speed to the air,
 * sink a little and flicker out. `pop` is told where a popper died.
 */
function createStars(
  cap: number,
  rand: () => number,
  bodies: readonly string[],
  outlines: readonly string[],
  cores: readonly string[],
  pop: (x: number, y: number) => void,
): Stars {
  const x = new Float32Array(cap);
  const y = new Float32Array(cap);
  const vx = new Float32Array(cap);
  const vy = new Float32Array(cap);
  const age = new Float32Array(cap);
  const life = new Float32Array(cap);
  const size = new Float32Array(cap);
  const phase = new Float32Array(cap);
  const color = new Uint8Array(cap);
  const kind = new Uint8Array(cap);
  // Worked out once per frame, used by the three drawing passes.
  const alpha = new Float32Array(cap);
  const wide = new Float32Array(cap);
  const tx = new Float32Array(cap);
  const ty = new Float32Array(cap);
  const drags = new Float32Array(STAR_DRAG.length);
  let n = 0;

  return {
    live: () => n,
    spawn(px, py, pvx, pvy, lifeMs, px2, c, k) {
      if (n >= cap || !(lifeMs > 0)) return false;
      const i = n++;
      x[i] = px;
      y[i] = py;
      vx[i] = pvx;
      vy[i] = pvy;
      age[i] = 0;
      life[i] = lifeMs / 1000;
      size[i] = px2;
      phase[i] = rand() * TAU;
      color[i] = c % bodies.length;
      kind[i] = k;
      return true;
    },
    step(dtMs, e, u) {
      const dt = dtMs / 1000;
      if (dt <= 0) return;
      for (let k = 0; k < drags.length; k++)
        drags[k] = Math.exp(-STAR_DRAG[k]! * dt);
      const floor = e.h + 60;
      for (let i = 0; i < n; i++) {
        const k = kind[i]!;
        const drag = drags[k]!;
        vx[i] = vx[i]! * drag;
        vy[i] = (vy[i]! + STAR_GRAVITY[k]! * u * dt) * drag;
        x[i] = x[i]! + vx[i]! * dt;
        y[i] = y[i]! + vy[i]! * dt;
        age[i] = age[i]! + dt;
        const spent = age[i]! >= life[i]!;
        if (!spent && y[i]! <= floor) continue;
        const popX = x[i]!;
        const popY = y[i]!;
        n -= 1;
        if (i < n) {
          x[i] = x[n]!;
          y[i] = y[n]!;
          vx[i] = vx[n]!;
          vy[i] = vy[n]!;
          age[i] = age[n]!;
          life[i] = life[n]!;
          size[i] = size[n]!;
          phase[i] = phase[n]!;
          color[i] = color[n]!;
          kind[i] = kind[n]!;
        }
        i -= 1;
        if (spent && k === STAR_POPPER) pop(popX, popY);
      }
    },
    draw(ctx) {
      if (n === 0) return;
      for (let i = 0; i < n; i++) {
        const left = clamp01(1 - age[i]! / life[i]!);
        let a = left * Math.sqrt(left);
        if (left < STAR_FLICKER) {
          const wave = Math.sin(age[i]! * STAR_FLICKER_RATE + phase[i]!);
          a *= 0.5 + 0.5 * Math.abs(wave);
        }
        alpha[i] = a;
        wide[i] = size[i]! * (0.45 + 0.55 * left);
        const tail = STAR_TAIL[kind[i]!]!;
        tx[i] = x[i]! - vx[i]! * tail;
        ty[i] = y[i]! - vy[i]! * tail;
      }
      ctx.lineCap = "round";
      // Outlines under every streak, then the streaks, then the cores.
      for (let pass = 0; pass < 2; pass++) {
        const styles = pass === 0 ? outlines : bodies;
        const extra = pass === 0 ? STAR_OUTLINE : 0;
        let style = -1;
        for (let i = 0; i < n; i++) {
          ctx.globalAlpha = alpha[i]!;
          if (color[i] !== style) {
            style = color[i]!;
            ctx.strokeStyle = styles[style]!;
          }
          ctx.lineWidth = wide[i]! + extra;
          ctx.beginPath();
          ctx.moveTo(tx[i]!, ty[i]!);
          ctx.lineTo(x[i]!, y[i]!);
          ctx.stroke();
        }
      }
      let style = -1;
      for (let i = 0; i < n; i++) {
        ctx.globalAlpha = alpha[i]!;
        if (color[i] !== style) {
          style = color[i]!;
          ctx.fillStyle = cores[style]!;
        }
        ctx.beginPath();
        ctx.arc(x[i]!, y[i]!, wide[i]! * 0.3, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
  };
}

// --- ribbons ---

/** Tail points kept per ribbon, one sampled every RIBBON_SAMPLE_MS. */
const RIBBON_POINTS = 14;
const RIBBON_SAMPLE_MS = 30;
const RIBBON_GRAVITY = 500;
const RIBBON_DRAG = 1.2;
/** The head weaves this far either side of its path, at unit 1. */
const RIBBON_SWAY_PX = 34;
const RIBBON_SWAY_HZ = 2.5;
const RIBBON_SWAY_IN_MS = 250;
const RIBBON_LIFE_MS = 2600;
const RIBBON_FADE_MS = 500;
/** The ribbon turns this much from one tail point to the next... */
const RIBBON_TWIST = 0.55;
/** ...and the turns run down it at this rate, in radians per second. */
const RIBBON_TWIST_RATE = 6;
/** The tail end is this share of the head's width. */
const RIBBON_TIP = 0.12;

interface Ribbons {
  live(): number;
  /** One ribbon from (x, y) at (vx, vy) px/s, `width` px across. */
  launch(
    x: number,
    y: number,
    vx: number,
    vy: number,
    width: number,
    sway: number,
    color: number,
  ): boolean;
  /** Move every ribbon by `dt` ms; `u` is the scene's unit. */
  step(dt: number, u: number): void;
  draw(ctx: CanvasRenderingContext2D): void;
}

/**
 * Paper streamers: a head that flies in an arc and weaves, and a tail made
 * of where the head has been, drawn as one strip that tapers to its end.
 * The strip twists, showing its darker back between the turns.
 */
function createRibbons(
  cap: number,
  rand: () => number,
  fronts: readonly string[],
  backs: readonly string[],
): Ribbons {
  const points = RIBBON_POINTS;
  const on = new Uint8Array(cap);
  const x = new Float32Array(cap);
  const y = new Float32Array(cap);
  const vx = new Float32Array(cap);
  const vy = new Float32Array(cap);
  const age = new Float32Array(cap);
  const phase = new Float32Array(cap);
  const twist = new Float32Array(cap);
  const width = new Float32Array(cap);
  const sway = new Float32Array(cap);
  const color = new Uint8Array(cap);
  // The head as drawn (path plus weave) and the tail behind it, newest
  // point first.
  const headX = new Float32Array(cap);
  const headY = new Float32Array(cap);
  const tailX = new Float32Array(cap * points);
  const tailY = new Float32Array(cap * points);
  const kept = new Uint8Array(cap);
  const since = new Float32Array(cap);
  // One ribbon's centre line and its two edges, rebuilt for each draw.
  const px = new Float32Array(points + 1);
  const py = new Float32Array(points + 1);
  const lx = new Float32Array(points + 1);
  const ly = new Float32Array(points + 1);
  const rx = new Float32Array(points + 1);
  const ry = new Float32Array(points + 1);
  const face = new Uint8Array(points + 1);
  let n = 0;

  return {
    live: () => n,
    launch(px0, py0, pvx, pvy, wide, weave, c) {
      const r = on.indexOf(0);
      if (r < 0) return false;
      on[r] = 1;
      n += 1;
      x[r] = px0;
      y[r] = py0;
      vx[r] = pvx;
      vy[r] = pvy;
      age[r] = 0;
      phase[r] = rand() * TAU;
      twist[r] = rand() * TAU;
      width[r] = wide;
      sway[r] = weave;
      color[r] = c % fronts.length;
      headX[r] = px0;
      headY[r] = py0;
      kept[r] = 0;
      since[r] = 0;
      return true;
    },
    step(dtMs, u) {
      const dt = dtMs / 1000;
      if (dt <= 0) return;
      const drag = Math.exp(-RIBBON_DRAG * dt);
      for (let r = 0; r < cap; r++) {
        if (!on[r]) continue;
        age[r] = age[r]! + dtMs;
        if (age[r]! >= RIBBON_LIFE_MS) {
          on[r] = 0;
          n -= 1;
          continue;
        }
        // Where the head was goes into the tail before the head moves.
        since[r] = since[r]! + dtMs;
        if (since[r]! >= RIBBON_SAMPLE_MS) {
          since[r] = since[r]! % RIBBON_SAMPLE_MS;
          const o = r * points;
          tailX.copyWithin(o + 1, o, o + points - 1);
          tailY.copyWithin(o + 1, o, o + points - 1);
          tailX[o] = headX[r]!;
          tailY[o] = headY[r]!;
          if (kept[r]! < points) kept[r] = kept[r]! + 1;
        }
        const pvx = vx[r]! * drag;
        const pvy = (vy[r]! + RIBBON_GRAVITY * u * dt) * drag;
        vx[r] = pvx;
        vy[r] = pvy;
        x[r] = x[r]! + pvx * dt;
        y[r] = y[r]! + pvy * dt;
        phase[r] = phase[r]! + TAU * RIBBON_SWAY_HZ * dt;
        // The weave is across the direction of travel.
        const speed = Math.hypot(pvx, pvy);
        const grown = Math.min(1, age[r]! / RIBBON_SWAY_IN_MS);
        const lean =
          speed > 1 ? (Math.sin(phase[r]!) * sway[r]! * grown) / speed : 0;
        headX[r] = x[r]! - pvy * lean;
        headY[r] = y[r]! + pvx * lean;
      }
    },
    draw(ctx) {
      if (n === 0) return;
      for (let r = 0; r < cap; r++) {
        if (!on[r] || kept[r] === 0) continue;
        const m = kept[r]! + 1;
        const o = r * points;
        px[0] = headX[r]!;
        py[0] = headY[r]!;
        for (let k = 1; k < m; k++) {
          px[k] = tailX[o + k - 1]!;
          py[k] = tailY[o + k - 1]!;
        }
        if (m > points) {
          // A full tail: its end slides up between samples, not in steps.
          const f = clamp01(since[r]! / RIBBON_SAMPLE_MS);
          px[m - 1] = lerp(px[m - 1]!, px[m - 2]!, f);
          py[m - 1] = lerp(py[m - 1]!, py[m - 2]!, f);
        }
        const half = width[r]! / 2;
        const turn = twist[r]! + (age[r]! / 1000) * RIBBON_TWIST_RATE;
        let nx = 0;
        let ny = 0;
        for (let i = 0; i < m; i++) {
          const a = i > 0 ? i - 1 : 0;
          const b = i < m - 1 ? i + 1 : m - 1;
          const dx = px[a]! - px[b]!;
          const dy = py[a]! - py[b]!;
          const len = Math.hypot(dx, dy);
          // Two points on one spot: keep the last normal.
          if (len > 0.001) {
            nx = -dy / len;
            ny = dx / len;
          }
          const side = Math.cos(turn + i * RIBBON_TWIST);
          const reach =
            half *
            lerp(1, RIBBON_TIP, i / (m - 1)) *
            (0.3 + 0.7 * Math.abs(side));
          lx[i] = px[i]! + nx * reach;
          ly[i] = py[i]! + ny * reach;
          rx[i] = px[i]! - nx * reach;
          ry[i] = py[i]! - ny * reach;
          face[i] = side >= 0 ? 1 : 0;
        }
        const left = RIBBON_LIFE_MS - age[r]!;
        ctx.globalAlpha = clamp01(left / RIBBON_FADE_MS);
        // A stretch that shows the same side is filled as one shape.
        let from = 0;
        for (let i = 1; i < m; i++) {
          if (i < m - 1 && face[i] === face[from]) continue;
          ctx.fillStyle = face[from] ? fronts[color[r]!]! : backs[color[r]!]!;
          // Down one edge and back up the other, rounding every corner:
          // each inner point bends a curve that ends halfway to the next.
          ctx.beginPath();
          ctx.moveTo(lx[from]!, ly[from]!);
          for (let k = from + 1; k < i; k++) {
            const midX = (lx[k]! + lx[k + 1]!) / 2;
            const midY = (ly[k]! + ly[k + 1]!) / 2;
            ctx.quadraticCurveTo(lx[k]!, ly[k]!, midX, midY);
          }
          ctx.lineTo(lx[i]!, ly[i]!);
          ctx.lineTo(rx[i]!, ry[i]!);
          for (let k = i - 1; k > from; k--) {
            const midX = (rx[k]! + rx[k - 1]!) / 2;
            const midY = (ry[k]! + ry[k - 1]!) / 2;
            ctx.quadraticCurveTo(rx[k]!, ry[k]!, midX, midY);
          }
          ctx.lineTo(rx[from]!, ry[from]!);
          ctx.closePath();
          ctx.fill();
          from = i;
        }
      }
      ctx.globalAlpha = 1;
    },
  };
}

// --- the scene ---

const WAITING = 0;
const RISING = 1;
const BURST = 2;

export const fireworks: Scene = {
  durationMs: DURATION_MS,
  headline: "On fire!",
  start(env) {
    const { palette, rand } = env;
    const cat = (i: number): string => palette.cats[i % palette.cats.length]!;
    // In the order of HOT, GOLD, BLUE, PURPLE, TEAL, ROSE, ORANGE.
    const colors = [
      palette.hot,
      palette.gold,
      cat(1),
      palette.purple,
      cat(5),
      cat(3),
      cat(8),
    ];
    const outlines = colors.map((c) => mix(c, palette.ink, 0.34));
    const cores = colors.map((c) => mix(c, palette.light, 0.72));
    const flashes = colors.map((c) => createGlow(mix(c, palette.light, 0.25)));
    // The hot heart of a burst: the glint, which a light panel shows too.
    const flare = createGlow(palette.glint);
    const embers = [
      palette.gold,
      mix(palette.gold, palette.hot, 0.5),
      palette.hot,
    ];

    // Set every frame; the pop callback reads it.
    let u = unit(env);
    const trail = createSparks(env, {
      cap: TRAIL_CAP,
      colors: embers,
      gravity: 260,
      drag: 2,
    });
    const pops = createSparks(env, {
      cap: POP_CAP,
      colors: embers,
      gravity: 160,
      drag: 3,
    });
    const stars = createStars(
      STAR_CAP,
      rand,
      colors,
      outlines,
      cores,
      (x, y) => {
        for (let k = 0; k < POP_EMBERS; k++) {
          const a = rand() * TAU;
          const v = between(rand, 60, 150) * u;
          pops.spawn(
            x,
            y,
            Math.cos(a) * v,
            Math.sin(a) * v,
            between(rand, 220, 380),
            between(rand, 3.4, 5) * thickness(u),
          );
        }
      },
    );
    const ribbons = createRibbons(RIBBON_CAP, rand, colors, outlines);
    const depth = Math.round(EDGE_DEPTH * u);
    const edges = createEdgeGlow(palette.accent, depth);
    const finaleEdges = createEdgeGlow(palette.gold, Math.round(depth * 1.3));
    const waves = createCues(RIBBON_WAVES_MS);

    // Each shell's own path, fixed now so a replay is the same show.
    const count = SHELLS.length;
    const state = new Uint8Array(count);
    const burstAt = new Float32Array(count);
    const toX = new Float32Array(count);
    const toY = new Float32Array(count);
    const fromX = new Float32Array(count);
    const shed = new Int16Array(count);
    for (let i = 0; i < count; i++) {
      const plan = SHELLS[i]!;
      const rise =
        plan.kind === FINALE
          ? FINALE_RISE_MS
          : between(rand, RISE_MIN_MS, RISE_MAX_MS);
      burstAt[i] = plan.at + rise;
      toX[i] = plan.x + between(rand, -JITTER_X, JITTER_X);
      toY[i] = plan.y + between(rand, -JITTER_Y, JITTER_Y);
      // Shells lean in from further out, the middle one from either side.
      const out =
        plan.x === 0.5 ? (rand() < 0.5 ? -1 : 1) : plan.x < 0.5 ? -1 : 1;
      fromX[i] = toX[i]! + out * LEAN * between(rand, 0.4, 1);
    }

    /** Where shell `i` is on its climb at time `at`. */
    function shellX(i: number, at: number, e: SceneEnv): number {
      const p = easeOutCubic(progress(at, SHELLS[i]!.at, burstAt[i]!));
      const wobble = Math.sin(p * 7 + i) * WOBBLE_PX * u * (1 - p);
      return lerp(fromX[i]!, toX[i]!, p) * e.w + wobble;
    }
    function shellY(i: number, at: number, e: SceneEnv): number {
      const p = easeOutCubic(progress(at, SHELLS[i]!.at, burstAt[i]!));
      return lerp(e.h + 14, toY[i]! * e.h, p);
    }

    /** `n` stars from one point, evenly around, each a little off. */
    function spray(
      x: number,
      y: number,
      n: number,
      speedMin: number,
      speedMax: number,
      lifeMin: number,
      lifeMax: number,
      size: number,
      color: number,
      kind: number,
    ): void {
      const turn = rand() * TAU;
      for (let k = 0; k < n; k++) {
        const a = turn + (k / n) * TAU + (rand() - 0.5) * 0.25;
        const v = between(rand, speedMin, speedMax) * u;
        const star =
          kind === STAR_CRACKLE && rand() < POP_SHARE ? STAR_POPPER : kind;
        stars.spawn(
          x,
          y,
          Math.cos(a) * v,
          Math.sin(a) * v,
          between(rand, lifeMin, lifeMax),
          size * thickness(u),
          color,
          star,
        );
      }
    }

    function burst(i: number, e: SceneEnv): void {
      const plan = SHELLS[i]!;
      const x = toX[i]! * e.w;
      const y = toY[i]! * e.h;
      const d = density(e);
      const c = plan.color;
      if (plan.kind === RING) {
        const n = Math.round(RING_STARS * d);
        const inner = Math.round(RING_INNER_STARS * d);
        spray(x, y, n, 380, 460, 900, 1300, 3.6, c, STAR_RING);
        spray(x, y, inner, 120, 300, 700, 1100, 3, c, STAR_RING);
      } else if (plan.kind === WILLOW) {
        const n = Math.round(WILLOW_STARS * d);
        spray(x, y, n, 150, 290, 1450, 1800, 3.2, GOLD, STAR_WILLOW);
      } else if (plan.kind === CRACKLE) {
        const n = Math.round(CRACKLE_STARS * d);
        spray(x, y, n, 240, 450, 520, 1100, 3.2, c, STAR_CRACKLE);
      } else {
        const n = Math.round(FINALE_OUTER_STARS * d);
        const inner = Math.round(FINALE_INNER_STARS * d);
        const second = c === HOT ? GOLD : HOT;
        spray(x, y, n, 520, 610, 1100, 1450, 4.2, c, STAR_RING);
        spray(x, y, inner, 230, 330, 950, 1300, 3.4, second, STAR_RING);
      }
    }

    function streamers(wave: number, e: SceneEnv): void {
      const aims = RIBBON_AIMS[wave]!;
      const hues = RIBBON_COLORS[wave]!;
      for (let side = 0; side < 2; side++) {
        for (let k = 0; k < aims.length; k++) {
          // Down and inward: mirrored for the right corner.
          const aim = aims[k]! + between(rand, -0.06, 0.06);
          const angle = side === 0 ? aim : Math.PI - aim;
          const v = between(rand, RIBBON_SPEED_MIN, RIBBON_SPEED_MAX) * u;
          ribbons.launch(
            side === 0 ? -12 : e.w + 12,
            -12,
            Math.cos(angle) * v,
            Math.sin(angle) * v,
            RIBBON_WIDTH * thickness(u),
            RIBBON_SWAY_PX * u,
            // The two corners get the wave's colours in opposite order.
            hues[side === 0 ? k : hues.length - 1 - k]!,
          );
        }
      }
    }

    return {
      live: () => stars.live() + trail.live() + pops.live() + ribbons.live(),
      frame(ctx, t, dt, e) {
        u = unit(e);
        const thick = thickness(u);

        for (let i = 0; i < count; i++) {
          if (state[i] === WAITING && t >= SHELLS[i]!.at) state[i] = RISING;
          if (state[i] !== RISING) continue;
          if (t >= burstAt[i]!) {
            state[i] = BURST;
            burst(i, e);
            continue;
          }
          // After a stall only the newest embers are shed. They come off
          // the comet's tail, not its head, so they show beside it.
          const due = Math.floor((t - SHELLS[i]!.at) / EMBER_EVERY_MS);
          const now = Math.min(2, due - shed[i]!);
          shed[i] = due;
          for (let k = 0; k < now; k++) {
            const back = t - between(rand, 0.3, 1) * COMET_MS;
            trail.spawn(
              shellX(i, back, e) + between(rand, -3, 3) * u,
              shellY(i, back, e),
              between(rand, -34, 34) * u,
              between(rand, 30, 130) * u,
              between(rand, 300, 460),
              between(rand, 4, 6.2) * thick,
            );
          }
        }
        for (let i = waves.next(t); i >= 0; i = waves.next(t)) streamers(i, e);

        stars.step(dt, e, u);
        trail.step(dt, e);
        pops.step(dt, e);
        ribbons.step(dt, u);

        // The frame first: a slow beat, kicked by every burst.
        const shown =
          progress(t, 0, EDGE_IN_MS) *
          (1 - progress(t, EDGE_OUT_FROM_MS, EDGE_OUT_TO_MS));
        const beat = Math.sin((t / 1000) * TAU * EDGE_BEAT_HZ);
        let glow = EDGE_BASE * shown * (0.65 + 0.35 * beat);
        let gold = 0;
        for (let i = 0; i < count; i++) {
          if (state[i] !== BURST) continue;
          const k = 1 - progress(t, burstAt[i]!, burstAt[i]! + EDGE_KICK_MS);
          if (k <= 0) continue;
          if (SHELLS[i]!.kind === FINALE) gold += EDGE_FINALE_KICK * k * k;
          else glow += EDGE_KICK * k * k;
        }
        edges.draw(ctx, e, Math.min(EDGE_MAX, glow));
        finaleEdges.draw(ctx, e, Math.min(EDGE_FINALE_MAX, gold));

        // Burst light under everything that flies.
        for (let i = 0; i < count; i++) {
          if (state[i] !== BURST) continue;
          const f = progress(t, burstAt[i]!, burstAt[i]! + FLASH_MS);
          if (f >= 1) continue;
          const big = SHELLS[i]!.kind === FINALE;
          const r =
            (big ? FINALE_FLASH_RADIUS : FLASH_RADIUS) * u * easeOutCubic(f);
          const x = toX[i]! * e.w;
          const y = toY[i]! * e.h;
          flashes[SHELLS[i]!.color]!.draw(ctx, x, y, r, 0.42 * (1 - f));
          flare.draw(ctx, x, y, r * 0.45, 0.7 * (1 - f));
        }

        ribbons.draw(ctx);
        trail.draw(ctx, e);

        // Climbing shells: outlines under the whole comet, then its
        // colour, both from the thin end up to the head, then the core.
        ctx.lineCap = "round";
        for (let i = 0; i < count; i++) {
          if (state[i] !== RISING) continue;
          const c = SHELLS[i]!.color;
          const wide = COMET_WIDTH * thick;
          for (let pass = 0; pass < 2; pass++) {
            ctx.strokeStyle = pass === 0 ? outlines[c]! : colors[c]!;
            const extra = pass === 0 ? STAR_OUTLINE : 0;
            for (let part = COMET_PARTS - 1; part >= 0; part--) {
              const near = t - part * COMET_PART_MS;
              const far = near - COMET_PART_MS;
              ctx.lineWidth = wide * (1 - part / (COMET_PARTS + 0.5)) + extra;
              ctx.beginPath();
              ctx.moveTo(shellX(i, far, e), shellY(i, far, e));
              ctx.lineTo(shellX(i, near, e), shellY(i, near, e));
              ctx.stroke();
            }
          }
          ctx.fillStyle = cores[c]!;
          ctx.beginPath();
          ctx.arc(shellX(i, t, e), shellY(i, t, e), wide * 0.32, 0, TAU);
          ctx.fill();
        }

        stars.draw(ctx);
        pops.draw(ctx, e);

        for (let i = 0; i < count; i++) {
          if (state[i] !== BURST) continue;
          const big = SHELLS[i]!.kind === FINALE;
          drawShockwave(
            ctx,
            toX[i]! * e.w,
            toY[i]! * e.h,
            progress(t, burstAt[i]!, burstAt[i]! + WAVE_MS),
            (big ? FINALE_WAVE_RADIUS : WAVE_RADIUS) * u,
            colors[SHELLS[i]!.color]!,
            big ? 6 : 3,
          );
        }
      },
    };
  },
};
