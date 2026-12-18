/**
 * The sounds of the milestone celebrations, synthesized with Web Audio: no
 * audio files. Four short original pieces, one per variant, each scheduled
 * up front on the audio clock (timers get throttled, that clock does not).
 * The five short done sounds (lib/doneSound.ts picks one) play here too, on
 * a layer of their own: they never cut a celebration, and one never cuts
 * another.
 *
 * One shared AudioContext is created at the first play and suspended after
 * every sound, so the output device is not held open between celebrations.
 * Nothing here throws: where audio is missing or will not run, playing is a
 * silent no-op and the animation goes on without it.
 *
 * The music is original. Do not replace a note table with the melody of an
 * existing game or jingle; the test guards the lead of the 8-bit fanfare.
 */
import type { CelebrationVolume } from "@taskbook/core";
import type { CelebrationVariant } from "./celebrate";

/**
 * Gain per volume setting, applied on each sound's own trim (multiplied by
 * the sound's trim in SOUNDS), never on the shared master: a sound that is
 * fading out keeps its level when the next one starts at another volume.
 * The limiter behind the master adds make-up gain of its own (about +5 dB
 * with the settings below, measured in Chromium), so the sounds peak
 * between -23 and -14 dBFS on "medium": well under other apps'
 * notification sounds.
 */
export const VOLUME_GAIN: Record<CelebrationVolume, number> = {
  low: 0.09,
  medium: 0.18,
  high: 0.32,
};

// --- Notes -----------------------------------------------------------------

type Letter = "C" | "D" | "E" | "F" | "G" | "A" | "B";
export type NoteName = `${Letter}${"" | "#"}${2 | 3 | 4 | 5 | 6 | 7}`;

const SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

/** Equal-tempered frequency in Hz of a note such as "F#5" (A4 = 440). */
export function pitch(note: NoteName): number {
  const sharp = note[1] === "#";
  const octave = Number(note.slice(sharp ? 2 : 1));
  const midi = 12 * (octave + 1) + SEMITONE[note[0]] + (sharp ? 1 : 0);
  return 440 * 2 ** ((midi - 69) / 12);
}

/** One note of a line; `at` and `dur` in milliseconds from the first note. */
export interface Note {
  at: number;
  note: NoteName;
  dur: number;
}

// (a) cannons: a soft success chime, D major rising over a tenth.
// `ring` is how long the fundamental takes to die away, in milliseconds.
export const CHIME_NOTES: readonly {
  at: number;
  note: NoteName;
  level: number;
  ring: number;
}[] = [
  { at: 0, note: "D5", level: 0.8, ring: 900 },
  { at: 110, note: "A5", level: 0.9, ring: 1100 },
  { at: 220, note: "F#6", level: 1, ring: 1600 },
];

/** Sine partials of one chime note; `ring` is a share of the note's. */
export const CHIME_PARTIALS: readonly {
  ratio: number;
  gain: number;
  ring: number;
}[] = [
  { ratio: 1, gain: 1, ring: 1 },
  { ratio: 2, gain: 0.4, ring: 0.57 },
  { ratio: 3, gain: 0.15, ring: 0.34 },
  { ratio: 4.2, gain: 0.08, ring: 0.17 },
];

// (b) stage: an original 8-bit fanfare in D major over I - IV - V - I, a
// sixteenth note = 90 ms. Written for Taskbook: a pickup arpeggio up to A5,
// then a scale run home to D6.
export const STAGE_LEAD: readonly Note[] = [
  { at: 0, note: "A4", dur: 90 },
  { at: 90, note: "D5", dur: 90 },
  { at: 180, note: "F#5", dur: 180 },
  { at: 360, note: "E5", dur: 90 },
  { at: 450, note: "D5", dur: 90 },
  { at: 540, note: "A5", dur: 270 },
  { at: 900, note: "G5", dur: 90 },
  { at: 990, note: "F#5", dur: 90 },
  { at: 1080, note: "G5", dur: 90 },
  { at: 1170, note: "A5", dur: 90 },
  { at: 1260, note: "B5", dur: 180 },
  { at: 1440, note: "C#6", dur: 180 },
  { at: 1620, note: "D6", dur: 720 },
];

export const STAGE_HARMONY: readonly Note[] = [
  { at: 540, note: "F#5", dur: 270 },
  { at: 1260, note: "G5", dur: 180 },
  { at: 1440, note: "A5", dur: 180 },
  { at: 1620, note: "F#5", dur: 720 },
];

export const STAGE_BASS: readonly Note[] = [
  { at: 0, note: "D3", dur: 180 },
  { at: 180, note: "D3", dur: 180 },
  { at: 360, note: "A2", dur: 180 },
  { at: 540, note: "D3", dur: 270 },
  { at: 900, note: "G2", dur: 180 },
  { at: 1080, note: "G2", dur: 180 },
  { at: 1260, note: "G2", dur: 180 },
  { at: 1440, note: "A2", dur: 180 },
  { at: 1620, note: "D3", dur: 720 },
];

