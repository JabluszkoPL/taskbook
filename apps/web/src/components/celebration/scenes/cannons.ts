/**
 * "Confetti cannons": paper confetti shot in from the window edges.
 *
 * Two cannons, one on each side edge, fire three volleys up and inward,
 * each with a muzzle flash, a few sparks and a ring. Two smaller pops
 * follow from the bottom corners, and a drizzle falls from the top edge so
 * the middle of the window gets its share. The paper loses its speed to
 * the air, then flutters down, spinning and flipping, until it fades.
 *
 * The scene is tuned in a laptop window (REF_W x REF_H) and stretched to
 * the window it plays in, the width and the height each by its own factor:
 * the fans meet in the middle of a wide window and stay under the top edge
 * of a low one. The count is at the particle cap already, so in a larger
 * window the pieces grow instead.
 *
 * This is the reference scene: the other three follow its shape (constants
 * on top, everything allocated in `start`, cues for timed events, pools
 * stepped and drawn every frame).
 */
import {
  between,
  createConfetti,
  createCues,
  createEdgeGlow,
  createEmitter,
  createGlow,
  createSparks,
  deg,
  drawShockwave,
  easeOutCubic,
  mix,
  progress,
  sizeScale,
  type Scene,
  type SceneEnv,
} from "../engine";

const DURATION_MS = 3800;

/** Side cannons: when they fire and what leaves each mouth per volley. */
const VOLLEYS_MS = [0, 180, 360] as const;
const VOLLEY_PIECES = 45;
/** How far down the side edges the mouths sit, as a share of the height. */
const MOUTH_Y = 0.72;
/** The barrels point 60 degrees above the horizontal, into the window. */
const AIM = deg(60);
const SPREAD = deg(27);
/** px/s in the window the scene is tuned in (see `across` and `up`). */
const SPEED_MIN = 1500;
const SPEED_MAX = 3900;

/** Bottom corners: one pop each, a moment after the last volley. */
const CORNERS_MS = [620, 780] as const;
const CORNER_PIECES = 22;
const CORNER_AIM = deg(52);
const CORNER_SPREAD = deg(20);

/** Top edge: a slow fall of single pieces, 44 across a laptop window. */
const DRIZZLE_FROM_MS = 500;
const DRIZZLE_TO_MS = 1900;
const DRIZZLE_PIECES = 44;
/** How fast they set off, in px/s in a window REF_H high. */
const DRIZZLE_SPEED_MIN = 80;
const DRIZZLE_SPEED_MAX = 160;

const FLASH_MS = 160;
const FLASH_RADIUS = 110;
const RING_MS = 450;
const RING_RADIUS = 150;
const MUZZLE_SPARKS = 6;
/** The side edges glow while the cannons fire. */
const EDGE_GLOW_MS = 1100;
const GLOW_EDGES = ["left", "right"] as const;

// 270 from the sides, 44 from the corners, up to 46 from the top; 36 sparks.
const PAPER_CAP = 360;
const SPARK_CAP = 40;
/** Paper never grows past this many times its laptop size. */
const PIECE_SIZE_MAX = 1.8;
/** The smallest window still gets this share of the pieces. */
const DENSITY_MIN = 0.55;
/** What the side cannons and the corners can have in the air at once. */
const CANNON_PIECES = 2 * (VOLLEYS_MS.length * VOLLEY_PIECES + CORNER_PIECES);

/** The laptop window the speeds and counts above are tuned in. */
const REF_W = 1280;
const REF_H = 800;
/** What `sizeScale` gives there: the launch factors below keep it. */
const REF_SCALE = sizeScale({ w: REF_W, h: REF_H });

/**
 * How far the paper is shot sideways: by the window's width, so the two
 * fans reach as far toward the middle of a wide window as of a laptop one.
 */
function across(env: SceneEnv): number {
  return Math.min(2.8, Math.max(0.45, (REF_SCALE * env.w) / REF_W));
}

/**
 * How high it is shot: by the window's height alone. A wide, low window
 * must not send the paper out through its top edge.
 */
function up(env: SceneEnv): number {
  return Math.min(2.2, Math.max(0.45, (REF_SCALE * env.h) / REF_H));
}

/**
 * How fast the paper comes down again: by the window's height too, so it
 * gets as far down a high window before it fades, and a low one is not
 * empty half way through.
 */
function fall(env: SceneEnv): number {
  return Math.min(2.2, Math.max(0.45, env.h / REF_H));
}

/** A window smaller than a laptop screen gets fewer pieces, not a wall. */
function density(env: SceneEnv): number {
  return Math.min(1, Math.max(DENSITY_MIN, (env.w * env.h) / (REF_W * REF_H)));
}

/**
 * The size of a piece, 1 up to a laptop window. A larger window cannot
 * have more pieces (PARTICLE_CAP), so they grow with it and cover the same
 * share of the window: by the square root of its area.
 */
function pieceSize(env: SceneEnv): number {
  const area = (env.w * env.h) / (REF_W * REF_H);
  return Math.min(PIECE_SIZE_MAX, Math.max(1, Math.sqrt(area)));
}

/**
 * Pieces from the top edge: as many per px of width as in a laptop window,
 * within what the pool has left beside the cannons' paper.
 */
