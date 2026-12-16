/**
 * "Achievement unlocked": confetti bursting from under the banner at the
 * top of the window, then a light fall of paper across the whole width.
 *
 * Two pops from the banner's sides fan out downward, a shower of gold
 * sparks rises off the badge, and single pieces drift down from the top
 * edge so the rest of the window gets some too. Built on the celebration
 * engine like the milestone scenes (constants on top, cues for the pops).
 */
import {
  between,
  createConfetti,
  createCues,
  createEmitter,
  createSparks,
  deg,
  sizeScale,
  type Scene,
} from "../celebration/engine";

export const ACHIEVEMENT_SCENE_MS = 3600;

/** Where the pops leave from: either side of the banner, below its top. */
const POP_Y = 64;
const POP_DX = 190;
const POPS_MS = [80, 260] as const;
const POP_PIECES = 60;
/** Down and outward from each side, so the banner stays readable. */
const POP_AIM = deg(35);
const POP_SPREAD = deg(30);
const POP_SPEED_MIN = 700;
const POP_SPEED_MAX = 2100;

const SPARKS = 26;

const DRIZZLE_FROM_MS = 300;
const DRIZZLE_TO_MS = 1800;
const DRIZZLE_PIECES = 70;

const PAPER_CAP = 260;
const SPARK_CAP = 40;

export const achievementScene: Scene = {
  durationMs: ACHIEVEMENT_SCENE_MS,
  headline: "Achievement unlocked",
  start(env) {
    const { palette, rand } = env;
    const paper = createConfetti(env, { cap: PAPER_CAP });
    const sparks = createSparks(env, {
      cap: SPARK_CAP,
      colors: [palette.gold, palette.glint],
      gravity: 420,
      drag: 2.4,
    });
    const pops = createCues(POPS_MS);
    const drizzle = createEmitter(
      DRIZZLE_FROM_MS,
      DRIZZLE_TO_MS,
      Math.round(DRIZZLE_PIECES * Math.max(0.5, Math.min(2, env.w / 1280))),
    );

    return {
      live: () => paper.live() + sparks.live(),
      frame(ctx, t, dt, e) {
        const s = sizeScale(e);
        const cx = e.w / 2;
        const dx = Math.min(POP_DX, e.w * 0.32);
        for (let i = pops.next(t); i >= 0; i = pops.next(t)) {
          // Screen y grows downward: angles below the horizontal are positive.
          paper.burst(
            cx - dx,
            POP_Y,
            Math.PI - POP_AIM,
            POP_SPREAD,
            POP_SPEED_MIN * s,
            POP_SPEED_MAX * s,
            POP_PIECES,
          );
          paper.burst(
            cx + dx,
            POP_Y,
            POP_AIM,
            POP_SPREAD,
            POP_SPEED_MIN * s,
            POP_SPEED_MAX * s,
            POP_PIECES,
          );
          if (i === 0) {
            for (let k = 0; k < SPARKS; k++) {
              const a = -Math.PI / 2 + (rand() * 2 - 1) * deg(70);
              const v = between(rand, 300, 900) * s;
              sparks.spawn(
                cx + between(rand, -60, 60),
                POP_Y,
                Math.cos(a) * v,
                Math.sin(a) * v,
                between(rand, 380, 700),
                between(rand, 2.5, 4.5),
              );
            }
          }
        }
        for (let k = drizzle.due(t); k > 0; k--) {
          paper.spawn(
            rand() * e.w,
            -20,
            between(rand, -40, 40),
            between(rand, 80, 170),
          );
        }
        paper.step(dt, e);
        sparks.step(dt, e);
        paper.draw(ctx, e);
        sparks.draw(ctx, e);
      },
    };
  },
};