/** A burst of filtered noise; times in milliseconds. */
export interface NoiseHit {
  at: number;
  dur: number;
  peak: number;
  filter: "highpass" | "bandpass";
  hz: number;
}

// Hats, a snare, a four-hit roll into the last bar and a crash on it.
export const STAGE_DRUMS: readonly NoiseHit[] = [
  { at: 0, dur: 30, peak: 0.11, filter: "highpass", hz: 6000 },
  { at: 540, dur: 120, peak: 0.16, filter: "bandpass", hz: 1800 },
  { at: 900, dur: 30, peak: 0.11, filter: "highpass", hz: 6000 },
  { at: 1080, dur: 30, peak: 0.11, filter: "highpass", hz: 6000 },
  { at: 1260, dur: 60, peak: 0.08, filter: "bandpass", hz: 1800 },
  { at: 1350, dur: 60, peak: 0.11, filter: "bandpass", hz: 1800 },
  { at: 1440, dur: 60, peak: 0.14, filter: "bandpass", hz: 1800 },
  { at: 1530, dur: 60, peak: 0.16, filter: "bandpass", hz: 1800 },
  { at: 1620, dur: 500, peak: 0.14, filter: "highpass", hz: 4000 },
];

// (c) loot: three coin blips, each a short note and the fifth above it,
// then a power-up run up a D major sixth arpeggio (D F# A B) whose last
// note is held.
export const LOOT_COINS: readonly {
  at: number;
  low: NoteName;
  high: NoteName;
}[] = [
  { at: 0, low: "D6", high: "A6" },
  { at: 140, low: "E6", high: "B6" },
  { at: 280, low: "F#6", high: "C#7" },
];

export const LOOT_RUN: readonly NoteName[] = [
  "D4",
  "F#4",
  "A4",
  "B4",
  "D5",
  "F#5",
  "A5",
  "B5",
  "D6",
  "F#6",
  "A6",
  "D7",
];
const LOOT_RUN_AT = 0.44;
const LOOT_RUN_STEP = 0.045;
const LOOT_RUN_HOLD = 0.36;

// (d) fireworks: brass stabs in C major, I - V6 - I - IV - V - I, the top
// voice climbing E G G A B to the final E5. Times in milliseconds.
export const FIREWORKS_CHORDS: readonly {
  at: number;
  dur: number;
  notes: readonly NoteName[];
  bass: readonly NoteName[];
}[] = [
  { at: 0, dur: 220, notes: ["G3", "C4", "E4"], bass: ["C3"] },
  { at: 260, dur: 100, notes: ["B3", "D4", "G4"], bass: ["B2"] },
  { at: 390, dur: 100, notes: ["C4", "E4", "G4"], bass: ["C3"] },
  { at: 520, dur: 330, notes: ["C4", "F4", "A4"], bass: ["F2"] },
  { at: 880, dur: 330, notes: ["D4", "G4", "B4"], bass: ["G2"] },
  { at: 1240, dur: 760, notes: ["E4", "G4", "C5", "E5"], bass: ["C3", "C2"] },
];
/** Each brass note is three sawtooths this many cents apart. */
export const BRASS_DETUNE: readonly number[] = [-7, 0, 7];
/** Timpani strokes under the first and the last chord, in milliseconds. */
export const FIREWORKS_TIMPANI: readonly number[] = [0, 1240];

// --- Timing and levels -----------------------------------------------------

/** Everything is scheduled this far ahead of the audio clock. */
const LEAD_S = 0.05;
/** Envelopes start and end here: an exponential ramp cannot reach 0. */
const SILENT = 0.0001;
/** A source stops this long after its envelope has closed. */
const STOP_PAD_S = 0.02;
/** The context is suspended this long after the last voice ended. */
const TAIL_S = 0.3;
/** Fading out a sound that is cut short: time constant, and "inaudible". */
const FADE_TAU_S = 0.03;
const FADE_S = 0.2;
/** After stopping, suspend once the fade is over. */
const STOP_SUSPEND_S = 0.25;
/** How long a suspend waits for an audio clock that lags or stands still. */
const CLOCK_PATIENCE_MS = 3000;
/** A resume() that answers later than this plays nothing: never queue. */
const RESUME_WAIT_MS = 400;
/** The chime's echo repeats this far apart; the brass room rings this long. */
const ECHO_DELAY_S = 0.18;
const REVERB_S = 0.4;

// --- The shared context ----------------------------------------------------

type AudioContextCtor = new () => AudioContext;

