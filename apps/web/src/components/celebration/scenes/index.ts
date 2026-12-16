/**
 * The scene for every celebration variant. CelebrationHost looks a variant
 * up here; lib/celebrate.ts decides which variant plays.
 */
import type { CelebrationVariant } from "../../../lib/celebrate";
import type { Scene } from "../engine";
import { cannons } from "./cannons";
import { fireworks } from "./fireworks";
import { loot } from "./loot";
import { stage } from "./stage";

export const SCENES: Record<CelebrationVariant, Scene> = {
  cannons,
  stage,
  loot,
  fireworks,
};
