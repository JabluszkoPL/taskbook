/**
 * "Stage clear": an 8-bit moment drawn on a chunky pixel grid.
 *
 * Square confetti is shot in from the two bottom corners in two volleys.
 * In the bottom right corner a mountain summit slides up, flat colours
 * built from pixel rows, with a flagpole on its top; a pennant carrying a
 * check mark climbs the pole one step per sixteenth note and waves in a
 * three-frame cycle. Three pixel fireworks then pop above it, a row of
 * stars drops in along the top edge and twinkles, and a score in block
 * digits counts up to a hundred points per task. At the end the summit
 * sinks back below the edge.
 *
 * The look: everything is a fillRect on a grid of `unit(env)` pixels, a
 * whole number of device pixels each, so cells meet without seams. No
 * curves, no gradients, no alpha ramps; things blink and step instead of
 * fading and gliding. The art is Taskbook's own (a summit, a pole, a
 * check mark) and is generated below from a few numbers.
 *
 * The DOM banner lies over the canvas and is opaque: fireworks that would
 * pop behind it are moved beside or above it (`placePops`).
 *
 * The times follow the stage fanfare in lib/celebrationSound.ts, whose
 * sixteenth note is 90 ms: the second volley lands on its snare (540 ms),
 * the flag climbs on its notes and the first firework pops on its crash
 * (1620 ms).
 */
import {
  clamp01,
  createCues,
  deg,
  easeOutCubic,
  lerp,
  mix,
  partyColors,
  progress,
  wholePixels,
  type Scene,
  type SceneEnv,
} from "../engine";

const DURATION_MS = 3600;
/** A sixteenth note of the stage fanfare. */
const BEAT_MS = 90;

// --- the pixel grid ---

/** One art pixel ("cell") is this share of the window's short side. */
const UNIT_DIVISOR = 180;
const UNIT_MIN = 2;
const UNIT_MAX = 8;
/** Blinking things are shown on every other tick of this length. */
const BLINK_MS = 45;

/**
 * The side of one cell in CSS px: 4 in an 800 px window, 2 to 8, moved to
 * the nearest whole number of device pixels. Everything is drawn at whole
 * cells from the origin, so at a pixel ratio like 1.1 the rectangles still
 * end on device pixels and no page shows through between two of them.
 */
function unit(env: SceneEnv): number {
  const u = Math.round(Math.min(env.w, env.h) / UNIT_DIVISOR);
  return wholePixels(Math.min(UNIT_MAX, Math.max(UNIT_MIN, u)), env.dpr);
}

function snap(v: number, u: number): number {
  return Math.round(v / u) * u;
}

/** Flat pixel art as runs of cells, in cells, sorted by tone. */
interface Sprite {
  n: number;
  tone: Uint8Array;
  x: Uint8Array;
  y: Uint8Array;
  len: Uint8Array;
}

/**
 * Run-length encode a picture given cell by cell (tone 0 is empty). Runs
 * lie along the rows, or along the columns when `upright`.
 */
function encode(
  cols: number,
  rows: number,
  toneAt: (col: number, row: number) => number,
  upright = false,
): Sprite {
  const runs: [tone: number, x: number, y: number, len: number][] = [];
  const lines = upright ? cols : rows;
  const cells = upright ? rows : cols;
  for (let a = 0; a < lines; a++) {
    let tone = 0;
    let from = 0;
    for (let b = 0; b <= cells; b++) {
      const next = b === cells ? 0 : upright ? toneAt(a, b) : toneAt(b, a);
      if (next === tone) continue;
      if (tone !== 0)
        runs.push(
          upright ? [tone, a, from, b - from] : [tone, from, a, b - from],
        );
      tone = next;
      from = b;
    }
  }
  // Array.prototype.sort is stable: runs of one tone keep their order.
  runs.sort((p, q) => p[0] - q[0]);
  return {
    n: runs.length,
    tone: Uint8Array.from(runs, (r) => r[0]),
    x: Uint8Array.from(runs, (r) => r[1]),
    y: Uint8Array.from(runs, (r) => r[2]),
    len: Uint8Array.from(runs, (r) => r[3]),
  };
}

// --- the summit ---

const SUMMIT_COLS = 96;
const SUMMIT_ROWS = 46;
/**
 * The skyline from left to right as [column, height in cells], joined by
 * straight slopes: a long left flank, the flat top the pole stands on, a
 * saddle and a lower second peak. The right end runs off the window.
 */