interface Rig {
  ctx: AudioContext;
  /** Where every sound's trim meets before the limiter; stays at gain 1. */
  master: GainNode;
  /** Built at first use and kept: undefined = not tried yet. */
  noise?: AudioBuffer;
  impulse?: AudioBuffer | null;
  pulse?: PeriodicWave | null;
}

/** One sound being played: what is needed to cut it short and clean up. */
interface Sounding {
  /** Audio-clock time of its first note. */
  t0: number;
  /** Audio-clock time by which it has died away, tail included. */
  end: number;
  /** Its level: the variant's trim times the volume setting. */
  trim: GainNode;
  /** Shared nodes (trim, effects, filters) to disconnect when it is over. */
  nodes: AudioNode[];
  /** Oscillators and noise still scheduled or running. */
  sources: Set<AudioScheduledSourceNode>;
}

/** What a sound builder gets to work with. */
interface Bus {
  rig: Rig;
  t0: number;
  /** Where voices go unless they name an effect. */
  out: AudioNode;
  sound: Sounding;
}

let rig: Rig | null = null;
let current: Sounding | null = null;
/** Done sounds still ringing, layered over whatever else plays. */
const ticks = new Set<Sounding>();
/** Bumped by every play and stop: a play waiting for resume() checks it. */
let request = 0;
/** The same for done sounds, so they and celebrations never drop each other. */
let tickRequest = 0;
/** suspend() was called and has not answered yet. */
let suspending = false;
let suspendTimer: ReturnType<typeof setTimeout> | undefined;
const timers = new Set<ReturnType<typeof setTimeout>>();

function quietly(fn: () => void): void {
  try {
    fn();
  } catch {
    // Audio is decoration: nothing to do about a failure.
  }
}

function later(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
  const id = setTimeout(() => {
    timers.delete(id);
    quietly(fn);
  }, ms);
  timers.add(id);
  return id;
}

function audioContextCtor(): AudioContextCtor | null {
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function ensureRig(): Rig | null {
  if (rig && rig.ctx.state !== "closed") return rig;
  rig = null;
  const Ctor = audioContextCtor();
  if (!Ctor) return null;
  const ctx = new Ctor();
  const master = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -12;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  master.connect(limiter);
  limiter.connect(ctx.destination);
  rig = { ctx, master };
  return rig;
}

function cancelSuspend(): void {
  if (suspendTimer === undefined) return;
  clearTimeout(suspendTimer);
  timers.delete(suspendTimer);
  suspendTimer = undefined;
}

/**
 * When everything still sounding has died away: the current sound and the
 * done sounds. Done sounds that are over leave the graph here.
 */
function quietAt(r: Rig): number {
  let at = current ? current.end : 0;
  for (const tick of [...ticks]) {
    if (tick.end <= r.ctx.currentTime) {
      silence(tick);
      ticks.delete(tick);
    } else {
      at = Math.max(at, tick.end);
    }
  }
  return at;
}

/**
 * Release the output device when the audio clock reaches `time` (or later,
 * while something else still sounds), unless a play comes first. A timer alone would come early and cut the tail: the
 * clock starts late after a resume, while the device wakes up. So the timer
 * checks the clock and waits again, for at most `patience` ms in all.
 */
function suspendAt(r: Rig, time: number, patience = CLOCK_PATIENCE_MS): void {
  cancelSuspend();
  time = Math.max(time, quietAt(r));
  const wait = Math.max(20, (time - r.ctx.currentTime) * 1000);
  suspendTimer = later(() => {
    suspendTimer = undefined;
    if (r !== rig) return;
    const behind = r.ctx.currentTime < time;
    if (behind && patience > 0 && r.ctx.state === "running") {
      const more = Math.max(20, (time - r.ctx.currentTime) * 1000);
      suspendAt(r, time, patience - more);
      return;
    }
    if (current) silence(current);
    current = null;
    for (const tick of ticks) silence(tick);
    ticks.clear();
    if (r.ctx.state !== "running") return;
    suspending = true;
    const done = (): void => {
      suspending = false;
    };
    r.ctx.suspend().then(done, done);
  }, wait);
}

/** Stop a sound at once and take its nodes out of the graph. */
function silence(sound: Sounding): void {
  for (const src of [...sound.sources]) quietly(() => src.stop());
  sound.sources.clear();
  for (const node of sound.nodes) quietly(() => node.disconnect());
}

/**
 * Take the current sound out: a fast fade from its own level if it is
 * audible, a plain cut if its first note has not started.
 */
function fadeCurrent(r: Rig): void {
  const sound = current;
  current = null;
  if (!sound) return;
  const now = r.ctx.currentTime;
  if (now < sound.t0) {
    silence(sound);
    return;
  }
  const gain = sound.trim.gain;
  gain.setValueAtTime(gain.value, now);
  gain.setTargetAtTime(0, now, FADE_TAU_S);
  for (const src of sound.sources) quietly(() => src.stop(now + FADE_S));
  later(() => silence(sound), FADE_S * 1000 + 20);
}

// --- Voices ----------------------------------------------------------------

type Wave = "sine" | "square" | "triangle" | "sawtooth" | "pulse";

/** A 25% pulse wave, the classic thin chip lead; null where unsupported. */
function pulseWave(r: Rig): PeriodicWave | null {
  if (r.pulse !== undefined) return r.pulse;
  r.pulse = null;
  try {
    const duty = 0.25;
    const size = 33;
    const real = new Float32Array(size);
    const imag = new Float32Array(size);
    for (let n = 1; n < size; n++) {
      real[n] = Math.sin(2 * Math.PI * n * duty) / (n * Math.PI);
      imag[n] = (1 - Math.cos(2 * Math.PI * n * duty)) / (n * Math.PI);
    }
    r.pulse = r.ctx.createPeriodicWave(real, imag);
  } catch {
    // Falls back to a square wave.
  }
  return r.pulse;
}

/** One second of white noise, shared by every hit. */
function noiseBuffer(r: Rig): AudioBuffer {
  if (r.noise) return r.noise;
  const { ctx } = r;
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  r.noise = buffer;
  return buffer;
}

/** A short decaying burst of stereo noise: the impulse of a small room. */
function impulseBuffer(r: Rig): AudioBuffer | null {
  if (r.impulse !== undefined) return r.impulse;
  r.impulse = null;
  try {
    const { ctx } = r;
    const length = Math.round(ctx.sampleRate * REVERB_S);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++)
        data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
    }
    r.impulse = buffer;
  } catch {
    // No reverb then.
  }
  return r.impulse;
}

