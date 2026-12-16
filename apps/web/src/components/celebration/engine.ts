/**
 * The canvas engine behind the milestone celebrations: one full-window
 * canvas, one requestAnimationFrame loop, and the building blocks the four
 * scenes share so they read as one family (paper confetti, sparks, rings,
 * glows, easings, colour helpers).
 *
 * THE SCENE CONTRACT (scenes/*.ts are written against this)
 *
 * A scene is a plain object: `{ durationMs, headline, start(env) }`.
 * `start` is called once, when painting is possible, and returns a
 * `SceneRun` with two methods:
 *
 * - `frame(ctx, t, dt, env)` paints one frame. `t` is the time since the
 *   scene started and `dt` the time since the last frame, both in
 *   milliseconds. `t` is wall time (it stays in step with the banner and the
 *   sound); `dt` is clamped to MAX_DT_MS, so after a stall the particles
 *   move a little while `t` jumps. The first frame has `t = 0, dt = 0`.
 *   Fire timed events with `createCues` / `createEmitter`, which look at `t`
 *   only and so never miss one.
 * - `live()` returns how many particles are alive now. Keep it at or under
 *   PARTICLE_CAP; the pools below never grow past their own `cap`, so give
 *   a scene's pools caps that add up to PARTICLE_CAP or less.
 *
 * What the engine does for a scene:
 *
 * - Units are CSS pixels. `env.w` and `env.h` are the window size and are
 *   updated in place on resize: read them every frame, never cache them,
 *   and place emitters from them when particles spawn.
 * - Before every frame the context is reset to the device-pixel scale
 *   (`env.dpr`, at most 2), alpha 1 and "source-over", and the canvas is
 *   cleared. A scene draws its whole picture each frame and may leave any
 *   context state behind. Code that calls `ctx.setTransform` itself must
 *   multiply by `env.dpr` (see the confetti pool).
 * - The whole canvas fades out over the last END_FADE_MS, so a scene needs
 *   no ending of its own; `frame` is never called at or after `durationMs`.
 * - If a frame throws, painting stops and the celebration still ends on
 *   time.
 * - Without a 2D context or without design tokens (tests) `start` is never
 *   called; the DOM banner still shows and `onDone` still fires.
 *
 * Rules for scene code:
 *
 * - Colours come from `env.palette` only (design tokens read when the scene
 *   starts). Derive shades with `mix` and `withAlpha`, in `start`, not per
 *   frame. No colour literals.
 * - Randomness comes from `env.rand` only, never Math.random, so tests can
 *   replay a scene.
 * - Allocate in `start`; keep `frame` free of new arrays, objects and
 *   colour strings. No shadowBlur.
 * - Angles are radians in canvas space: 0 points right, -PI / 2 points up.
 * - Speeds are px/s, accelerations px/s^2. Scale launch speeds with the
 *   window (`sizeScale(env)`), or a small window is overshot.
 * - Pixel art is drawn in cells of `wholePixels(size, env.dpr)` on a grid
 *   from the origin, or neighbouring cells show seams at a fractional
 *   pixel ratio.
 * - A highlight drawn straight over the page is `palette.glint`, never a
 *   shade of `palette.light`: on the light theme that is the page's colour.
 *
 * A scene in ten lines:
 *
 *   export const demo: Scene = {
 *     durationMs: 3000,
 *     headline: "Well done!",
 *     start(env) {
 *       const paper = createConfetti(env, { cap: 200 });
 *       const cues = createCues([0, 400]);
 *       return {
 *         live: () => paper.live(),
 *         frame(ctx, t, dt, e) {
 *           while (cues.next(t) >= 0)
 *             paper.burst(e.w / 2, e.h, -Math.PI / 2, 0.6, 900, 2400, 80);
 *           paper.step(dt, e);
 *           paper.draw(ctx, e);
 *         },
 *       };
 *     },
 *   };
 */

/** The longest step a scene is asked to simulate, in ms. */
export const MAX_DT_MS = 33;
/** The most particles a scene may have alive at once, all pools together. */
export const PARTICLE_CAP = 400;
/** The canvas fades out over the last moments of every scene. */
export const END_FADE_MS = 250;

