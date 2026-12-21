/**
 * The full-window celebration for every 5th task done in a day: a canvas
 * scene over the whole window and a banner that says how many tasks are
 * done. lib/celebrate.ts decides when one plays and which; this shows it,
 * plays its sound and tells the store when it is over.
 *
 * The overlay is only a picture. It never takes focus or pointer events
 * and is not a dialog (no `modal-backdrop`, no dialog or menu role), so
 * the page under it and the keyboard shortcuts keep working. With reduced
 * motion there is no canvas at all: the banner shows for a moment and the
 * sound, if on, still plays.
 */
import { useEffect, useRef, useState } from "react";
import { useAppData } from "../../lib/appData";
import {
  celebrate,
  tierWord,
  useCelebration,
  VARIANT_LABEL,
  type Celebration,
} from "../../lib/celebrate";
import {
  playCelebrationSound,
  stopCelebrationSound,
} from "../../lib/celebrationSound";
import { runScene } from "./engine";
import { SCENES } from "./scenes";
import "./celebration.css";

/** The banner pops in over this long (celebration.css matches it). */
export const BANNER_IN_MS = 380;
/** The banner fades out over this long (celebration.css matches it). */
export const BANNER_OUT_MS = 300;
/** The banner is gone this long before the scene ends. */
export const BANNER_LEAD_MS = 150;
/** With reduced motion: how long the banner alone stays. */
export const REDUCED_MS = 2400;
/**
 * With reduced motion and sound: the banner stays until the longest sound
 * (2.6 s, and the audio clock starts late) has rung out, since the scene's
 * end fades whatever is still sounding.
 */
export const REDUCED_SOUND_MS = 3000;
/** How long past its end a scene may hang before it is ended for it. */
export const SAFETY_MS = 500;

function prefersReducedMotion(): boolean {
  // jsdom has no matchMedia.
  return (
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
  );
}

export function CelebrationHost() {
  const { doneToday, settings } = useAppData();
  const celebration = useCelebration();

  const { day, count } = doneToday;
  const { enabled, every, sound, volume } = settings.celebrations;
  useEffect(() => {
    celebrate.observe({ day, count }, { enabled, every, sound, volume });
  }, [day, count, enabled, every, sound, volume]);

  // Sound turned off while one plays: cut it now. The store gives the
  // previews still waiting the new setting; this one is already running.
  // Nothing sounding, nothing to do.
  useEffect(() => {
    if (!sound) stopCelebrationSound();
  }, [sound]);

  // Whoever unmounts the shell takes a running celebration with it.
  useEffect(() => () => celebrate.stop(), []);

  // The live region is always there, so a screen reader hears the count
  // when the banner arrives; everything else is decoration.
  return (
    <div className="celebration" role="status">
      {celebration && (
        <CelebrationScene key={celebration.id} celebration={celebration} />
      )}
    </div>
  );
}

function CelebrationScene({ celebration }: { celebration: Celebration }) {
  const { id, variant, count, sound, volume } = celebration;
  const scene = SCENES[variant];
  const [reduced] = useState(prefersReducedMotion);
  const canvas = useRef<HTMLCanvasElement>(null);
  const duration = !reduced
    ? scene.durationMs
    : sound
      ? REDUCED_SOUND_MS
      : REDUCED_MS;

  useEffect(() => {
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      celebrate.finish(id);
    };
    const cancel = canvas.current
      ? runScene(canvas.current, scene, { count, onDone: finish })
      : null;
    if (sound) playCelebrationSound(variant, volume);
    // Frames stop in a hidden or throttled window, so the scene's own end
    // may never come. With reduced motion this timer is the only clock.
    const timer = setTimeout(finish, cancel ? duration + SAFETY_MS : duration);
    // A hidden window draws no frames: end now, and drop a "Play all"
    // queue with it, or its sounds would play on with nothing to see.
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") return;
      over = true;
      celebrate.stop();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      over = true;
      cancel?.();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      stopCelebrationSound();
    };
  }, [id, variant, scene, count, sound, volume, duration]);

  const outAt = Math.max(
    BANNER_IN_MS,
    duration - BANNER_OUT_MS - BANNER_LEAD_MS,
  );
  return (
    <>
      {!reduced && (
        <canvas
          ref={canvas}
          className="celebration-canvas"
          aria-hidden="true"
        />
      )}
      <div
        className="celebration-banner"
        data-variant={variant}
        style={{ ["--celebration-out-at" as string]: `${outAt}ms` }}
      >
        <span className="celebration-kicker" aria-hidden="true">
          {VARIANT_LABEL[variant]}
        </span>
        <span className="celebration-headline" aria-hidden="true">
          {scene.headline}
        </span>
        <span className="celebration-count">
          {`${count} ${count === 1 ? "task" : "tasks"} done today`}
        </span>
        <span className="celebration-tier" aria-hidden="true">
          {tierWord(count)}
        </span>
      </div>
    </>
  );
}