/** Silent, a quick linear attack, flat, then a short exponential release. */
function held(
  gain: AudioParam,
  t: number,
  dur: number,
  peak: number,
  attack: number,
  release: number,
): void {
  gain.setValueAtTime(SILENT, t);
  gain.linearRampToValueAtTime(peak, t + attack);
  gain.setValueAtTime(peak, t + dur - release);
  gain.exponentialRampToValueAtTime(SILENT, t + dur);
}

/**
 * Silent, a quick linear attack, then dying away: a natural exponential
 * decay down to 2% over most of the length, and a faster close to silence
 * in the last fifth, so the note rings for most of its scheduled time.
 */
function struck(
  gain: AudioParam,
  t: number,
  dur: number,
  peak: number,
  attack: number,
): void {
  gain.setValueAtTime(SILENT, t);
  gain.linearRampToValueAtTime(peak, t + attack);
  gain.exponentialRampToValueAtTime(peak * 0.02, t + dur * 0.8);
  gain.exponentialRampToValueAtTime(SILENT, t + dur);
}

/**
 * Schedule a source from `start` to just after `end` and forget it when it
 * has ended, disconnecting the nodes that only it used.
 */
function run(
  bus: Bus,
  src: AudioScheduledSourceNode,
  start: number,
  end: number,
  own: readonly AudioNode[],
): void {
  const { sources } = bus.sound;
  sources.add(src);
  src.onended = () => {
    sources.delete(src);
    for (const node of own) quietly(() => node.disconnect());
  };
  src.start(start);
  src.stop(end + STOP_PAD_S);
}

interface Pitched {
  wave: Wave;
  hz: number;
  /** Cents off pitch. */
  detune?: number;
  /** Start at `from` Hz and reach hz after `time` seconds. */
  slide?: { from: number; time: number };
}

function oscillator(bus: Bus, p: Pitched, start: number): OscillatorNode {
  const osc = bus.rig.ctx.createOscillator();
  const wave = p.wave === "pulse" ? pulseWave(bus.rig) : null;
  if (wave) osc.setPeriodicWave(wave);
  else osc.type = p.wave === "pulse" ? "square" : p.wave;
  if (p.slide) {
    osc.frequency.value = p.slide.from;
    osc.frequency.setValueAtTime(p.slide.from, start);
    osc.frequency.exponentialRampToValueAtTime(p.hz, start + p.slide.time);
  } else {
    osc.frequency.value = p.hz;
  }
  if (p.detune) osc.detune.value = p.detune;
  return osc;
}

interface Tone extends Pitched {
  /** Seconds after the first note. */
  at: number;
  /** Sounding length in seconds, release or decay included. */
  dur: number;
  peak: number;
  /** "held": flat, then a short release. "struck": dies away from the top. */
  shape: "held" | "struck";
  attack?: number;
  release?: number;
  /** A pitch wobble that fades in `after` seconds into the note. */
  vibrato?: { hz: number; cents: number; after: number };
  to?: AudioNode;
}

