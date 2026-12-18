/**
 * The celebration sounds against a hand-written fake AudioContext that
 * records every node, start/stop time and gain automation, and notes what
 * a real context would reject or play as a click (a time in the past, an
 * exponential ramp to or from 0, automation out of order).
 */
import type { CelebrationVolume } from "@taskbook/core";
import type { CelebrationVariant } from "./celebrate";
import {
  BRASS_DETUNE,
  CHIME_NOTES,
  CHIME_PARTIALS,
  DONE_GAIN,
  DONE_NOTES,
  DONE_SOUNDS,
  FIREWORKS_CHORDS,
  FIREWORKS_TIMPANI,
  LOOT_COINS,
  LOOT_RUN,
  STAGE_BASS,
  STAGE_DRUMS,
  STAGE_HARMONY,
  STAGE_LEAD,
  VOLUME_GAIN,
  pitch,
  playCelebrationSound,
  playDoneSound,
  resetCelebrationSound,
  stopCelebrationSound,
} from "./celebrationSound";

const VARIANTS: readonly CelebrationVariant[] = [
  "cannons",
  "stage",
  "loot",
  "fireworks",
];
const VOLUMES: readonly CelebrationVolume[] = ["low", "medium", "high"];

// --- The fake --------------------------------------------------------------

interface ParamEvent {
  kind: "set" | "linear" | "exp" | "target";
  value: number;
  time: number;
  tau?: number;
}

class FakeParam {
  events: ParamEvent[] = [];
  constructor(
    private readonly ctx: FakeAudioContext,
    private readonly name: string,
    public value: number,
  ) {}

  private add(e: ParamEvent): this {
    const { problems, currentTime } = this.ctx;
    const last = this.events[this.events.length - 1];
    if (!Number.isFinite(e.value) || !Number.isFinite(e.time))
      problems.push(`${this.name}: ${e.kind} is not finite`);
    if (e.time < currentTime) problems.push(`${this.name}: in the past`);
    if (last && e.time < last.time)
      problems.push(`${this.name}: ${e.kind} out of order`);
    if (e.kind === "exp" && (e.value <= 0 || (last?.value ?? this.value) <= 0))
      problems.push(`${this.name}: exponential ramp to or from 0`);
    this.events.push(e);
    return this;
  }
  setValueAtTime(value: number, time: number): this {
    return this.add({ kind: "set", value, time });
  }
  linearRampToValueAtTime(value: number, time: number): this {
    return this.add({ kind: "linear", value, time });
  }
  exponentialRampToValueAtTime(value: number, time: number): this {
    return this.add({ kind: "exp", value, time });
  }
  setTargetAtTime(value: number, time: number, tau: number): this {
    return this.add({ kind: "target", value, time, tau });
  }
  last(): ParamEvent | undefined {
    return this.events[this.events.length - 1];
  }
}

class FakeNode {
  outputs: (FakeNode | FakeParam)[] = [];
  disconnected = false;
  constructor(
    readonly ctx: FakeAudioContext,
    readonly kind: string,
  ) {
    ctx.nodes.push(this);
  }
  param(name: string, value: number): FakeParam {
    return new FakeParam(this.ctx, `${this.kind}.${name}`, value);
  }
  connect<T extends FakeNode | FakeParam>(to: T): T {
    this.outputs.push(to);
    return to;
  }
  disconnect(): void {
    this.outputs = [];
    this.disconnected = true;
  }
}

class FakeSource extends FakeNode {
  startAt: number | null = null;
  stopAt: number | null = null;
  onended: (() => void) | null = null;
  start(time = 0): void {
    if (this.startAt !== null) throw new Error("started twice");
    if (time < this.ctx.currentTime)
      this.ctx.problems.push(`${this.kind}: started in the past`);
    this.startAt = time;
  }
  stop(time = this.ctx.currentTime): void {
    if (this.startAt === null) throw new Error("stopped before start");
    this.stopAt = time;
  }
}

class FakeOscillator extends FakeSource {
  type = "sine";
  wave: unknown = null;
  frequency = this.param("frequency", 440);
  detune = this.param("detune", 0);
  setPeriodicWave(wave: unknown): void {
    this.wave = wave;
    this.type = "custom";
  }
}