const SKYLINE: readonly (readonly [number, number])[] = [
  [0, 2],
  [12, 5],
  [22, 11],
  [30, 19],
  [36, 28],
  [41, 38],
  [44, 46],
  [47, 46],
  [50, 39],
  [54, 32],
  [58, 28],
  [64, 34],
  [68, 29],
  [74, 24],
  [84, 19],
  [95, 13],
];
/** Added to the slopes column by column, so they read as rock. */
const CRAG = [0, 1, 1, 0, -1, 0, 1, 0, 0, -1] as const;
/** Moves the lines between light and shade sideways, row by row. */
const ZIG = [0, 1, 0, -1] as const;
/** How far past its line the snow reaches down, column by column. */
const DRIP = [0, 3, -1, 2, -2] as const;
/** Snow lies on the main peak down to this row, on the second to that. */
const SNOW_ROWS = 12;
const SECOND_SNOW_ROWS = 15;
/** The pole stands on this column of the flat top and the next one. */
const POLE_COL = 45;
/** The bottom of the saddle, and the top of the second peak past it. */
const SADDLE_COL = 58;
const SECOND_PEAK_COL = 64;

const EDGE = 1;
const ROCK = 2;
const ROCK_SHADE = 3;
const ROCK_RIM = 4;
const SNOW = 5;
const SNOW_SHADE = 6;

function buildSummit(): Sprite {
  const heights = new Uint8Array(SUMMIT_COLS);
  for (let c = 0, i = 0; c < SUMMIT_COLS; c++) {
    while (i < SKYLINE.length - 2 && c > SKYLINE[i + 1]![0]) i += 1;
    const [c0, h0] = SKYLINE[i]!;
    const [c1, h1] = SKYLINE[i + 1]!;
    const h = h0 + ((h1 - h0) * (c - c0)) / (c1 - c0);
    const crag = h0 === h1 ? 0 : CRAG[c % CRAG.length]!;
    heights[c] = Math.min(SUMMIT_ROWS, Math.max(1, Math.round(h) + crag));
  }
  /** Rock at this cell? Past the sides the mountain goes on. */
  const solid = (c: number, r: number): boolean =>
    c < 0 || c >= SUMMIT_COLS || SUMMIT_ROWS - r <= heights[c]!;
  // Light comes from the left: the right side of each peak is in shade,
  // and under the dark skyline the left flank catches a rim of light.
  return encode(SUMMIT_COLS, SUMMIT_ROWS, (c, r) => {
    if (!solid(c, r)) return 0;
    if (!solid(c, r - 1) || !solid(c - 1, r) || !solid(c + 1, r)) return EDGE;
    const depth = r - (SUMMIT_ROWS - heights[c]!);
    const zig = ZIG[r % ZIG.length]!;
    const ridge = POLE_COL + 1 + Math.floor(r * 0.15) + zig;
    const gully = SADDLE_COL - Math.floor(Math.max(0, r - 18) * 0.2);
    const secondRidge =
      SECOND_PEAK_COL + 1 + Math.floor(Math.max(0, r - 12) * 0.5) + zig;
    const shade = (c > ridge && c < gully) || c > secondRidge;
    const drip = DRIP[c % DRIP.length]!;
    const snow =
      r < SNOW_ROWS + drip ||
      (c >= SADDLE_COL && r < SECOND_SNOW_ROWS + (drip > 0 ? 1 : 0));
    if (snow) return shade ? SNOW_SHADE : SNOW;
    if (shade) return ROCK_SHADE;
    if (depth < 3 && c < POLE_COL) return ROCK_RIM;
    // A few flecks of shade on the lit rock, two cells long.
    return depth > 4 && (c * 7 + r * 13) % 41 < 2 && r % 3 === 0
      ? ROCK_SHADE
      : ROCK;
  });
}

const SUMMIT = buildSummit();

// --- the pole and the pennant ---

/** The pole, in cells above the summit; a cap of two more sits on top. */
const POLE_ROWS = 38;
const FLAG_COLS = 22;
const FLAG_ROWS = 15;
/** The pennant waves in strips this many cells wide. */
const FLAG_STRIP = 6;
/** The climb: from the foot of the pole to one cell under its top. */
const CLIMB_FROM_MS = 6 * BEAT_MS;
const CLIMB_STEPS = 12;
const CLIMB_CELLS = POLE_ROWS - 1 - FLAG_ROWS;
/** Eight frames a second, three frames to a cycle. */
const WAVE_FRAME_MS = 125;
/**
 * A ripple running from the pole to the free end: how many cells a strip
 * is lifted, by (strip - frame) modulo 3. The strip at the pole is fixed.
 */
const WAVE = [0, -1, 0] as const;

const CLOTH = 1;
const CLOTH_SHADE = 2;
const CHECK = 3;

/** The check mark on the pennant, top row first, one bit per cell. */
const CHECK_ROWS = [
  0b00000000011, 0b00000000111, 0b00000001110, 0b11000011100, 0b11100111000,
  0b01111110000, 0b00111100000, 0b00011000000,
] as const;
const CHECK_COLS = 11;
/** Its top left corner on the pennant. */
const CHECK_COL = 4;
const CHECK_ROW = 3;
/** The notch in the free end is this many columns deep. */
const NOTCH_COLS = 4;