function drizzlePieces(env: SceneEnv): number {
  const share = Math.max(DENSITY_MIN, env.w / REF_W);
  return Math.min(
    PAPER_CAP - CANNON_PIECES,
    Math.round(DRIZZLE_PIECES * share),
  );
}

export const cannons: Scene = {
  durationMs: DURATION_MS,
  headline: "Nice streak!",
  start(env) {
    const { palette, rand } = env;
    const paper = createConfetti(env, { cap: PAPER_CAP });
    const sparks = createSparks(env, {
      cap: SPARK_CAP,
      colors: [palette.gold, palette.glint],
      gravity: 500,
      drag: 3,
    });
    const flash = createGlow(mix(palette.gold, palette.light, 0.55));
    const edges = createEdgeGlow(palette.accent, 70);
    const ringColor = mix(palette.gold, palette.light, 0.35);

    const volleys = createCues(VOLLEYS_MS);
    const corners = createCues(CORNERS_MS);
    const drizzle = createEmitter(
      DRIZZLE_FROM_MS,
      DRIZZLE_TO_MS,
      drizzlePieces(env),
    );
    // When each muzzle last fired, for its flash and ring: the two side
    // mouths, then the two bottom corners. Negative: not yet.
    const firedAt = [-1, -1, -1, -1];

    /** One shot from an edge: `side` is 1 on the left, -1 on the right. */
    function fire(
      e: SceneEnv,
      x: number,
      y: number,
      side: 1 | -1,
      aim: number,
      spread: number,
      pieces: number,
      power: number,
    ): void {
      const s = sizeScale(e) * power;
      // Up and inward: mirrored around the vertical for the right edge.
      const angle = side === 1 ? -aim : -Math.PI + aim;
      // The paper: like `paper.burst`, with a factor of its own per axis.
      const sideways = across(e) * power;
      const upward = up(e) * power;
      const size = pieceSize(e);
      for (let k = Math.round(pieces * density(e)); k > 0; k--) {
        const a = angle + (rand() * 2 - 1) * spread;
        const v = between(rand, SPEED_MIN, SPEED_MAX);
        const vx = Math.cos(a) * v * sideways;
        const vy = Math.sin(a) * v * upward;
        if (!paper.spawn(x, y, vx, vy, size)) break;
      }
      // The sparks, like the flash and the ring, go by the window's size.
      for (let i = 0; i < MUZZLE_SPARKS; i++) {
        const a = angle + (rand() * 2 - 1) * spread * 1.3;
        const v = between(rand, 500, 1300) * s;
        sparks.spawn(
          x,
          y,
          Math.cos(a) * v,
          Math.sin(a) * v,
          between(rand, 280, 520),
          between(rand, 3, 5),
        );
      }
    }

    return {
      live: () => paper.live() + sparks.live(),
      frame(ctx, t, dt, e) {
        const mouthY = e.h * MOUTH_Y;

        for (let i = volleys.next(t); i >= 0; i = volleys.next(t)) {
          fire(e, 0, mouthY, 1, AIM, SPREAD, VOLLEY_PIECES, 1);
          fire(e, e.w, mouthY, -1, AIM, SPREAD, VOLLEY_PIECES, 1);
          firedAt[0] = VOLLEYS_MS[i]!;
          firedAt[1] = VOLLEYS_MS[i]!;
        }
        for (let i = corners.next(t); i >= 0; i = corners.next(t)) {
          const side = i === 0 ? 1 : -1;
          const x = side === 1 ? 0 : e.w;
          fire(e, x, e.h, side, CORNER_AIM, CORNER_SPREAD, CORNER_PIECES, 0.8);
          firedAt[2 + i] = CORNERS_MS[i]!;
        }
        for (let k = drizzle.due(t); k > 0; k--) {
          paper.spawn(
            rand() * e.w,
            -20,
            between(rand, -40, 40),
            between(rand, DRIZZLE_SPEED_MIN, DRIZZLE_SPEED_MAX) * fall(e),
            pieceSize(e),
          );
        }

        paper.step(dt, e, fall(e));
        sparks.step(dt, e);

        // Light first, paper on top of it.
        const glow = progress(t, 0, EDGE_GLOW_MS);
        if (glow < 1) {
          const pulse = Math.sin(glow * Math.PI);
          edges.draw(ctx, e, 0.24 * pulse, GLOW_EDGES);
        }
        const s = sizeScale(e);
        for (let m = 0; m < firedAt.length; m++) {
          const at = firedAt[m]!;
          if (at < 0) continue;
          const x = m % 2 === 0 ? 0 : e.w;
          const y = m < 2 ? mouthY : e.h;
          const size = m < 2 ? s : s * 0.75;
          const f = progress(t, at, at + FLASH_MS);
          if (f < 1) {
            const r = FLASH_RADIUS * size * easeOutCubic(f);
            flash.draw(ctx, x, y, r, 0.55 * (1 - f));
          }
          const ring = progress(t, at, at + RING_MS);
          drawShockwave(ctx, x, y, ring, RING_RADIUS * size, ringColor, 6);
        }
        paper.draw(ctx, e);
        sparks.draw(ctx, e);
      },
    };
  },
};