class FakeBufferSource extends FakeSource {
  buffer: unknown = null;
}

class FakeGain extends FakeNode {
  gain = this.param("gain", 1);
}

class FakeBiquad extends FakeNode {
  type = "lowpass";
  frequency = this.param("frequency", 350);
  Q = this.param("Q", 1);
}

class FakeDelay extends FakeNode {
  delayTime = this.param("delayTime", 0);
}

class FakeConvolver extends FakeNode {
  buffer: unknown = null;
}

class FakeCompressor extends FakeNode {
  threshold = this.param("threshold", -24);
  knee = this.param("knee", 30);
  ratio = this.param("ratio", 12);
  attack = this.param("attack", 0.003);
  release = this.param("release", 0.25);
}

class FakeAudioContext {
  static made: FakeAudioContext[] = [];
  /** The state a new context starts in. */
  static startState: "running" | "suspended" = "running";
  /** Whether resume() gets a suspended context running. */
  static resumes = true;
  /** Set to hold resume() back until the test lets it answer. */
  static holdResume = false;

  nodes: FakeNode[] = [];
  problems: string[] = [];
  currentTime = 10;
  sampleRate = 48_000;
  state: "running" | "suspended" | "closed" = FakeAudioContext.startState;
  destination = new FakeNode(this, "destination");
  resumeCalls = 0;
  suspendCalls = 0;
  /** The resume() calls that are held back, oldest first. */
  private held: (() => void)[] = [];

  constructor() {
    FakeAudioContext.made.push(this);
  }
  createOscillator(): FakeOscillator {
    return new FakeOscillator(this, "oscillator");
  }
  createBufferSource(): FakeBufferSource {
    return new FakeBufferSource(this, "noise");
  }
  createGain(): FakeGain {
    return new FakeGain(this, "gain");
  }
  createBiquadFilter(): FakeBiquad {
    return new FakeBiquad(this, "biquad");
  }
  createDelay(): FakeDelay {
    return new FakeDelay(this, "delay");
  }
  createConvolver(): FakeConvolver {
    return new FakeConvolver(this, "convolver");
  }
  createDynamicsCompressor(): FakeCompressor {
    return new FakeCompressor(this, "compressor");
  }
  createPeriodicWave(real: Float32Array, imag: Float32Array): unknown {
    return { real, imag };
  }
  createBuffer(channels: number, length: number, sampleRate: number): unknown {
    const data = Array.from(
      { length: channels },
      () => new Float32Array(length),
    );
    return { length, sampleRate, getChannelData: (ch: number) => data[ch] };
  }
  private wake(): void {
    if (FakeAudioContext.resumes && this.state !== "closed")
      this.state = "running";
  }
  resume(): Promise<void> {
    this.resumeCalls++;
    if (!FakeAudioContext.holdResume) {
      this.wake();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.held.push(resolve);
    });
  }
  /** Answers every held resume() at once, in the order they were asked. */
  release(): void {
    this.wake();
    for (const resolve of this.held.splice(0)) resolve();
  }
  suspend(): Promise<void> {
    this.suspendCalls++;
    this.state = "suspended";
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = "closed";
    return Promise.resolve();
  }

  // What the tests ask about.
  get oscillators(): FakeOscillator[] {
    return this.nodes.filter((n) => n instanceof FakeOscillator);
  }
  get sources(): FakeSource[] {
    return this.nodes.filter((n) => n instanceof FakeSource);
  }
  get limiter(): FakeNode {
    return this.nodes.find((n) => n.kind === "compressor")!;
  }
  get master(): FakeGain {
    return this.nodes.find(
      (n): n is FakeGain =>
        n instanceof FakeGain && n.outputs.includes(this.limiter),
    )!;
  }
  /** The per-sound gains, oldest first; a finished one is disconnected. */
  trims: FakeGain[] = [];
  /** Call after each play to note the trim it made. */
  noteTrim(): FakeGain {
    const trim = this.nodes.find(
      (n): n is FakeGain =>
        n instanceof FakeGain &&
        n.outputs.includes(this.master) &&
        !this.trims.includes(n),
    )!;
    this.trims.push(trim);
    return trim;
  }
}