/** A pennant with a notch cut into its free end and a check mark on it. */
function buildFlag(): Sprite {
  const middle = (FLAG_ROWS - 1) / 2;
  return encode(
    FLAG_COLS,
    FLAG_ROWS,
    (c, r) => {
      const notch = c - (FLAG_COLS - 1 - NOTCH_COLS);
      if (notch > 0 && Math.abs(r - middle) < notch) return 0;
      const bits = CHECK_ROWS[r - CHECK_ROW];
      const bit = CHECK_COLS - 1 - (c - CHECK_COL);
      const inCheck = bits !== undefined && bit >= 0 && bit < CHECK_COLS;
      if (inCheck && ((bits >> bit) & 1) === 1) return CHECK;
      return r >= FLAG_ROWS - 2 ? CLOTH_SHADE : CLOTH;
    },
    true,
  );
}

const FLAG = buildFlag();

/** The summit comes up from below the bottom edge and leaves the same way. */
const RISE_MS = 420;
const SINK_FROM_MS = 3150;
const SINK_TO_MS = 3550;
const SLIDE_CELLS = SUMMIT_ROWS + POLE_ROWS + 4;

// --- the confetti cannons ---

/** The start, then the fanfare's snare. */
const VOLLEYS_MS = [0, 6 * BEAT_MS] as const;
/** Chips out of each corner per volley. */
const VOLLEY_CHIPS = 48;
/** The barrels point 62 degrees above the horizontal, into the window. */
const AIM = deg(62);
const SPREAD = deg(21);
/** px/s and px/s^2 in a window of 800 px (see `lift` and `drift`). */
const SPEED_MIN = 800;
const SPEED_MAX = 2300;
const CHIP_GRAVITY = 900;
/** Speed lost per second: the chips float down at gravity / drag. */
const CHIP_DRAG = 2;
const CHIP_LIFE_MS = 3000;
/** A chip blinks for this long before it goes. */
const CHIP_BLINK_MS = 270;
/** A chip shows its face, then its edge, for this long each. */
const CHIP_FLIP_MS = 110;
const CHIP_CAP = 200;
/** The flash at a muzzle: a block, then two square rings, a frame each. */
const FLASH_FRAME_MS = 60;

/**
 * How high the chips fly: 1 in a window 800 px high. Gravity scales with
 * it too, so a flight takes as long in every window.
 */
function lift(env: SceneEnv): number {
  return Math.min(2, Math.max(0.45, env.h / 800));
}

/**
 * How far they fly sideways: the short side of the window decides, or the
 * width of a wide and low one, so the two fans still meet in the middle.
 */
function drift(env: SceneEnv): number {
  const span = Math.max(Math.min(env.w, env.h), env.w * 0.6);
  return Math.min(2, Math.max(0.45, span / 800));
}

/** A window smaller than a laptop screen gets fewer chips, not a wall. */
function density(env: SceneEnv): number {
  return Math.min(1, Math.max(0.55, (env.w * env.h) / (1280 * 800)));
}

// --- the fireworks ---

/** The fanfare's crash, then every three sixteenth notes. */
const POPS_MS = [18 * BEAT_MS, 21 * BEAT_MS, 24 * BEAT_MS] as const;
/** Where each one pops, in cells from the foot of the pole: right, up. */
const POPS_AT: readonly (readonly [number, number])[] = [
  [-14, 64],
  [20, 60],
  [4, 86],
];
/**
 * Pushed into one column by a narrow gap beside the banner, the first two
 * would pop on the same spot: each is raised by this many cells there.
 */
const POPS_STACK = [2, -14, 0] as const;
const POP_SPARKS = 16;
const POP_LIFE_MS = 680;
/** Cells per second at the start, and the share of it lost per second. */
const POP_SPEED = 105;
const POP_DRAG = 3;
/** Every other spark flies this share of the way: a star, not a ring. */
const POP_INNER = 0.6;
const POP_FLASH_MS = 70;
/** A rocket climbs this many cells to its pop, in steps. */
const ROCKET_MS = 200;
const ROCKET_CELLS = 24;
const ROCKET_STEPS = 5;
/** How far from its centre the outer sparks of a pop get, in cells. */
const POP_FAR =
  (POP_SPEED / POP_DRAG) * (1 - Math.exp((-POP_DRAG * POP_LIFE_MS) / 1000));
/** Past that: the spark's own two cells and the half cell snapping adds. */
const POP_EDGE = 2.5;
/** A pop is never drawn smaller than this share of its full size. */
const POP_MIN_SCALE = 0.4;

// --- the banner the fireworks stay clear of ---