const TAU = Math.PI * 2;

// --- contract ---

/** Colours for a scene, read from the design tokens at its start. */
export interface Palette {
  /** The ten categorical hues, `--cat-0` to `--cat-9`. */
  cats: string[];
  /** `--warn-mark`. */
  gold: string;
  /** `--accent`, the app's green. */
  accent: string;
  /** `--ok`. */
  ok: string;
  /** `--today`, a warm red. */
  hot: string;
  /** `--marker`. */
  purple: string;
  /** The brighter of `--panel` and `--text`: near white in both themes. */
  light: string;
  /** The darker of `--panel` and `--text`: near black in both themes. */
  ink: string;
  /**
   * The hot highlight (sparks, flashes) for things drawn over the page: a
   * pale gold on the dark theme, a deep one on the light theme, where pale
   * would vanish into the panel. Highlights inside a sprite, on coloured
   * art, stay on `light`.
   */
  glint: string;
}

export interface SceneEnv {
  /** Window width in CSS pixels; updated in place on resize. */
  w: number;
  /** Window height in CSS pixels; updated in place on resize. */
  h: number;
  /** Canvas pixels per CSS pixel, at most 2. */
  dpr: number;
  palette: Palette;
  /** Tasks done today, as the banner says it. */
  count: number;
  /** Uniform in [0, 1): the only source of randomness a scene may use. */
  rand: () => number;
}

export interface SceneRun {
  /** Paint one frame; `t` and `dt` in ms (see the file header). */
  frame(
    ctx: CanvasRenderingContext2D,
    t: number,
    dt: number,
    env: SceneEnv,
  ): void;
  /** Particles alive now, every pool of the scene added up. */
  live(): number;
}

export interface Scene {
  /** How long the scene runs; the banner and the host follow it. */
  durationMs: number;
  /** The banner's big line, e.g. "Nice streak!". */
  headline: string;
  start(env: SceneEnv): SceneRun;
}

// --- colours ---

export interface Rgb {
  r: number;
  g: number;
  b: number;
  /** 0 to 1. */
  a: number;
}

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC = /^rgba?\(([^)]+)\)$/i;

function channel(part: string): number {
  const n = parseFloat(part);
  return part.trim().endsWith("%") ? (n / 100) * 255 : n;
}