/** Whether audio from `node` can reach `target` through the graph. */
function reaches(
  node: FakeNode,
  target: FakeNode,
  seen = new Set<FakeNode>(),
): boolean {
  if (node === target) return true;
  if (seen.has(node)) return false;
  seen.add(node);
  return node.outputs.some(
    (o) => o instanceof FakeNode && reaches(o, target, seen),
  );
}

/** Let `ms` go by on the timers and on the fake audio clock alike. */
function pass(ctx: FakeAudioContext, ms: number): void {
  for (let left = ms; left > 0; left -= 10) {
    const step = Math.min(10, left);
    ctx.currentTime += step / 1000;
    vi.advanceTimersByTime(step);
  }
}

function only(): FakeAudioContext {
  expect(FakeAudioContext.made).toHaveLength(1);
  return FakeAudioContext.made[0];
}

/** Oscillators each variant must schedule, counted from its note tables. */
const OSCILLATORS: Record<CelebrationVariant, number> = {
  cannons: CHIME_NOTES.length * CHIME_PARTIALS.length,
  // The three lines plus the vibrato on the lead's last note.
  stage: STAGE_LEAD.length + STAGE_HARMONY.length + STAGE_BASS.length + 1,
  // Two notes per coin, the run, its vibrato and the triangle under it.
  loot: LOOT_COINS.length * 2 + LOOT_RUN.length + 2,
  fireworks:
    FIREWORKS_CHORDS.reduce((n, c) => n + c.notes.length + c.bass.length, 0) *
      BRASS_DETUNE.length +
    FIREWORKS_TIMPANI.length,
};
const NOISE_HITS: Record<CelebrationVariant, number> = {
  cannons: 0,
  stage: STAGE_DRUMS.length,
  loot: 0,
  fireworks: 1,
};
/** Held last notes with a vibrato: one LFO each. */
const VIBRATOS: Record<CelebrationVariant, number> = {
  cannons: 0,
  stage: 1,
  loot: 1,
  fireworks: 0,
};
const TRIMS: Record<CelebrationVariant, number> = {
  cannons: 1,
  stage: 0.55,
  loot: 0.5,
  fireworks: 0.7,
};

beforeEach(() => {
  // setup.ts fakes only Date; fake the timers too.
  vi.useRealTimers();
  vi.useFakeTimers();
  FakeAudioContext.made = [];
  FakeAudioContext.startState = "running";
  FakeAudioContext.resumes = true;
  FakeAudioContext.holdResume = false;
});

afterEach(() => {
  resetCelebrationSound();
});

describe("without Web Audio", () => {
  it("is a silent no-op", () => {
    expect("AudioContext" in globalThis).toBe(false);
    expect(() => {
      playCelebrationSound("stage", "medium");
      stopCelebrationSound();
      resetCelebrationSound();
    }).not.toThrow();
  });

  it("does not throw when the context cannot be made", () => {
    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("no audio device");
        }
      },
    );
    expect(() => {
      playCelebrationSound("cannons", "high");
      stopCelebrationSound();
    }).not.toThrow();
  });

  it("uses the prefixed constructor where that is all there is", () => {
    vi.stubGlobal("webkitAudioContext", FakeAudioContext);
    playCelebrationSound("cannons", "medium");
    expect(only().oscillators).not.toHaveLength(0);
  });
});