/**
 * The scene cannot measure the DOM, so these mirror `.celebration-banner`
 * in ../celebration.css; change them together.
 *
 * - `inset: 0 0 14vh` with `margin: auto` puts its middle at 43% of the
 *   window's height, on the vertical centre line.
 * - The stage variant is 394 x 178 px in a window of 808 px or wider
 *   (headline at its largest, 42 px mono; the count and tier lines are
 *   narrower) and smaller in a narrower one, never wider than
 *   `max-width: 92vw`. The halves below are rounded up a little.
 * - `box-shadow: 8px 8px 0` is opaque too: 8 px more to the right and
 *   below.
 */
const BANNER_CENTRE_Y = 0.43;
const BANNER_HALF_W = 200;
const BANNER_MAX_W = 0.92;
const BANNER_HALF_H = 92;
const BANNER_SHADOW = 8;

/** Where a pop is drawn: its centre, and the share of its size it keeps. */
export interface PopSpot {
  x: number;
  y: number;
  scale: number;
}

/**
 * Where the three pops go, written to `out`: at POPS_AT from the foot of
 * the pole, unless the sparks of one would reach the banner. Then all
 * three keep clear of it together, to its right where the window leaves
 * room for a whole pop there (a landscape window), else above it (a
 * portrait one); they stay side by side, or one above the other, as far as
 * that gap allows. Where neither gap is wide enough they also shrink to
 * fit the wider one. `u` is the cell; the answers stay on its grid.
 */
export function placePops(
  env: Pick<SceneEnv, "w" | "h">,
  u: number,
  footX: number,
  footY: number,
  out: readonly PopSpot[],
): void {
  const half = Math.min(BANNER_HALF_W, (env.w * BANNER_MAX_W) / 2);
  const left = env.w / 2 - half;
  const right = env.w / 2 + half + BANNER_SHADOW;
  const top = env.h * BANNER_CENTRE_Y - BANNER_HALF_H;
  const bottom = env.h * BANNER_CENTRE_Y + BANNER_HALF_H + BANNER_SHADOW;
  let reach = (POP_FAR + POP_EDGE) * u;
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  let behind = false;
  for (let p = 0; p < POPS_AT.length; p++) {
    const spot = out[p]!;
    const x = footX + POPS_AT[p]![0] * u;
    const y = footY - POPS_AT[p]![1] * u;
    spot.x = x;
    spot.y = y;
    spot.scale = 1;
    xMin = Math.min(xMin, x);
    xMax = Math.max(xMax, x);
    yMin = Math.min(yMin, y);
    yMax = Math.max(yMax, y);
    if (
      x + reach > left &&
      x - reach < right &&
      y + reach > top &&
      y - reach < bottom
    )
      behind = true;
  }
  if (!behind) return;

  const beside = env.w - right;
  const above = top;
  const room = Math.max(beside, above) / 2;
  let scale = 1;
  if (room < reach) {
    scale = Math.min(
      1,
      Math.max(POP_MIN_SCALE, (room / u - POP_EDGE) / POP_FAR),
    );
    reach = (POP_FAR * scale + POP_EDGE) * u;
  }
  // Rounded away from the banner, so the grid never costs the gap.
  if (beside >= 2 * reach || beside >= above) {
    // The leftmost moves to the banner's right and the rightmost stays, the
    // others between them. `spread` is how much of their width that keeps.
    const from = Math.max(xMin, right + reach);
    const spread = clamp01((xMax - from) / (xMax - xMin));
    for (let p = 0; p < POPS_AT.length; p++) {
      const spot = out[p]!;
      const lift = POPS_STACK[p]! * (1 - spread) * u;
      spot.x = Math.ceil((from + (spot.x - xMin) * spread) / u) * u;
      spot.y = snap(spot.y - lift, u);
      spot.scale = scale;
    }
  } else {
    // The lowest moves to above the banner; the top edge holds the others.
    const to = Math.min(yMax, top - reach);
    const highest = Math.max(Math.min(reach, to), yMin - (yMax - to));
    const spread = clamp01((to - highest) / (yMax - yMin));
    for (let p = 0; p < POPS_AT.length; p++) {
      const spot = out[p]!;
      spot.y = Math.floor((to - (yMax - spot.y) * spread) / u) * u;
      spot.scale = scale;
    }
  }
}

// --- the stars along the top edge ---

const STAR_MAX = 24;
/** Cells between two stars; the window's width decides how many fit. */
const STAR_GAP = 24;
/** Their rows, in cells from the top edge, taken in turn. */
const STAR_ROWS = [6, 11] as const;
/** They drop in from above the edge, the outer ones first. */
const STARS_FROM_MS = 240;
const STAR_STAGGER_MS = 45;
const STAR_DROP_STEPS = 3;
const STAR_DROP_STEP_MS = 60;
const STAR_DROP_CELLS = 5;
/** They go out one by one, the middle ones first. */
const STARS_OUT_MS = 3000;
const STAR_OUT_STAGGER_MS = 25;
const STAR_FRAME_MS = 110;
/** The size of a star (arm length in cells) through one twinkle. */
const TWINKLE = [1, 2, 3, 2] as const;