/** `#rgb`, `#rrggbb` (with or without alpha) and `rgb()` / `rgba()`. */
export function parseColor(css: string): Rgb | null {
  const text = css.trim();
  const hex = HEX.exec(text);
  if (hex) {
    let h = hex[1]!;
    if (h.length <= 4) h = [...h].map((c) => c + c).join("");
    const n = parseInt(h.slice(0, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a };
  }
  const func = FUNC.exec(text);
  if (!func) return null;
  const parts = func[1]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const r = channel(parts[0]!);
  const g = channel(parts[1]!);
  const b = channel(parts[2]!);
  let a = 1;
  if (parts[3] !== undefined) {
    a = parseFloat(parts[3]);
    if (parts[3].endsWith("%")) a /= 100;
  }
  if (![r, g, b, a].every(Number.isFinite)) return null;
  return { r, g, b, a };
}

function byte(n: number): number {
  return Math.round(Math.min(255, Math.max(0, n)));
}

function format(r: number, g: number, b: number, a: number): string {
  const alpha = Math.round(clamp01(a) * 1000) / 1000;
  return alpha >= 1
    ? `rgb(${byte(r)}, ${byte(g)}, ${byte(b)})`
    : `rgba(${byte(r)}, ${byte(g)}, ${byte(b)}, ${alpha})`;
}

/**
 * `a` moved toward `b`: t = 0 gives a, 1 gives b. A colour that cannot be
 * parsed comes back as it was given.
 */
export function mix(a: string, b: string, t: number): string {
  const from = parseColor(a);
  const to = parseColor(b);
  if (!from || !to) return a;
  const k = clamp01(t);
  return format(
    lerp(from.r, to.r, k),
    lerp(from.g, to.g, k),
    lerp(from.b, to.b, k),
    lerp(from.a, to.a, k),
  );
}

/** The same colour at another opacity (0 to 1). */
export function withAlpha(color: string, alpha: number): string {
  const c = parseColor(color);
  return c ? format(c.r, c.g, c.b, alpha) : color;
}

function luminance(color: string): number {
  const c = parseColor(color);
  return c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : 0;
}

/** How far `glint` is from gold: toward white, or toward `hot` on light. */
const GLINT_MIX = 0.4;

/**
 * The scene palette from the design tokens (styles/tokens.css), read now so
 * the current theme is used. Null when the tokens are not there, as in
 * tests, where no stylesheet is loaded.
 */
export function readPalette(
  root: Element = document.documentElement,
): Palette | null {
  const css = getComputedStyle(root);
  const read = (name: string): string => {
    const value = css.getPropertyValue(name).trim();
    return parseColor(value) ? value : "";
  };
  const cats: string[] = [];
  for (let i = 0; i < 10; i++) {
    const c = read(`--cat-${i}`);
    if (c) cats.push(c);
  }
  if (cats.length === 0) return null;
  const or = (name: string, i: number): string =>
    read(name) || cats[i % cats.length]!;
  const panel = or("--panel", 0);
  const text = or("--text", 1);
  const panelIsLight = luminance(panel) >= luminance(text);
  const light = panelIsLight ? panel : text;
  const gold = or("--warn-mark", 2);
  const hot = or("--today", 6);
  return {
    cats,
    gold,
    accent: or("--accent", 0),
    ok: or("--ok", 0),
    hot,
    purple: or("--marker", 4),
    light,
    ink: panelIsLight ? text : panel,
    glint: mix(gold, panelIsLight ? hot : light, GLINT_MIX),
  };
}

/** The colours confetti is cut from: every hue of the palette. */
export function partyColors(p: Palette): string[] {
  return [...p.cats, p.gold, p.hot, p.purple];
}

// --- numbers ---

export function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Where `t` is between `from` and `to`, clamped to 0..1. */
export function progress(t: number, from: number, to: number): number {
  return to <= from ? (t >= to ? 1 : 0) : clamp01((t - from) / (to - from));
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export function easeOutQuart(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

/** Degrees to radians. */
export function deg(n: number): number {
  return (n * Math.PI) / 180;
}

/** A repeatable stand-in for Math.random (mulberry32). */
export function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform between `a` and `b`. */
export function between(rand: () => number, a: number, b: number): number {
  return a + (b - a) * rand();
}

/**
 * How big the window is next to a 1000 px one, held between 0.45 and 1.4.
 * Multiply launch speeds and sizes by it.
 */
export function sizeScale(env: Pick<SceneEnv, "w" | "h">): number {
  return Math.min(1.4, Math.max(0.45, (env.w + env.h) / 2000));
}

/**
 * `px` CSS pixels as the nearest whole number of device pixels, at least
 * one, in CSS pixels again. Rectangles of this size on a grid from the
 * origin have their edges on device pixels, so two that touch leave no
 * seam at a fractional `dpr` (1.1, 1.5, ...).
 */
export function wholePixels(px: number, dpr: number): number {
  const d = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  return Math.max(1, Math.round(px * d)) / d;
}

// --- timing ---

export interface Cues {
  /** The index of the next cue that is due at `t`, each once; else -1. */
  next(t: number): number;
}

/**
 * One-off events at fixed times (ms, ascending). Poll it in a loop each
 * frame: `for (let i = cues.next(t); i >= 0; i = cues.next(t)) fire(i);`
 */
export function createCues(times: readonly number[]): Cues {
  let at = 0;
  return {
    next(t) {
      if (at >= times.length || t < times[at]!) return -1;
      at += 1;
      return at - 1;
    },
  };
}

export interface Emitter {
  /** How many more to emit now so that `total` are out by `toMs`. */
  due(t: number): number;
}

/** A steady stream: `total` things spread evenly from `fromMs` to `toMs`. */
export function createEmitter(
  fromMs: number,
  toMs: number,
  total: number,
): Emitter {
  let sent = 0;
  return {
    due(t) {
      if (t < fromMs) return 0;
      const want = Math.floor(progress(t, fromMs, toMs) * total);
      const n = Math.max(0, Math.min(total, want) - sent);
      sent += n;
      return n;
    },
  };
}

// --- paper confetti ---

const PAPER_GRAVITY = 1150;
/** Drag per second; gravity / drag is the fall speed paper settles at. */
const PAPER_DRAG = 5.2;
const PAPER_FLUTTER = 320;
const PAPER_SWAY_HZ = 2.2;
/** A piece fades over this last share of its life. */
const PAPER_FADE = 0.2;
const RECT = 0;
const STRIP = 1;
const DOT = 2;

export interface ConfettiOptions {
  /** Default: every hue of the palette (`partyColors`). */
  colors?: readonly string[];
  /** The most pieces alive at once. Default 300. */
  cap?: number;
}

export interface Confetti {
  live(): number;
  /**
   * One piece at (x, y) moving at (vx, vy) px/s. `size` scales it (1 is a
   * piece about 10 px wide). False when the pool is full.
   */
  spawn(x: number, y: number, vx: number, vy: number, size?: number): boolean;
  /**
   * `n` pieces from one point: directions within `spread` radians either
   * side of `angle`, speeds between `speedMin` and `speedMax`.
   */
  burst(
    x: number,
    y: number,
    angle: number,
    spread: number,
    speedMin: number,
    speedMax: number,
    n: number,
    size?: number,
  ): void;
  /**
   * Move every piece by `dt` ms. `fall` multiplies gravity and flutter, and
   * with them the speed paper settles at (220 px/s at 1, the default): pass
   * the window's height next to the one the scene was tuned in, so the
   * paper comes down a tall window in the same time.
   */
  step(dt: number, env: SceneEnv, fall?: number): void;
  draw(ctx: CanvasRenderingContext2D, env: SceneEnv): void;
}

/**
 * Paper confetti: pieces shoot out, lose their speed to the air within a
 * few hundred pixels, then flutter down while they spin and flip. The back
 * of a piece is darker and a piece facing the viewer catches the light.
 */
export function createConfetti(
  env: SceneEnv,
  options: ConfettiOptions = {},
): Confetti {
  const cap = Math.max(1, Math.floor(options.cap ?? 300));
  const { rand, palette } = env;
  const base = options.colors?.length ? options.colors : partyColors(palette);
  const fronts = [...base];
  const backs = fronts.map((c) => mix(c, palette.ink, 0.22));
  const sheens = fronts.map((c) => mix(c, palette.light, 0.3));

  const x = new Float32Array(cap);
  const y = new Float32Array(cap);
  const vx = new Float32Array(cap);
  const vy = new Float32Array(cap);
  const pw = new Float32Array(cap);
  const ph = new Float32Array(cap);
  const rot = new Float32Array(cap);
  const vrot = new Float32Array(cap);
  const flip = new Float32Array(cap);
  const vflip = new Float32Array(cap);
  const sway = new Float32Array(cap);
  const vsway = new Float32Array(cap);
  const age = new Float32Array(cap);
  const life = new Float32Array(cap);
  const shape = new Uint8Array(cap);
  const color = new Uint8Array(cap);
  let n = 0;

  function move(from: number, to: number): void {
    x[to] = x[from]!;
    y[to] = y[from]!;
    vx[to] = vx[from]!;
    vy[to] = vy[from]!;
    pw[to] = pw[from]!;
    ph[to] = ph[from]!;
    rot[to] = rot[from]!;
    vrot[to] = vrot[from]!;
    flip[to] = flip[from]!;
    vflip[to] = vflip[from]!;
    sway[to] = sway[from]!;
    vsway[to] = vsway[from]!;
    age[to] = age[from]!;
    life[to] = life[from]!;
    shape[to] = shape[from]!;
    color[to] = color[from]!;
  }

  function spawn(
    px: number,
    py: number,
    pvx: number,
    pvy: number,
    size = 1,
  ): boolean {
    if (n >= cap) return false;
    const i = n++;
    x[i] = px;
    y[i] = py;
    vx[i] = pvx;
    vy[i] = pvy;
    const kind = rand();
    if (kind < 0.6) {
      shape[i] = RECT;
      pw[i] = between(rand, 8, 12) * size;
      ph[i] = between(rand, 5, 7) * size;
    } else if (kind < 0.85) {
      shape[i] = STRIP;
      pw[i] = 4 * size;
      ph[i] = 14 * size;
    } else {
      shape[i] = DOT;
      pw[i] = between(rand, 6, 8) * size;
      ph[i] = pw[i]!;
    }
    rot[i] = rand() * TAU;
    vrot[i] = between(rand, 2, 10) * (rand() < 0.5 ? -1 : 1);
    flip[i] = rand() * TAU;
    vflip[i] = between(rand, 6, 14);
    sway[i] = rand() * TAU;
    vsway[i] = TAU * PAPER_SWAY_HZ * between(rand, 0.7, 1.3);
    age[i] = 0;
    life[i] = between(rand, 2.6, 3.6);
    color[i] = Math.floor(rand() * fronts.length) % fronts.length;
    return true;
  }

  return {
    live: () => n,
    spawn,
    burst(px, py, angle, spread, speedMin, speedMax, count, size = 1) {
      for (let k = 0; k < count; k++) {
        const a = angle + (rand() * 2 - 1) * spread;
        const v = between(rand, speedMin, speedMax);
        if (!spawn(px, py, Math.cos(a) * v, Math.sin(a) * v, size)) return;
      }
    },
    step(dtMs, e, fall = 1) {
      const dt = dtMs / 1000;
      if (dt <= 0) return;
      const drag = Math.exp(-PAPER_DRAG * dt);
      const gravity = PAPER_GRAVITY * dt * fall;
      const floor = e.h + 40;
      for (let i = 0; i < n; i++) {
        let pvx = vx[i]! * drag;
        const pvy = (vy[i]! + gravity) * drag;
        if (pvy > 0) pvx += PAPER_FLUTTER * Math.cos(sway[i]!) * dt * fall;
        vx[i] = pvx;
        vy[i] = pvy;
        x[i] = x[i]! + pvx * dt;
        y[i] = y[i]! + pvy * dt;
        sway[i] = sway[i]! + vsway[i]! * dt;
        rot[i] = rot[i]! + vrot[i]! * dt;
        flip[i] = flip[i]! + vflip[i]! * dt;
        age[i] = age[i]! + dt;
        if (age[i]! >= life[i]! || y[i]! > floor) {
          n -= 1;
          if (i < n) move(n, i);
          i -= 1;
        }
      }
    },
    draw(ctx, e) {
      const d = e.dpr;
      let style = "";
      let alpha = -1;
      for (let i = 0; i < n; i++) {
        const left = 1 - age[i]! / life[i]!;
        const a = left < PAPER_FADE ? Math.max(0, left / PAPER_FADE) : 1;
        if (a !== alpha) {
          alpha = a;
          ctx.globalAlpha = a;
        }
        const face = Math.cos(flip[i]!);
        const c = color[i]!;
        const next =
          face < 0 ? backs[c]! : face > 0.86 ? sheens[c]! : fronts[c]!;
        if (next !== style) {
          style = next;
          ctx.fillStyle = next;
        }
        const tall = ph[i]! * Math.max(0.12, Math.abs(face));
        const cos = Math.cos(rot[i]!) * d;
        const sin = Math.sin(rot[i]!) * d;
        ctx.setTransform(cos, sin, -sin, cos, x[i]! * d, y[i]! * d);
        if (shape[i] === DOT) {
          ctx.beginPath();
          ctx.ellipse(0, 0, pw[i]! / 2, tall / 2, 0, 0, TAU);
          ctx.fill();
        } else {
          ctx.fillRect(-pw[i]! / 2, -tall / 2, pw[i]!, tall);
        }
      }
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.globalAlpha = 1;
    },
  };
}

// --- sparks ---

export interface SparkOptions {
  /** Default: every hue of the palette (`partyColors`). */
  colors?: readonly string[];
  /** The most sparks alive at once. Default 100. */
  cap?: number;
  /** px/s^2, downward. Default 220. */
  gravity?: number;
  /** Speed lost per second (1 / s). Default 2.4. */
  drag?: number;
  /** Squares instead of dots: the pixel look. Default false. */
  square?: boolean;
  /** With `square`: snap positions and sizes to this many px. Default 0. */
  snap?: number;
}

export interface Sparks {
  live(): number;
  /**
   * One spark at (x, y) moving at (vx, vy) px/s that lives `lifeMs` and is
   * `size` px across. `color` is an index into the pool's colours; leave
   * it out for a random one. False when the pool is full.
   */
  spawn(
    x: number,
    y: number,
    vx: number,
    vy: number,
    lifeMs: number,
    size: number,
    color?: number,
  ): boolean;
  /** `n` sparks flying out of one point in every direction. */
  ring(
    x: number,
    y: number,
    n: number,
    speedMin: number,
    speedMax: number,
    lifeMs: number,
    size: number,
    color?: number,
  ): void;
  /** Move every spark by `dt` ms. */
  step(dt: number, env: SceneEnv): void;
  draw(ctx: CanvasRenderingContext2D, env: SceneEnv): void;
}

/**
 * Small short-lived lights: muzzle sparks, firework stars, twinkles. They
 * fade and shrink over their life.
 */
export function createSparks(
  env: SceneEnv,
  options: SparkOptions = {},
): Sparks {
  const cap = Math.max(1, Math.floor(options.cap ?? 100));
  const { rand, palette } = env;
  const colors = options.colors?.length
    ? [...options.colors]
    : partyColors(palette);
  const gravity = options.gravity ?? 220;
  const dragRate = options.drag ?? 2.4;
  const square = options.square ?? false;
  const snap = Math.max(0, options.snap ?? 0);

  const x = new Float32Array(cap);
  const y = new Float32Array(cap);
  const vx = new Float32Array(cap);
  const vy = new Float32Array(cap);
  const age = new Float32Array(cap);
  const life = new Float32Array(cap);
  const size = new Float32Array(cap);
  const color = new Uint8Array(cap);
  let n = 0;

  function spawn(
    px: number,
    py: number,
    pvx: number,
    pvy: number,
    lifeMs: number,
    px2: number,
    c = -1,
  ): boolean {
    if (n >= cap || !(lifeMs > 0)) return false;
    const i = n++;
    x[i] = px;
    y[i] = py;
    vx[i] = pvx;
    vy[i] = pvy;
    age[i] = 0;
    life[i] = lifeMs / 1000;
    size[i] = px2;
    color[i] = c >= 0 ? c % colors.length : Math.floor(rand() * colors.length);
    return true;
  }

  return {
    live: () => n,
    spawn,
    ring(px, py, count, speedMin, speedMax, lifeMs, px2, c = -1) {
      const turn = rand() * TAU;
      for (let k = 0; k < count; k++) {
        const a = turn + (k / count) * TAU + (rand() - 0.5) * 0.2;
        const v = between(rand, speedMin, speedMax);
        const l = lifeMs * between(rand, 0.75, 1);
        if (!spawn(px, py, Math.cos(a) * v, Math.sin(a) * v, l, px2, c)) return;
      }
    },
    step(dtMs, e) {
      const dt = dtMs / 1000;
      if (dt <= 0) return;
      const drag = Math.exp(-dragRate * dt);
      const floor = e.h + 60;
      for (let i = 0; i < n; i++) {
        vx[i] = vx[i]! * drag;
        vy[i] = (vy[i]! + gravity * dt) * drag;
        x[i] = x[i]! + vx[i]! * dt;
        y[i] = y[i]! + vy[i]! * dt;
        age[i] = age[i]! + dt;
        if (age[i]! >= life[i]! || y[i]! > floor) {
          n -= 1;
          if (i < n) {
            x[i] = x[n]!;
            y[i] = y[n]!;
            vx[i] = vx[n]!;
            vy[i] = vy[n]!;
            age[i] = age[n]!;
            life[i] = life[n]!;
            size[i] = size[n]!;
            color[i] = color[n]!;
          }
          i -= 1;
        }
      }
    },
    draw(ctx, _e) {
      if (n === 0) return;
      let style = -1;
      for (let i = 0; i < n; i++) {
        const left = clamp01(1 - age[i]! / life[i]!);
        ctx.globalAlpha = left * Math.sqrt(left);
        if (color[i] !== style) {
          style = color[i]!;
          ctx.fillStyle = colors[style]!;
        }
        let s = size[i]! * (0.45 + 0.55 * left);
        if (square) {
          let sx = x[i]! - s / 2;
          let sy = y[i]! - s / 2;
          if (snap > 0) {
            s = Math.max(snap, Math.round(s / snap) * snap);
            sx = Math.round(sx / snap) * snap;
            sy = Math.round(sy / snap) * snap;
          }
          ctx.fillRect(sx, sy, s, s);
        } else {
          ctx.beginPath();
          ctx.arc(x[i]!, y[i]!, s / 2, 0, TAU);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    },
  };
}

// --- rings and glows ---

/**
 * A shockwave ring at progress `p` (0 to 1): it grows to `maxRadius`,
 * thins from `width` px and fades. Draws nothing outside 0..1.
 */
export function drawShockwave(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  p: number,
  maxRadius: number,
  color: string,
  width = 10,
): void {
  if (!(p > 0 && p < 1) || maxRadius <= 0) return;
  ctx.globalAlpha = 0.6 * (1 - p);
  ctx.strokeStyle = color;
  ctx.lineWidth = lerp(width, 1, p);
  ctx.beginPath();
  ctx.arc(x, y, maxRadius * easeOutQuart(p), 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

export interface Glow {
  /** A soft round light of `radius` px at `alpha` (0 to 1). */
  draw(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    alpha: number,
  ): void;
}

/**
 * A radial light in one colour: muzzle flashes, burst flashes. One gradient
 * of radius 1 around the origin is built per canvas and scaled into place
 * for every draw, so a flash makes no gradient per frame.
 */
export function createGlow(color: string): Glow {
  const core = withAlpha(color, 1);
  const edge = withAlpha(color, 0);
  let owner: CanvasRenderingContext2D | null = null;
  let fill: CanvasGradient | null = null;
  return {
    draw(ctx, x, y, radius, alpha) {
      if (!(radius > 0) || !(alpha > 0)) return;
      if (owner !== ctx || !fill) {
        fill = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        fill.addColorStop(0, core);
        fill.addColorStop(1, edge);
        owner = ctx;
      }
      // save/restore keeps the caller's transform, alpha and fill.
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(radius, radius);
      ctx.globalAlpha = Math.min(1, alpha);
      ctx.fillStyle = fill;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    },
  };
}

export type Edge = "left" | "right" | "top" | "bottom";
const ALL_EDGES: readonly Edge[] = ["left", "right", "top", "bottom"];

export interface EdgeGlow {
  /** Light the window edges at `alpha` (0 to 1). Default: all four. */
  draw(
    ctx: CanvasRenderingContext2D,
    env: SceneEnv,
    alpha: number,
    edges?: readonly Edge[],
  ): void;
}

/**
 * Light that leans in from the window edges, `depth` px deep. The four
 * gradients are built once per window size.
 */
export function createEdgeGlow(color: string, depth = 80): EdgeGlow {
  const core = withAlpha(color, 1);
  const edge = withAlpha(color, 0);
  let w = -1;
  let h = -1;
  let owner: CanvasRenderingContext2D | null = null;
  const fills: Partial<Record<Edge, CanvasGradient>> = {};

  function build(ctx: CanvasRenderingContext2D, e: SceneEnv): void {
    const line = (x0: number, y0: number, x1: number, y1: number) => {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, core);
      g.addColorStop(1, edge);
      return g;
    };
    fills.left = line(0, 0, depth, 0);
    fills.right = line(e.w, 0, e.w - depth, 0);
    fills.top = line(0, 0, 0, depth);
    fills.bottom = line(0, e.h, 0, e.h - depth);
    w = e.w;
    h = e.h;
    owner = ctx;
  }

  return {
    draw(ctx, e, alpha, edges = ALL_EDGES) {
      if (!(alpha > 0) || depth <= 0) return;
      if (owner !== ctx || w !== e.w || h !== e.h) build(ctx, e);
      ctx.globalAlpha = Math.min(1, alpha);
      for (const side of edges) {
        ctx.fillStyle = fills[side]!;
        if (side === "left") ctx.fillRect(0, 0, depth, e.h);
        else if (side === "right") ctx.fillRect(e.w - depth, 0, depth, e.h);
        else if (side === "top") ctx.fillRect(0, 0, e.w, depth);
        else ctx.fillRect(0, e.h - depth, e.w, depth);
      }
      ctx.globalAlpha = 1;
    },
  };
}

// --- the loop ---

export interface RunOptions {
  /** Tasks done today, passed on to the scene. */
  count: number;
  /** Called once, when `durationMs` have passed. Not called on cancel. */
  onDone: () => void;
  /** Default Math.random; tests pass `seededRand`. */
  rand?: () => number;
  /** Default `readPalette()`; null paints nothing. */
  palette?: Palette | null;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  try {
    return canvas.getContext("2d");
  } catch {
    return null;
  }
}

/**
 * Play `scene` on `canvas` and call `onDone` when its time is up. Returns
 * a cancel that stops the loop and wipes the canvas at once.
 *
 * Time comes from requestAnimationFrame's own timestamps. With no 2D
 * context or no palette nothing is painted, and `onDone` still comes on
 * time. In a hidden window frames do not tick at all: the caller keeps a
 * timer of its own for that.
 */
export function runScene(
  canvas: HTMLCanvasElement,
  scene: Scene,
  options: RunOptions,
): () => void {
  const palette =
    options.palette !== undefined ? options.palette : readPalette();
  // No colours, nothing to paint: leave the context alone.
  const ctx = palette ? context2d(canvas) : null;
  let env: SceneEnv | null = null;
  let run: SceneRun | null = null;

  const resize = (): void => {
    if (!env) return;
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    env.w = Math.max(1, canvas.clientWidth || window.innerWidth || 1);
    env.h = Math.max(1, canvas.clientHeight || window.innerHeight || 1);
    env.dpr = dpr;
    // Setting the size also clears the canvas and resets the context.
    canvas.width = Math.round(env.w * dpr);
    canvas.height = Math.round(env.h * dpr);
  };

  const wipe = (): void => {
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  if (ctx && palette) {
    env = {
      w: 1,
      h: 1,
      dpr: 1,
      palette,
      count: options.count,
      rand: options.rand ?? Math.random,
    };
    resize();
    try {
      run = scene.start(env);
    } catch {
      run = null;
    }
  }

  let frame = 0;
  let startedAt = -1;
  let last = 0;
  let over = false;

  const stop = (): void => {
    over = true;
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", resize);
    wipe();
    canvas.style.opacity = "";
  };

  const tick = (stamp: number): void => {
    if (over) return;
    const now = Number.isFinite(stamp) ? stamp : performance.now();
    if (startedAt < 0) {
      startedAt = now;
      last = now;
    }
    const t = now - startedAt;
    const dt = Math.min(Math.max(now - last, 0), MAX_DT_MS);
    last = now;
    if (t >= scene.durationMs) {
      stop();
      options.onDone();
      return;
    }
    if (ctx && env && run) {
      ctx.setTransform(env.dpr, 0, 0, env.dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, env.w, env.h);
      try {
        run.frame(ctx, t, dt, env);
      } catch {
        // A broken scene must not take the page down: stop painting.
        run = null;
        wipe();
      }
      const left = scene.durationMs - t;
      if (left < END_FADE_MS)
        canvas.style.opacity = String(Math.max(0, left / END_FADE_MS));
    }
    frame = requestAnimationFrame(tick);
  };

  window.addEventListener("resize", resize);
  frame = requestAnimationFrame(tick);
  return () => {
    if (!over) stop();
  };
}