describe("playCelebrationSound", () => {
  beforeEach(() => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
  });

  describe.each(VARIANTS)("%s", (variant) => {
    it("schedules its whole score ahead of the audio clock", () => {
      playCelebrationSound(variant, "medium");
      const ctx = only();
      expect(ctx.problems).toEqual([]);
      expect(ctx.oscillators).toHaveLength(OSCILLATORS[variant]);
      expect(ctx.sources).toHaveLength(
        OSCILLATORS[variant] + NOISE_HITS[variant],
      );

      for (const src of ctx.sources) {
        expect(src.startAt).toBeGreaterThanOrEqual(ctx.currentTime);
        expect(src.stopAt).toBeGreaterThan(src.startAt!);
      }
      for (const osc of ctx.oscillators) {
        const all = [
          osc.frequency.value,
          ...osc.frequency.events.map((e) => e.value),
        ];
        for (const hz of all) {
          expect(Number.isFinite(hz)).toBe(true);
          expect(hz).toBeGreaterThan(0);
        }
      }

      const first = Math.min(...ctx.sources.map((s) => s.startAt!));
      const last = Math.max(...ctx.sources.map((s) => s.stopAt!));
      expect(first - ctx.currentTime).toBeCloseTo(0.05, 5);
      expect(last - ctx.currentTime).toBeGreaterThanOrEqual(1.2);
      expect(last - ctx.currentTime).toBeLessThanOrEqual(2.8);
    });

    it("routes every voice through trim, master and limiter", () => {
      playCelebrationSound(variant, "medium");
      const ctx = only();
      const trim = ctx.noteTrim();
      expect(trim.gain.value).toBe(TRIMS[variant] * VOLUME_GAIN.medium);
      expect(ctx.limiter.outputs).toEqual([ctx.destination]);
      expect(ctx.master.outputs).toEqual([ctx.limiter]);
      // A vibrato oscillator feeds a detune param, not the output.
      const voices = ctx.sources.filter((src) => reaches(src, trim));
      expect(voices).toHaveLength(ctx.sources.length - VIBRATOS[variant]);
      for (const src of voices)
        expect(reaches(src, ctx.destination)).toBe(true);
      const wobbled = ctx.oscillators.filter((o) =>
        ctx.nodes.some((n) => n.outputs.includes(o.detune)),
      );
      expect(wobbled).toHaveLength(VIBRATOS[variant]);
    });

    it("starts and ends every envelope in silence", () => {
      playCelebrationSound(variant, "medium");
      const ctx = only();
      const envelopes = ctx.nodes.filter(
        (n): n is FakeGain =>
          n instanceof FakeGain && n.gain.events.some((e) => e.kind === "exp"),
      );
      expect(envelopes.length).toBeGreaterThan(0);
      for (const env of envelopes) {
        expect(env.gain.events[0]).toMatchObject({ kind: "set", value: 1e-4 });
        expect(env.gain.last()).toMatchObject({ kind: "exp", value: 1e-4 });
      }
    });

    it("lets go of a voice when it has ended", () => {
      playCelebrationSound(variant, "medium");
      const src = only().sources[0];
      src.onended?.();
      expect(src.disconnected).toBe(true);
    });
  });

  // The volume is on the sound's own gain and the shared master stays at 1.
  // Trim and master are in series, so what reaches the limiter is still the
  // variant's trim times the volume gain.
  it.each(VARIANTS.flatMap((v) => VOLUMES.map((vol) => [v, vol] as const)))(
    "gives %s its own level at %s and leaves the master alone",
    (variant, volume) => {
      playCelebrationSound(variant, volume);
      const ctx = only();
      const trim = ctx.noteTrim();
      expect(trim.outputs).toEqual([ctx.master]);
      expect(trim.gain.value).toBe(TRIMS[variant] * VOLUME_GAIN[volume]);
      expect(trim.gain.events).toEqual([]);
      expect(ctx.master.gain.value).toBe(1);
      expect(ctx.master.gain.events).toEqual([]);
    },
  );

  it("keeps the volumes quiet and in order", () => {
    expect(VOLUME_GAIN).toEqual({ low: 0.09, medium: 0.18, high: 0.32 });
  });

  it("plays the chip lead on a pulse wave", () => {
    playCelebrationSound("stage", "medium");
    const custom = only().oscillators.filter((o) => o.type === "custom");
    expect(custom).toHaveLength(STAGE_LEAD.length);
  });

  it("falls back to a square wave without createPeriodicWave", () => {
    vi.stubGlobal(
      "AudioContext",
      class extends FakeAudioContext {
        createPeriodicWave(): unknown {
          throw new Error("not supported");
        }
      },
    );
    playCelebrationSound("stage", "medium");
    const ctx = only();
    expect(ctx.oscillators).toHaveLength(OSCILLATORS.stage);
    expect(ctx.oscillators.filter((o) => o.type === "custom")).toEqual([]);
  });

  it("ignores a variant it does not know", () => {
    expect(() =>
      playCelebrationSound("nope" as CelebrationVariant, "medium"),
    ).not.toThrow();
    expect(FakeAudioContext.made).toEqual([]);
  });

  it("reuses one context", () => {
    playCelebrationSound("cannons", "medium");
    playCelebrationSound("loot", "medium");
    expect(FakeAudioContext.made).toHaveLength(1);
  });
});

