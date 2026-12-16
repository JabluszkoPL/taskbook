/**
 * Test only: a stand-in for CanvasRenderingContext2D (jsdom has no canvas)
 * that counts what a scene asks of it and notes every number that is not
 * finite, plus a synthetic palette, since no stylesheet is loaded in tests.
 * It keeps every colour a scene paints with and, when asked to, the
 * arguments of chosen calls, so a test can see where things were drawn.
 */
import type { Palette, SceneEnv } from "./engine";
import { seededRand } from "./engine";

/** The calls that put pixels on the canvas. */
const DRAWS = new Set([
  "fillRect",
  "strokeRect",
  "fill",
  "stroke",
  "fillText",
  "strokeText",
  "drawImage",
  "putImageData",
]);

/** One logged call: its arguments and the fill colour at that moment. */
export interface FakeCall {
  name: string;
  args: number[];
  /** `fillStyle` when it was called; a gradient is not a string. */
  fill: unknown;
}

export interface FakeContext {
  ctx: CanvasRenderingContext2D;
  /** How often each method was called. */
  calls: Record<string, number>;
  /** Calls that paint (fillRect, fill, stroke, ...). */
  draws(): number;
  /** "method(args)" or "property = value" for every non-finite number. */
  nonFinite: string[];
  /** Property values as last assigned. */
  props: Record<string, unknown>;
  /** Every colour given to fillStyle, strokeStyle or a gradient stop. */
  colors: Set<string>;
  /** The calls to the methods named in `log`, in order. Empty it at will. */
  log: FakeCall[];
}

export interface FakeContextOptions {
  /** Methods whose calls are kept in `log`, e.g. ["fillRect"]. */
  log?: readonly string[];
}

export function makeFakeContext(options: FakeContextOptions = {}): FakeContext {
  const calls: Record<string, number> = {};
  const nonFinite: string[] = [];
  const colors = new Set<string>();
  const log: FakeCall[] = [];
  const logged = new Set(options.log ?? []);
  // What a fresh context answers when a scene reads before it writes.
  const props: Record<string, unknown> = {
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    lineWidth: 1,
    fillStyle: "",
    strokeStyle: "",
    font: "",
    imageSmoothingEnabled: true,
  };
  const gradient = {
    addColorStop(offset: number, color: string) {
      calls.addColorStop = (calls.addColorStop ?? 0) + 1;
      if (!Number.isFinite(offset) || typeof color !== "string")
        nonFinite.push(`addColorStop(${offset}, ${String(color)})`);
      else colors.add(color);
    },
  };
  const methods = new Map<string, (...args: unknown[]) => unknown>();
  const method = (name: string) => {
    let fn = methods.get(name);
    if (!fn) {
      fn = (...args: unknown[]) => {
        calls[name] = (calls[name] ?? 0) + 1;
        for (const a of args) {
          if (typeof a === "number" && !Number.isFinite(a)) {
            if (nonFinite.length < 20)
              nonFinite.push(`${name}(${args.map(String).join(", ")})`);
            break;
          }
        }
        if (logged.has(name))
          log.push({
            name,
            args: args.filter((a): a is number => typeof a === "number"),
            fill: props.fillStyle,
          });
        if (name === "createLinearGradient") return gradient;
        if (name === "createRadialGradient") return gradient;
        if (name === "createPattern") return {};
        if (name === "measureText")
          return { width: String(args[0] ?? "").length * 8 };
        if (name === "getTransform") return { a: 1, b: 0, c: 0, d: 1 };
        return undefined;
      };
      methods.set(name, fn);
    }
    return fn;
  };
  const ctx = new Proxy(
    {},
    {
      get(_target, key) {
        if (typeof key !== "string") return undefined;
        if (key === "canvas") return { width: 0, height: 0 };
        return key in props ? props[key] : method(key);
      },
      set(_target, key, value) {
        if (typeof key !== "string") return true;
        if (typeof value === "number" && !Number.isFinite(value)) {
          if (nonFinite.length < 20) nonFinite.push(`${key} = ${value}`);
        }
        if (
          (key === "fillStyle" || key === "strokeStyle") &&
          typeof value === "string"
        )
          colors.add(value);
        props[key] = value;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    calls,
    draws: () =>
      Object.entries(calls).reduce(
        (sum, [name, n]) => (DRAWS.has(name) ? sum + n : sum),
        0,
      ),
    nonFinite,
    props,
    colors,
    log,
  };
}

/** Colours in the shape of the design tokens; made up for tests. */
export const TEST_PALETTE: Palette = {
  cats: [
    "#408050",
    "#6080b0",
    "#c08830",
    "#b06070",
    "#8068b0",
    "#409090",
    "#c05840",
    "#88a048",
    "#d07838",
    "#5088a0",
  ],
  gold: "#d0a030",
  accent: "#306840",
  ok: "#408850",
  hot: "#c05038",
  purple: "#7858a8",
  light: "#fffcf8",
  ink: "#282420",
  // As readPalette makes it for a light panel: gold moved toward hot.
  glint: "#ca8033",
};

export function makeEnv(w: number, h: number, seed = 1, dpr = 1): SceneEnv {
  return {
    w,
    h,
    dpr,
    palette: TEST_PALETTE,
    count: 5,
    rand: seededRand(seed),
  };
}