/** One oscillator with its own envelope. Returns when it ends, from t0. */
function tone(bus: Bus, t: Tone): number {
  const { ctx } = bus.rig;
  const start = bus.t0 + t.at;
  const end = start + t.dur;
  const osc = oscillator(bus, t, start);
  const env = ctx.createGain();
  env.gain.value = SILENT;
  const attack = t.attack ?? 0.002;
  if (t.shape === "held")
    held(env.gain, start, t.dur, t.peak, attack, t.release ?? 0.015);
  else struck(env.gain, start, t.dur, t.peak, attack);
  osc.connect(env);
  env.connect(t.to ?? bus.out);
  if (t.vibrato) {
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    const from = start + t.vibrato.after;
    lfo.frequency.value = t.vibrato.hz;
    depth.gain.value = 0;
    depth.gain.setValueAtTime(0, from);
    depth.gain.linearRampToValueAtTime(t.vibrato.cents, from + 0.1);
    lfo.connect(depth);
    depth.connect(osc.detune);
    run(bus, lfo, start, end, [lfo, depth]);
  }
  run(bus, osc, start, end, [osc, env]);
  return t.at + t.dur;
}

/** A filtered noise hit that dies away. Returns when it ends, from t0. */
function noise(bus: Bus, hit: NoiseHit, to?: AudioNode): number {
  const { ctx } = bus.rig;
  const start = bus.t0 + hit.at / 1000;
  const dur = hit.dur / 1000;
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  src.buffer = noiseBuffer(bus.rig);
  filter.type = hit.filter;
  filter.frequency.value = hit.hz;
  filter.Q.value = 0.8;
  env.gain.value = SILENT;
  struck(env.gain, start, dur, hit.peak, 0.002);
  src.connect(filter);
  filter.connect(env);
  env.connect(to ?? bus.out);
  run(bus, src, start, start + dur, [src, filter, env]);
  return (hit.at + hit.dur) / 1000;
}

/**
 * A line of notes on one wave. Notes are cut to 85% of their length, the
 * chip articulation; the last one is held in full and may get a vibrato.
 */
function line(
  bus: Bus,
  notes: readonly Note[],
  wave: Wave,
  peak: number,
  vibrato?: Tone["vibrato"],
): number {
  let end = 0;
  notes.forEach((n, i) => {
    const last = i === notes.length - 1;
    end = Math.max(
      end,
      tone(bus, {
        wave,
        hz: pitch(n.note),
        at: n.at / 1000,
        dur: (n.dur / 1000) * (last ? 1 : 0.85),
        peak,
        shape: "held",
        release: last ? 0.08 : 0.015,
        vibrato: last ? vibrato : undefined,
      }),
    );
  });
  return end;
}

// --- Effects ---------------------------------------------------------------

/** A light feedback echo. Returns the node to play into. */
function echo(bus: Bus): AudioNode {
  const { ctx } = bus.rig;
  const input = ctx.createGain();
  const delay = ctx.createDelay(1);
  const damp = ctx.createBiquadFilter();
  const feedback = ctx.createGain();
  const wet = ctx.createGain();
  delay.delayTime.value = ECHO_DELAY_S;
  damp.type = "lowpass";
  damp.frequency.value = 3000;
  feedback.gain.value = 0.25;
  wet.gain.value = 0.18;
  input.connect(bus.out);
  input.connect(delay);
  delay.connect(damp);
  damp.connect(feedback);
  feedback.connect(delay);
  damp.connect(wet);
  wet.connect(bus.out);
  bus.sound.nodes.push(input, delay, damp, feedback, wet);
  return input;
}

/** A small room. Returns the node to play into (the bus where unsupported). */
function reverb(bus: Bus): AudioNode {
  const impulse = impulseBuffer(bus.rig);
  if (!impulse) return bus.out;
  const { ctx } = bus.rig;
  const input = ctx.createGain();
  const room = ctx.createConvolver();
  const wet = ctx.createGain();
  room.buffer = impulse;
  wet.gain.value = 0.2;
  input.connect(bus.out);
  input.connect(room);
  room.connect(wet);
  wet.connect(bus.out);
  bus.sound.nodes.push(input, room, wet);
  return input;
}

// --- The four sounds: each returns its length in seconds -------------------

function chime(bus: Bus): number {
  const room = echo(bus);
  let end = 0;
  for (const n of CHIME_NOTES) {
    for (const p of CHIME_PARTIALS) {
      end = Math.max(
        end,
        tone(bus, {
          wave: "sine",
          hz: pitch(n.note) * p.ratio,
          at: n.at / 1000,
          dur: (n.ring / 1000) * p.ring,
          peak: 0.16 * n.level * p.gain,
          shape: "struck",
          attack: 0.004,
          to: room,
        }),
      );
    }
  }
  // Two repeats of the echo are audible after the last note.
  return end + 2 * ECHO_DELAY_S;
}