describe("a context that will not run", () => {
  beforeEach(() => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    FakeAudioContext.startState = "suspended";
  });

  it("schedules nothing when resume() does not get it running", async () => {
    FakeAudioContext.resumes = false;
    playCelebrationSound("stage", "medium");
    await vi.advanceTimersByTimeAsync(5000);
    const ctx = only();
    expect(ctx.resumeCalls).toBe(1);
    expect(ctx.sources).toEqual([]);
  });

  it("plays once resume() has it running", async () => {
    playCelebrationSound("stage", "medium");
    const ctx = only();
    expect(ctx.sources).toEqual([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.oscillators).toHaveLength(OSCILLATORS.stage);
    expect(ctx.problems).toEqual([]);
  });

  it("does not play late when resume() answers long after", async () => {
    FakeAudioContext.holdResume = true;
    playCelebrationSound("stage", "medium");
    const ctx = only();
    await vi.advanceTimersByTimeAsync(3000);
    ctx.release();
    await vi.advanceTimersByTimeAsync(50);
    expect(ctx.sources).toEqual([]);
    // Running with nothing to play: the device is released again.
    expect(ctx.suspendCalls).toBe(1);
    expect(ctx.state).toBe("suspended");
  });

  it("drops a play that was stopped while waiting for resume()", async () => {
    FakeAudioContext.holdResume = true;
    playCelebrationSound("stage", "medium");
    const ctx = only();
    stopCelebrationSound();
    ctx.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.sources).toEqual([]);
  });

  // The stop's suspend timer comes while the device is still waking up and
  // finds nothing to suspend. When resume() then answers, the context must
  // not stay running with nothing to play.
  it("releases the device when resume() answers after the stop gave up", async () => {
    FakeAudioContext.holdResume = true;
    playCelebrationSound("stage", "medium");
    const ctx = only();
    stopCelebrationSound();
    await vi.advanceTimersByTimeAsync(300);
    expect(ctx.suspendCalls).toBe(0);
    expect(ctx.state).toBe("suspended");
    ctx.release();
    await vi.advanceTimersByTimeAsync(100);
    expect(ctx.sources).toEqual([]);
    expect(ctx.suspendCalls).toBe(1);
    expect(ctx.state).toBe("suspended");
  });

  // React StrictMode's order. The dropped first play must not suspend the
  // context under the second one.
  it("plays the last of play, stop, play asked while waking up", async () => {
    FakeAudioContext.holdResume = true;
    playCelebrationSound("stage", "medium");
    stopCelebrationSound();
    playCelebrationSound("loot", "medium");
    const ctx = only();
    expect(ctx.resumeCalls).toBe(2);
    ctx.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.oscillators).toHaveLength(OSCILLATORS.loot);
    const trim = ctx.noteTrim();
    pass(ctx, 500);
    expect(ctx.suspendCalls).toBe(0);
    expect(ctx.state).toBe("running");
    expect(trim.disconnected).toBe(false);
    expect(ctx.problems).toEqual([]);
  });
});