// --- the score ---

const POINTS_PER_TASK = 100;
/** It counts up on the beat, from the first pop on. */
const SCORE_FROM_MS = 18 * BEAT_MS;
const SCORE_STEPS = 8;
/** Once it is all there it flashes for a few beats. */
const SCORE_FLASH_BEATS = 6;
/** A digit pixel is two cells, so the number reads from across the room. */
const SCORE_PIXEL = 2;
/** In cells from the foot of the pole: gap to the left, top edge above. */
const SCORE_LEFT_OF_POLE = 5;
const SCORE_TOP = 22;
const DIGIT_COLS = 5;
const DIGIT_ROWS = 7;
/** Block digits 0 to 9, top row first, one bit per pixel. */
const DIGITS: readonly (readonly number[])[] = [
  [0b11111, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11111],
  [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  [0b11111, 0b00001, 0b00001, 0b11111, 0b10000, 0b10000, 0b11111],
  [0b11111, 0b00001, 0b00001, 0b01111, 0b00001, 0b00001, 0b11111],
  [0b10001, 0b10001, 0b10001, 0b11111, 0b00001, 0b00001, 0b00001],
  [0b11111, 0b10000, 0b10000, 0b11111, 0b00001, 0b00001, 0b11111],
  [0b11111, 0b10000, 0b10000, 0b11111, 0b10001, 0b10001, 0b11111],
  [0b11111, 0b00001, 0b00001, 0b00010, 0b00100, 0b00100, 0b00100],
  [0b11111, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b11111],
  [0b11111, 0b10001, 0b10001, 0b11111, 0b00001, 0b00001, 0b11111],
];

/** One digit with its top left corner at (x, y), `px` to a pixel. */
function drawDigit(
  ctx: CanvasRenderingContext2D,
  digit: number,
  x: number,
  y: number,
  px: number,
): void {
  const rows = DIGITS[digit]!;
  for (let r = 0; r < DIGIT_ROWS; r++) {
    const bits = rows[r]!;
    let from = -1;
    for (let c = 0; c <= DIGIT_COLS; c++) {
      const on = c < DIGIT_COLS && ((bits >> (DIGIT_COLS - 1 - c)) & 1) === 1;
      if (on) {
        if (from < 0) from = c;
      } else if (from >= 0) {
        ctx.fillRect(x + from * px, y + r * px, (c - from) * px, px);
        from = -1;
      }
    }
  }
}

/** A whole number that ends at `right`, in the current fill colour. */
function drawNumber(
  ctx: CanvasRenderingContext2D,
  value: number,
  right: number,
  top: number,
  px: number,
): void {
  let rest = value;
  let x = right - DIGIT_COLS * px;
  do {
    const digit = rest % 10;
    drawDigit(ctx, digit, x, top, px);
    rest = (rest - digit) / 10;
    x -= (DIGIT_COLS + 1) * px;
  } while (rest > 0);
}

/** A plus with arms of `arm` cells around the cell at (x, y). */
function drawPlus(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  arm: number,
  u: number,
): void {
  const long = (arm * 2 + 1) * u;
  ctx.fillRect(x - arm * u, y, long, u);
  ctx.fillRect(x, y - arm * u, u, long);
}

export const stage: Scene = {
  durationMs: DURATION_MS,
  headline: "Stage clear!",
  start(env) {
    const { palette, rand } = env;

    // Drawn straight over the page: the glint, which shows on both themes.
    const spark = palette.glint;
    const goldDark = mix(palette.gold, palette.ink, 0.3);
    const shadow = mix(palette.ink, palette.purple, 0.25);
    // Indexed by the sprite tones above; tone 0 is never drawn.
    const summitColors = [
      "",
      mix(palette.purple, palette.ink, 0.5),
      palette.purple,
      mix(palette.purple, palette.ink, 0.28),
      mix(palette.purple, palette.light, 0.22),
      mix(palette.purple, palette.light, 0.74),
      mix(palette.purple, palette.light, 0.46),
    ];
    const cloth = palette.accent;
    const clothLight = mix(palette.accent, palette.light, 0.28);
    const clothShade = mix(palette.accent, palette.ink, 0.3);
    const check = mix(palette.light, palette.gold, 0.12);
    // A pop goes from light through gold to hot, a third of its life each.
    const popColors = [spark, palette.gold, palette.hot];
    const starColors = [
      palette.gold,
      mix(palette.hot, palette.gold, 0.45),
      mix(palette.purple, palette.light, 0.3),
    ];

    // The chips: square confetti, a pool of plain arrays.
    const fronts = partyColors(palette);
    const backs = fronts.map((c) => mix(c, palette.ink, 0.28));
    const x = new Float32Array(CHIP_CAP);
    const y = new Float32Array(CHIP_CAP);
    const vx = new Float32Array(CHIP_CAP);
    const vy = new Float32Array(CHIP_CAP);
    const age = new Float32Array(CHIP_CAP);
    const turn = new Float32Array(CHIP_CAP);
    const cells = new Uint8Array(CHIP_CAP);
    const color = new Uint8Array(CHIP_CAP);
    let chips = 0;

    // Sixteen directions for the sparks of a pop.
    const popCos = new Float32Array(POP_SPARKS);
    const popSin = new Float32Array(POP_SPARKS);
    for (let i = 0; i < POP_SPARKS; i++) {
      const a = (i / POP_SPARKS) * Math.PI * 2;
      popCos[i] = Math.cos(a);
      popSin[i] = Math.sin(a);
    }
    let popSparks = 0;
    const spots: PopSpot[] = POPS_AT.map(() => ({ x: 0, y: 0, scale: 1 }));

    // Each star twinkles on its own count.
    const starPhase = new Uint8Array(STAR_MAX);
    for (let i = 0; i < STAR_MAX; i++)
      starPhase[i] = Math.floor(rand() * TWINKLE.length);

    const volleys = createCues(VOLLEYS_MS);
    let firedAt = -1;
    const tasks = Number.isFinite(env.count)
      ? Math.min(9999, Math.max(0, Math.floor(env.count)))
      : 0;

    /** One shot from a bottom corner: `side` is 1 on the left, -1 right. */
    function shoot(e: SceneEnv, side: 1 | -1): void {
      const up = lift(e);
      const across = drift(e);
      const from = side === 1 ? 0 : e.w;
      const count = Math.round(VOLLEY_CHIPS * density(e));
      for (let i = 0; i < count && chips < CHIP_CAP; i++) {
        const a = AIM + (rand() * 2 - 1) * SPREAD;
        // The square root spreads the chips evenly over the fan.
        const v = lerp(SPEED_MIN, SPEED_MAX, Math.sqrt(rand()));
        const c = chips++;
        x[c] = from;
        y[c] = e.h;
        vx[c] = side * Math.cos(a) * v * across;
        vy[c] = -Math.sin(a) * v * up;
        age[c] = 0;
        turn[c] = rand() * CHIP_FLIP_MS * 2;
        cells[c] = 2 + Math.floor(rand() * 3);
        color[c] = Math.floor(rand() * fronts.length) % fronts.length;
      }
    }

    function stepChips(dtMs: number, e: SceneEnv): void {
      const dt = dtMs / 1000;
      if (dt <= 0) return;
      const drag = Math.exp(-CHIP_DRAG * dt);
      const fall = CHIP_GRAVITY * lift(e) * dt;
      const floor = e.h + 4 * UNIT_MAX;
      for (let i = 0; i < chips; i++) {
        vx[i] = vx[i]! * drag;
        vy[i] = (vy[i]! + fall) * drag;
        x[i] = x[i]! + vx[i]! * dt;
        y[i] = y[i]! + vy[i]! * dt;
        age[i] = age[i]! + dtMs;
        if (age[i]! >= CHIP_LIFE_MS || y[i]! > floor) {
          chips -= 1;
          if (i < chips) {
            x[i] = x[chips]!;
            y[i] = y[chips]!;
            vx[i] = vx[chips]!;
            vy[i] = vy[chips]!;
            age[i] = age[chips]!;
            turn[i] = turn[chips]!;
            cells[i] = cells[chips]!;
            color[i] = color[chips]!;
          }
          i -= 1;
        }
      }
    }

    function drawChips(
      ctx: CanvasRenderingContext2D,
      t: number,
      u: number,
    ): void {
      const dark = Math.floor(t / BLINK_MS) % 2 === 1;
      let style = "";
      for (let i = 0; i < chips; i++) {
        if (dark && age[i]! > CHIP_LIFE_MS - CHIP_BLINK_MS) continue;
        const edge = Math.floor((t + turn[i]!) / CHIP_FLIP_MS) % 2 === 1;
        const next = edge ? backs[color[i]!]! : fronts[color[i]!]!;
        if (next !== style) {
          style = next;
          ctx.fillStyle = next;
        }
        const size = cells[i]! * u;
        const px = snap(x[i]!, u);
        const py = snap(y[i]!, u);
        // Edge on, a chip is one cell thin.
        if (edge) ctx.fillRect(px, py + (cells[i]! >> 1) * u, size, u);
        else ctx.fillRect(px, py, size, size);
      }
    }

    /** The flash in both bottom corners after a volley. */
    function drawFlashes(
      ctx: CanvasRenderingContext2D,
      t: number,
      right: number,
      bottom: number,
      u: number,
    ): void {
      if (firedAt < 0) return;
      const f = Math.floor((t - firedAt) / FLASH_FRAME_MS);
      if (f < 0 || f > 2) return;
      const size = (5 + f * 4) * u;
      const top = bottom - size;
      if (f === 0) {
        ctx.fillStyle = spark;
        ctx.fillRect(0, top, size, size);
        ctx.fillRect(right - size, top, size, size);
        return;
      }
      // A square ring that has left the corner: its top and inner side.
      const thick = (3 - f) * u;
      ctx.fillStyle = f === 1 ? palette.gold : palette.hot;
      ctx.fillRect(0, top, size, thick);
      ctx.fillRect(size - thick, top, thick, size);
      ctx.fillRect(right - size, top, size, thick);
      ctx.fillRect(right - size, top, thick, size);
    }

    function drawStars(
      ctx: CanvasRenderingContext2D,
      t: number,
      e: SceneEnv,
      u: number,
    ): void {
      const n = Math.min(
        STAR_MAX,
        Math.max(3, Math.floor(e.w / (STAR_GAP * u))),
      );
      const last = (n - 1) >> 1;
      const beat = Math.floor(t / STAR_FRAME_MS);
      for (let i = 0; i < n; i++) {
        // 0 for the two outermost stars, counting up toward the middle.
        const rank = Math.min(i, n - 1 - i);
        const since = t - (STARS_FROM_MS + rank * STAR_STAGGER_MS);
        if (since < 0) continue;
        if (t >= STARS_OUT_MS + (last - rank) * STAR_OUT_STAGGER_MS) continue;
        const step = Math.min(
          STAR_DROP_STEPS,
          Math.floor(since / STAR_DROP_STEP_MS),
        );
        const row =
          STAR_ROWS[i % STAR_ROWS.length]! -
          (STAR_DROP_STEPS - step) * STAR_DROP_CELLS;
        const sx = snap(((i + 0.5) * e.w) / n, u);
        const sy = row * u;
        const arm = TWINKLE[(beat + starPhase[i]!) % TWINKLE.length]!;
        ctx.fillStyle = starColors[i % starColors.length]!;
        drawPlus(ctx, sx, sy, arm, u);
        if (arm === 3) ctx.fillRect(sx - u, sy - u, 3 * u, 3 * u);
        if (arm > 1) {
          ctx.fillStyle = spark;
          ctx.fillRect(sx, sy, u, u);
        }
      }
    }

    /**
     * The rockets and pops above the pole, or beside or above the banner
     * where that is in the way; counts the sparks in the air.
     */
    function drawPops(
      ctx: CanvasRenderingContext2D,
      t: number,
      e: SceneEnv,
      footX: number,
      footY: number,
      u: number,
    ): void {
      popSparks = 0;
      if (t < POPS_MS[0] - ROCKET_MS) return;
      placePops(e, u, footX, footY, spots);
      for (let p = 0; p < POPS_MS.length; p++) {
        const since = t - POPS_MS[p]!;
        if (since < -ROCKET_MS || since >= POP_LIFE_MS) continue;
        const spot = spots[p]!;
        const cx = spot.x;
        const cy = spot.y;
        if (since < 0) {
          const step = Math.floor((1 + since / ROCKET_MS) * ROCKET_STEPS);
          const climb = ROCKET_CELLS * spot.scale;
          const low = Math.round((1 - step / ROCKET_STEPS) * climb) * u;
          ctx.fillStyle = spark;
          ctx.fillRect(cx, cy + low, u, 3 * u);
          ctx.fillStyle = palette.gold;
          ctx.fillRect(cx, cy + low + 3 * u, u, 2 * u);
          continue;
        }
        popSparks += POP_SPARKS;
        if (since < POP_FLASH_MS) {
          ctx.fillStyle = spark;
          drawPlus(ctx, cx, cy, 4, u);
          ctx.fillRect(cx - u, cy - u, 3 * u, 3 * u);
        }
        const third = Math.min(2, Math.floor((since * 3) / POP_LIFE_MS));
        if (since > POP_LIFE_MS * 0.8 && Math.floor(t / BLINK_MS) % 2 === 1)
          continue;
        const far =
          spot.scale *
          (POP_SPEED / POP_DRAG) *
          (1 - Math.exp((-POP_DRAG * since) / 1000));
        // Three cells across while it is light, two after, on its centre.
        const size = (third === 0 ? 3 : 2) * u;
        const back = third === 0 ? u : 0;
        ctx.fillStyle = popColors[third]!;
        for (let i = 0; i < POP_SPARKS; i++) {
          const r = (i % 2 === 1 ? far * POP_INNER : far) * u;
          ctx.fillRect(
            snap(cx + popCos[i]! * r, u) - back,
            snap(cy + popSin[i]! * r, u) - back,
            size,
            size,
          );
        }
      }
    }

    function drawSummit(
      ctx: CanvasRenderingContext2D,
      left: number,
      top: number,
      u: number,
    ): void {
      let tone = 0;
      for (let i = 0; i < SUMMIT.n; i++) {
        if (SUMMIT.tone[i] !== tone) {
          tone = SUMMIT.tone[i]!;
          ctx.fillStyle = summitColors[tone]!;
        }
        ctx.fillRect(
          left + SUMMIT.x[i]! * u,
          top + SUMMIT.y[i]! * u,
          SUMMIT.len[i]! * u,
          u,
        );
      }
    }

    /** The pole with its cap, and the pennant once it has set off. */
    function drawPole(
      ctx: CanvasRenderingContext2D,
      t: number,
      footX: number,
      footY: number,
      u: number,
    ): void {
      const top = footY - POLE_ROWS * u;
      ctx.fillStyle = palette.gold;
      ctx.fillRect(footX, top, u, POLE_ROWS * u);
      ctx.fillRect(footX - u, top - 2 * u, 4 * u, 2 * u);
      ctx.fillStyle = goldDark;
      ctx.fillRect(footX + u, top, u, POLE_ROWS * u);
      ctx.fillRect(footX + u, top - u, 2 * u, u);

      if (t < CLIMB_FROM_MS) return;
      const step = Math.min(
        CLIMB_STEPS - 1,
        Math.floor((t - CLIMB_FROM_MS) / BEAT_MS),
      );
      const climbed = Math.round((step * CLIMB_CELLS) / (CLIMB_STEPS - 1));
      const flagX = footX + 2 * u;
      const flagY = footY - (FLAG_ROWS + climbed) * u;
      const frame = Math.floor(t / WAVE_FRAME_MS) % WAVE.length;
      let style = "";
      for (let i = 0; i < FLAG.n; i++) {
        const strip = Math.floor(FLAG.x[i]! / FLAG_STRIP);
        const raise =
          strip === 0 ? 0 : WAVE[(strip - frame + WAVE.length) % WAVE.length]!;
        const tone = FLAG.tone[i]!;
        const next =
          tone === CHECK
            ? check
            : tone === CLOTH_SHADE
              ? clothShade
              : raise < 0
                ? clothLight
                : cloth;
        if (next !== style) {
          style = next;
          ctx.fillStyle = next;
        }
        ctx.fillRect(
          flagX + FLAG.x[i]! * u,
          flagY + (FLAG.y[i]! + raise) * u,
          u,
          FLAG.len[i]! * u,
        );
      }
    }

    function drawScore(
      ctx: CanvasRenderingContext2D,
      t: number,
      footX: number,
      footY: number,
      u: number,
    ): void {
      if (t < SCORE_FROM_MS) return;
      const beat = Math.floor((t - SCORE_FROM_MS) / BEAT_MS);
      const step = Math.min(SCORE_STEPS, beat + 1);
      const value = Math.round((tasks * step) / SCORE_STEPS) * POINTS_PER_TASK;
      const flashing =
        beat >= SCORE_STEPS && beat < SCORE_STEPS + SCORE_FLASH_BEATS;
      const px = SCORE_PIXEL * u;
      const right = footX - SCORE_LEFT_OF_POLE * u;
      const top = footY - SCORE_TOP * u;
      // A hard shadow one cell down and right keeps it readable anywhere.
      ctx.fillStyle = shadow;
      drawNumber(ctx, value, right + u, top + u, px);
      ctx.fillStyle = flashing && beat % 2 === 0 ? spark : palette.gold;
      drawNumber(ctx, value, right, top, px);
    }

    return {
      live: () => chips + popSparks,
      frame(ctx, t, dt, e) {
        const u = unit(e);
        // The window's far edges on the grid, at or just past the real ones.
        const right = Math.ceil(e.w / u) * u;
        const bottom = Math.ceil(e.h / u) * u;

        for (let i = volleys.next(t); i >= 0; i = volleys.next(t)) {
          shoot(e, 1);
          shoot(e, -1);
          firedAt = VOLLEYS_MS[i]!;
        }
        stepChips(dt, e);

        // How much of the summit and its pole is still below the edge.
        const sink = progress(t, SINK_FROM_MS, SINK_TO_MS);
        const hidden = Math.round(
          (1 - easeOutCubic(progress(t, 0, RISE_MS)) + sink * sink * sink) *
            SLIDE_CELLS,
        );
        const left = right - SUMMIT_COLS * u;
        const top = bottom + (hidden - SUMMIT_ROWS) * u;
        const footX = left + POLE_COL * u;

        // Back to front: sky, summit, score, then the confetti over it all.
        drawStars(ctx, t, e, u);
        drawPops(ctx, t, e, footX, top, u);
        drawSummit(ctx, left, top, u);
        drawPole(ctx, t, footX, top, u);
        drawScore(ctx, t, footX, top, u);
        drawFlashes(ctx, t, right, bottom, u);
        drawChips(ctx, t, u);
      },
    };
  },
};