function fanfare(bus: Bus): number {
  let end = line(bus, STAGE_LEAD, "pulse", 0.18, {
    hz: 6,
    cents: 8,
    after: 0.15,
  });
  end = Math.max(end, line(bus, STAGE_HARMONY, "square", 0.1));
  end = Math.max(end, line(bus, STAGE_BASS, "triangle", 0.3));
  for (const hit of STAGE_DRUMS) end = Math.max(end, noise(bus, hit));
  return end;
}

function arcade(bus: Bus): number {
  let end = 0;
  for (const coin of LOOT_COINS) {
    const at = coin.at / 1000;
    tone(bus, {
      wave: "square",
      hz: pitch(coin.low),
      at,
      dur: 0.05,
      peak: 0.19,
      shape: "held",
    });
    tone(bus, {
      wave: "square",
      hz: pitch(coin.high),
      at: at + 0.05,
      dur: 0.2,
      peak: 0.19,
      shape: "struck",
    });
  }
  LOOT_RUN.forEach((note, i) => {
    const last = i === LOOT_RUN.length - 1;
    const hz = pitch(note);
    end = tone(bus, {
      wave: "pulse",
      hz,
      at: LOOT_RUN_AT + i * LOOT_RUN_STEP,
      dur: last ? LOOT_RUN_HOLD : LOOT_RUN_STEP,
      peak: 0.19,
      shape: "held",
      release: last ? 0.08 : 0.008,
      // Each note scoops up into pitch: the "power-up" feel.
      slide: { from: hz * 0.97, time: 0.015 },
      vibrato: last ? { hz: 9, cents: 12, after: 0.06 } : undefined,
    });
  });
  // A soft triangle two octaves under the held note gives it a floor.
  tone(bus, {
    wave: "triangle",
    hz: pitch("D5"),
    at: LOOT_RUN_AT + (LOOT_RUN.length - 1) * LOOT_RUN_STEP,
    dur: LOOT_RUN_HOLD,
    peak: 0.22,
    shape: "held",
    release: 0.08,
  });
  return end;
}

function brass(bus: Bus): number {
  const { ctx } = bus.rig;
  const room = reverb(bus);
  let end = 0;
  FIREWORKS_CHORDS.forEach((chord, i) => {
    const final = i === FIREWORKS_CHORDS.length - 1;
    const start = bus.t0 + chord.at / 1000;
    const dur = chord.dur / 1000;
    const release = Math.min(0.18, dur);
    const stop = start + dur + release;

    // Every sawtooth of the chord goes through one amp and two lowpasses.
    const amp = ctx.createGain();
    const peak = 0.085;
    amp.gain.value = SILENT;
    amp.gain.setValueAtTime(SILENT, start);
    amp.gain.linearRampToValueAtTime(peak, start + 0.025);
    amp.gain.linearRampToValueAtTime(peak * 0.7, start + Math.min(0.15, dur));
    amp.gain.setValueAtTime(peak * 0.7, start + dur);
    amp.gain.exponentialRampToValueAtTime(SILENT, stop);

    // The brass "blat": the filters open fast, then settle. The last chord
    // swells open again towards its end.
    const filters = [ctx.createBiquadFilter(), ctx.createBiquadFilter()];
    for (const f of filters) {
      f.type = "lowpass";
      f.Q.value = 1;
      f.frequency.value = 400;
      f.frequency.setValueAtTime(400, start);
      f.frequency.exponentialRampToValueAtTime(2800, start + 0.06);
      if (final) {
        f.frequency.exponentialRampToValueAtTime(1600, start + 0.3);
        f.frequency.exponentialRampToValueAtTime(3200, start + 0.7);
      } else {
        f.frequency.exponentialRampToValueAtTime(
          1400,
          start + Math.max(0.3, dur),
        );
      }
    }
    amp.connect(filters[0]);
    filters[0].connect(filters[1]);
    filters[1].connect(room);
    bus.sound.nodes.push(amp, ...filters);

    for (const note of [...chord.notes, ...chord.bass]) {
      for (const detune of BRASS_DETUNE) {
        const osc = oscillator(
          bus,
          { wave: "sawtooth", hz: pitch(note), detune },
          start,
        );
        osc.connect(amp);
        run(bus, osc, start, stop, [osc]);
      }
    }
    end = Math.max(end, chord.at / 1000 + dur + release);
  });

  for (const at of FIREWORKS_TIMPANI) {
    // A low C whose pitch drops as the skin settles; the triangle's few
    // overtones keep it audible on small speakers.
    tone(bus, {
      wave: "triangle",
      hz: pitch("C2"),
      at: at / 1000,
      dur: 0.9,
      peak: 0.35,
      shape: "struck",
      attack: 0.004,
      slide: { from: pitch("C2") * 1.4, time: 0.08 },
    });
  }
  noise(
    bus,
    { at: 1240, dur: 700, peak: 0.1, filter: "highpass", hz: 5000 },
    room,
  );
  return end + REVERB_S;
}