describe("replacing and stopping", () => {
  beforeEach(() => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
  });

  it("fades the first sound when a second one starts", () => {
    playCelebrationSound("stage", "low");
    const ctx = only();
    const first = ctx.noteTrim();
    const firstSources = [...ctx.sources];
    ctx.currentTime += 0.5;
    const now = ctx.currentTime;

    playCelebrationSound("loot", "high");
    const second = ctx.noteTrim();
    // The first sound fades from its own level, at its own volume.
    expect(first.gain.events).toEqual([
      { kind: "set", value: 0.55 * VOLUME_GAIN.low, time: now },
      { kind: "target", value: 0, time: now, tau: 0.03 },
    ]);
    for (const src of firstSources)
      expect(src.stopAt).toBeLessThanOrEqual(now + 0.2);
    expect(second.gain.value).toBe(0.5 * VOLUME_GAIN.high);
    expect(second.gain.events).toEqual([]);
    // Nothing shared changes level under the fade: no step.
    expect(ctx.master.gain.value).toBe(1);
    expect(ctx.master.gain.events).toEqual([]);
    expect(ctx.oscillators).toHaveLength(OSCILLATORS.stage + OSCILLATORS.loot);
    expect(ctx.problems).toEqual([]);

    expect(first.disconnected).toBe(false);
    vi.advanceTimersByTime(300);
    expect(first.disconnected).toBe(true);
    expect(second.disconnected).toBe(false);
  });

  // The app's order: the old scene's cleanup stops, then the new scene
  // plays in the same tick. The fading sound must not jump to the new
  // volume (low to high would be a step of +11 dB).
  it("keeps a stopped sound at its volume when the next one is louder", () => {
    playCelebrationSound("stage", "low");
    const ctx = only();
    const first = ctx.noteTrim();
    ctx.currentTime += 1;
    const now = ctx.currentTime;

    stopCelebrationSound();
    playCelebrationSound("cannons", "high");
    const second = ctx.noteTrim();
    expect(first.outputs).toEqual([ctx.master]);
    expect(first.gain.events).toEqual([
      { kind: "set", value: 0.55 * VOLUME_GAIN.low, time: now },
      { kind: "target", value: 0, time: now, tau: 0.03 },
    ]);
    expect(second.gain.value).toBe(1 * VOLUME_GAIN.high);
    expect(second.gain.events).toEqual([]);
    expect(ctx.master.gain.value).toBe(1);
    expect(ctx.master.gain.events).toEqual([]);
    expect(ctx.problems).toEqual([]);
  });

  it("cuts a sound that has not reached its first note", () => {
    playCelebrationSound("stage", "medium");
    const ctx = only();
    const first = ctx.noteTrim();
    const firstSources = [...ctx.sources];
    playCelebrationSound("stage", "medium");
    expect(first.disconnected).toBe(true);
    expect(first.gain.events).toEqual([]);
    for (const src of firstSources) expect(src.stopAt).toBe(ctx.currentTime);
    expect(ctx.noteTrim().disconnected).toBe(false);
  });

  it("stop fades fast, then suspends the context", () => {
    playCelebrationSound("fireworks", "medium");
    const ctx = only();
    const trim = ctx.noteTrim();
    ctx.currentTime += 1;
    stopCelebrationSound();
    expect(trim.gain.last()).toEqual({
      kind: "target",
      value: 0,
      time: ctx.currentTime,
      tau: 0.03,
    });
    expect(ctx.suspendCalls).toBe(0);
    pass(ctx, 150);
    expect(ctx.suspendCalls).toBe(0);
    pass(ctx, 150);
    expect(ctx.suspendCalls).toBe(1);
    expect(trim.disconnected).toBe(true);
    expect(ctx.state).toBe("suspended");
  });

  it("suspends by itself after the tail of a sound", () => {
    playCelebrationSound("loot", "medium");
    const ctx = only();
    const trim = ctx.noteTrim();
    const length =
      Math.max(...ctx.sources.map((s) => s.stopAt!)) - ctx.currentTime;
    pass(ctx, length * 1000);
    expect(ctx.suspendCalls).toBe(0);
    expect(trim.disconnected).toBe(false);
    pass(ctx, 500);
    expect(ctx.suspendCalls).toBe(1);
    expect(trim.disconnected).toBe(true);
  });

  // After a resume the audio clock starts late, while the device wakes up:
  // a timer alone would suspend into the last note.
  it("waits for the audio clock before it suspends", () => {
    playCelebrationSound("loot", "medium");
    const ctx = only();
    const trim = ctx.noteTrim();
    vi.advanceTimersByTime(400);
    pass(ctx, 1300);
    expect(ctx.suspendCalls).toBe(0);
    expect(trim.disconnected).toBe(false);
    pass(ctx, 300);
    expect(ctx.suspendCalls).toBe(0);
    pass(ctx, 150);
    expect(ctx.suspendCalls).toBe(1);
    expect(trim.disconnected).toBe(true);
  });

  it("does not wait forever for a clock that stands still", () => {
    playCelebrationSound("loot", "medium");
    const ctx = only();
    vi.advanceTimersByTime(3000);
    expect(ctx.suspendCalls).toBe(0);
    vi.advanceTimersByTime(3000);
    expect(ctx.suspendCalls).toBe(1);
  });

  it("a new play cancels the pending suspend and resumes after one", async () => {
    playCelebrationSound("loot", "medium");
    const ctx = only();
    stopCelebrationSound();
    vi.advanceTimersByTime(100);
    playCelebrationSound("loot", "medium");
    pass(ctx, 1000);
    expect(ctx.suspendCalls).toBe(0);

    pass(ctx, 1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.suspendCalls).toBe(1);
    const before = ctx.sources.length;
    playCelebrationSound("cannons", "medium");
    expect(ctx.resumeCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.sources).toHaveLength(before + OSCILLATORS.cannons);
  });

  it("stop with nothing playing is harmless", () => {
    expect(() => stopCelebrationSound()).not.toThrow();
    expect(FakeAudioContext.made).toEqual([]);
  });

  it("reset closes the context and the next play makes a new one", () => {
    playCelebrationSound("cannons", "medium");
    const ctx = only();
    resetCelebrationSound();
    expect(ctx.state).toBe("closed");
    vi.advanceTimersByTime(10_000);
    expect(ctx.suspendCalls).toBe(0);
    playCelebrationSound("cannons", "medium");
    expect(FakeAudioContext.made).toHaveLength(2);
  });
});

describe("the music stays original", () => {
  it("names notes in equal temperament", () => {
    expect(pitch("A4")).toBe(440);
    expect(pitch("D5")).toBeCloseTo(587.33, 2);
    expect(pitch("C#6")).toBeCloseTo(1108.73, 2);
    expect(pitch("C2")).toBeCloseTo(65.41, 2);
  });

  // The fanfare written for Taskbook. If this list changes, the new tune
  // must be an original one too: never the melody of an existing game.
  it("keeps the documented lead of the 8-bit fanfare", () => {
    expect(STAGE_LEAD.map((n) => n.note)).toEqual([
      "A4",
      "D5",
      "F#5",
      "E5",
      "D5",
      "A5",
      "G5",
      "F#5",
      "G5",
      "A5",
      "B5",
      "C#6",
      "D6",
    ]);
    expect(STAGE_LEAD.map((n) => n.at)).toEqual([
      0, 90, 180, 360, 450, 540, 900, 990, 1080, 1170, 1260, 1440, 1620,
    ]);
  });

  it("keeps the coin blips a fifth apart, not the well-known fourth", () => {
    for (const coin of LOOT_COINS) {
      const semitones = 12 * Math.log2(pitch(coin.high) / pitch(coin.low));
      expect(semitones).toBeCloseTo(7, 6);
    }
  });

  it("keeps every table inside the 1.2 to 2.6 s budget", () => {
    const end = (notes: readonly { at: number; dur: number }[]): number =>
      Math.max(...notes.map((n) => n.at + n.dur));
    expect(end(STAGE_LEAD)).toBeLessThanOrEqual(2600);
    expect(end(STAGE_HARMONY)).toBeLessThanOrEqual(end(STAGE_LEAD));
    expect(end(STAGE_BASS)).toBeLessThanOrEqual(end(STAGE_LEAD));
    expect(end(STAGE_DRUMS)).toBeLessThanOrEqual(end(STAGE_LEAD));
    expect(end(FIREWORKS_CHORDS)).toBeLessThanOrEqual(2100);
  });
});