const SOUNDS: Record<
  CelebrationVariant,
  { trim: number; build: (bus: Bus) => number }
> = {
  cannons: { trim: 1, build: chime },
  stage: { trim: 0.55, build: fanfare },
  loot: { trim: 0.5, build: arcade },
  fireworks: { trim: 0.7, build: brass },
};

// --- The done sounds -------------------------------------------------------

export const DONE_SOUNDS = [
  "bell",
  "pluck",
  "bubble",
  "marimba",
  "sparkle",
] as const;

export type DoneSound = (typeof DONE_SOUNDS)[number];

/**
 * One note of a done sound: `at` and `dur` in milliseconds, `dur` being
 * how long it rings. Each partial is a sine (or the note's wave) at `ratio`
 * times the pitch, `gain` times the peak, ringing `ring` times as long.
 * `scoop` starts the pitch that much lower and slides up in 40 ms.
 */
export interface DoneNote {
  at: number;
  note: NoteName;
  dur: number;
  peak: number;
  wave?: "sine" | "triangle";
  partials?: readonly { ratio: number; gain: number; ring: number }[];
  scoop?: number;
}

/**
 * Five short, soft sounds, each well under a second, so one can follow
 * every click. Original and plain: a bell, a rising fifth, a bubble, a
 * wooden note and a quick arpeggio.
 */
export const DONE_NOTES: Record<DoneSound, readonly DoneNote[]> = {
  // A small bell on E6, its overtones dying first.
  bell: [
    {
      at: 0,
      note: "E6",
      dur: 520,
      peak: 0.16,
      partials: [
        { ratio: 1, gain: 1, ring: 1 },
        { ratio: 2.76, gain: 0.25, ring: 0.4 },
        { ratio: 5.4, gain: 0.08, ring: 0.2 },
      ],
    },
  ],
  // Two plucked notes a fifth apart, G5 up to D6.
  pluck: [
    { at: 0, note: "G5", dur: 260, peak: 0.2, wave: "triangle" },
    { at: 75, note: "D6", dur: 420, peak: 0.2, wave: "triangle" },
  ],
  // A sine that scoops up a long way: a soft "bloop".
  bubble: [
    { at: 0, note: "A5", dur: 200, peak: 0.2, scoop: 0.45 },
    { at: 60, note: "E6", dur: 140, peak: 0.07 },
  ],
  // A wooden bar on D6: the fundamental and the bright fourth partial
  // that a marimba's tuning brings out, gone almost at once.
  marimba: [
    {
      at: 0,
      note: "D6",
      dur: 300,
      peak: 0.2,
      partials: [
        { ratio: 1, gain: 1, ring: 1 },
        { ratio: 3.93, gain: 0.3, ring: 0.18 },
      ],
    },
  ],
  // B5, E6, G#6 in quick steps, the last one left to ring.
  sparkle: [
    { at: 0, note: "B5", dur: 220, peak: 0.13 },
    { at: 55, note: "E6", dur: 220, peak: 0.13 },
    { at: 110, note: "G#6", dur: 420, peak: 0.16 },
  ],
};

/**
 * The done sounds' level, with no volume setting of their own: they peak
 * between about -24 and -20 dBFS (measured in Chromium), under the
 * celebrations on "medium", since one may follow every click.
 */
export const DONE_GAIN = 0.2;

const ONE_PARTIAL: NonNullable<DoneNote["partials"]> = [
  { ratio: 1, gain: 1, ring: 1 },
];

function doneBuilder(notes: readonly DoneNote[]): (bus: Bus) => number {
  return (bus) => {
    let end = 0;
    for (const n of notes) {
      for (const p of n.partials ?? ONE_PARTIAL) {
        const hz = pitch(n.note) * p.ratio;
        end = Math.max(
          end,
          tone(bus, {
            wave: n.wave ?? "sine",
            hz,
            at: n.at / 1000,
            dur: (n.dur / 1000) * p.ring,
            peak: n.peak * p.gain,
            shape: "struck",
            attack: 0.003,
            slide: n.scoop ? { from: hz * n.scoop, time: 0.04 } : undefined,
          }),
        );
      }
    }
    return end;
  };
}

/** Start a done sound now, on top of whatever is sounding. */
function startTick(r: Rig, name: DoneSound): void {
  const { ctx, master } = r;
  const now = ctx.currentTime;
  const trim = ctx.createGain();
  trim.gain.value = DONE_GAIN;
  trim.connect(master);
  const sound: Sounding = {
    t0: now + LEAD_S,
    end: now + LEAD_S,
    trim,
    nodes: [trim],
    sources: new Set(),
  };
  try {
    const length = doneBuilder(DONE_NOTES[name])({
      rig: r,
      t0: sound.t0,
      out: trim,
      sound,
    });
    sound.end = sound.t0 + length;
  } catch {
    silence(sound);
    suspendAt(r, now + STOP_SUSPEND_S);
    return;
  }
  ticks.add(sound);
  suspendAt(r, sound.end + TAIL_S);
}