describe("the done sounds", () => {
  beforeEach(() => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
  });

  /** Oscillators a done sound schedules: one per note and partial. */
  const oscillatorsOf = (name: (typeof DONE_SOUNDS)[number]) =>
    DONE_NOTES[name].reduce((n, note) => n + (note.partials?.length ?? 1), 0);

  it("are five, each its own", () => {
    expect(DONE_SOUNDS).toHaveLength(5);
    const tables = DONE_SOUNDS.map((name) => JSON.stringify(DONE_NOTES[name]));
    expect(new Set(tables).size).toBe(DONE_SOUNDS.length);
  });

  describe.each(DONE_SOUNDS)("%s", (name) => {
    it("is short, quiet and scheduled ahead of the audio clock", () => {
      playDoneSound(name);
      const ctx = only();
      expect(ctx.problems).toEqual([]);
      expect(ctx.oscillators).toHaveLength(oscillatorsOf(name));
      const first = Math.min(...ctx.sources.map((s) => s.startAt!));
      const last = Math.max(...ctx.sources.map((s) => s.stopAt!));
      expect(first - ctx.currentTime).toBeCloseTo(0.05, 5);
      // Well under a second from the click to silence.
      expect(last - ctx.currentTime).toBeLessThanOrEqual(0.65);

      const trim = ctx.noteTrim();
      expect(trim.gain.value).toBe(DONE_GAIN);
      for (const src of ctx.sources)
        expect(reaches(src, ctx.destination)).toBe(true);
      const envelopes = ctx.nodes.filter(
        (n): n is FakeGain =>
          n instanceof FakeGain && n.gain.events.some((e) => e.kind === "exp"),
      );
      expect(envelopes).toHaveLength(oscillatorsOf(name));
      for (const env of envelopes) {
        expect(env.gain.events[0]).toMatchObject({ kind: "set", value: 1e-4 });
        expect(env.gain.last()).toMatchObject({ kind: "exp", value: 1e-4 });
      }
    });
  });

  it("ignores a name it does not know", () => {
    playDoneSound("gong" as never);
    expect(FakeAudioContext.made).toEqual([]);
  });

  it("plays over a celebration without cutting it, and the other way round", () => {
    playCelebrationSound("stage", "medium");
    const ctx = only();
    const celebration = ctx.noteTrim();
    ctx.currentTime += 0.5;
    playDoneSound("bell");
    const tick = ctx.noteTrim();
    ctx.currentTime += 0.1;
    playDoneSound("pluck");
    const next = ctx.noteTrim();
    expect(celebration.gain.events).toEqual([]);
    expect(tick.gain.events).toEqual([]);

    playCelebrationSound("cannons", "medium");
    ctx.noteTrim();
    // The first celebration fades; the done sounds ring on.
    expect(celebration.gain.last()).toMatchObject({ kind: "target", value: 0 });
    expect(tick.gain.events).toEqual([]);
    expect(next.gain.events).toEqual([]);
    expect(tick.disconnected).toBe(false);
    expect(ctx.problems).toEqual([]);
  });

  it("keeps the device until the last one has died away, then lets go", () => {
    playDoneSound("bell");
    const ctx = only();
    const tick = ctx.noteTrim();
    // A stop elsewhere asks to suspend in 0.25 s; the bell rings longer.
    stopCelebrationSound();
    pass(ctx, 300);
    expect(ctx.suspendCalls).toBe(0);
    expect(tick.disconnected).toBe(false);
    pass(ctx, 700);
    expect(ctx.suspendCalls).toBe(1);
    expect(tick.disconnected).toBe(true);
  });

  it("wakes a suspended context, and never drops a celebration waiting with it", async () => {
    FakeAudioContext.startState = "suspended";
    FakeAudioContext.holdResume = true;
    playCelebrationSound("cannons", "medium");
    playDoneSound("sparkle");
    const ctx = only();
    expect(ctx.oscillators).toHaveLength(0);
    ctx.release();
    await vi.waitFor(() =>
      expect(ctx.oscillators).toHaveLength(
        OSCILLATORS.cannons + oscillatorsOf("sparkle"),
      ),
    );
    expect(ctx.problems).toEqual([]);
  });

  it("plays only the last of several asked while waking up", async () => {
    FakeAudioContext.startState = "suspended";
    FakeAudioContext.holdResume = true;
    playDoneSound("bell");
    playDoneSound("marimba");
    const ctx = only();
    ctx.release();
    await vi.waitFor(() =>
      expect(ctx.oscillators).toHaveLength(oscillatorsOf("marimba")),
    );
  });

  it("is a silent no-op without Web Audio", () => {
    vi.unstubAllGlobals();
    expect(() => playDoneSound("bubble")).not.toThrow();
  });
});