/**
 * Play one done sound, layered: it cuts nothing, and a celebration that
 * starts after it does not cut it either. Silent where there is no Web
 * Audio or the context will not run.
 */
export function playDoneSound(name: DoneSound): void {
  try {
    if (!DONE_NOTES[name]) return;
    const r = ensureRig();
    if (!r) return;
    const mine = ++tickRequest;
    cancelSuspend();
    if (r.ctx.state === "running" && !suspending) {
      startTick(r, name);
      return;
    }
    const asked = performance.now();
    const resumed = (): void => {
      // A newer done sound waiting for the same resume() plays instead.
      if (r !== rig || mine !== tickRequest) return;
      const late = performance.now() - asked > RESUME_WAIT_MS;
      if (r.ctx.state === "running" && !late) quietly(() => startTick(r, name));
      else if (suspendTimer === undefined)
        quietly(() => suspendAt(r, r.ctx.currentTime));
    };
    r.ctx.resume().then(resumed, () => {});
  } catch {
    // Silent: the task is done all the same.
  }
}

// --- Playing ---------------------------------------------------------------

function start(
  r: Rig,
  variant: CelebrationVariant,
  volume: CelebrationVolume,
): void {
  const { ctx, master } = r;
  const now = ctx.currentTime;
  const level = VOLUME_GAIN[volume] ?? VOLUME_GAIN.medium;
  fadeCurrent(r);

  // The volume sits on the sound's own trim: the master is never touched,
  // so the sound fading out above does not jump to the new level.
  const spec = SOUNDS[variant];
  const trim = ctx.createGain();
  trim.gain.value = spec.trim * level;
  trim.connect(master);
  const sound: Sounding = {
    t0: now + LEAD_S,
    end: now + LEAD_S,
    trim,
    nodes: [trim],
    sources: new Set(),
  };
  let length: number;
  try {
    length = spec.build({ rig: r, t0: sound.t0, out: trim, sound });
  } catch {
    silence(sound);
    suspendAt(r, now + STOP_SUSPEND_S);
    return;
  }
  sound.end = sound.t0 + length;
  current = sound;
  suspendAt(r, sound.end + TAIL_S);
}

/**
 * Play the sound of a variant, replacing whatever is sounding. Does nothing
 * where there is no Web Audio or the context will not run (a browser tab
 * the user has not interacted with yet).
 */
export function playCelebrationSound(
  variant: CelebrationVariant,
  volume: CelebrationVolume,
): void {
  try {
    if (!SOUNDS[variant]) return;
    const r = ensureRig();
    if (!r) return;
    const mine = ++request;
    cancelSuspend();
    if (r.ctx.state === "running" && !suspending) {
      start(r, variant, volume);
      return;
    }
    // Suspended by us after the last sound, or never allowed to start.
    const asked = performance.now();
    const resumed = (): void => {
      if (r !== rig) return;
      if (mine !== request) {
        // Stopped while the device was waking up: the stop's suspend timer
        // may have come first, found the context not running yet and given
        // up. Nothing is playing, so let go of the device here. (A newer
        // play that is still waiting replaces this timer in its own turn.)
        const idle = !current && suspendTimer === undefined;
        if (idle && r.ctx.state === "running")
          quietly(() => suspendAt(r, r.ctx.currentTime));
        return;
      }
      const late = performance.now() - asked > RESUME_WAIT_MS;
      if (r.ctx.state === "running" && !late)
        quietly(() => start(r, variant, volume));
      else quietly(() => suspendAt(r, r.ctx.currentTime));
    };
    r.ctx.resume().then(resumed, () => {});
  } catch {
    // Silent: the celebration goes on without sound.
  }
}

/** Fade out what is sounding, fast, and let go of the output device. */
export function stopCelebrationSound(): void {
  try {
    request++;
    const r = rig;
    if (!r) return;
    fadeCurrent(r);
    suspendAt(r, r.ctx.currentTime + STOP_SUSPEND_S);
  } catch {
    // Nothing to stop then.
  }
}

/** Tests and hot reload: close the shared context and drop every timer. */
export function resetCelebrationSound(): void {
  try {
    request++;
    tickRequest++;
    for (const id of timers) clearTimeout(id);
    timers.clear();
    suspendTimer = undefined;
    suspending = false;
    current = null;
    ticks.clear();
    const r = rig;
    rig = null;
    if (r && r.ctx.state !== "closed") r.ctx.close().catch(() => {});
  } catch {
    // Already gone.
  }
}

// A dev reload would otherwise leave the old module's context open.
import.meta.hot?.dispose(resetCelebrationSound);
