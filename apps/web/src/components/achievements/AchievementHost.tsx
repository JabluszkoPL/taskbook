/**
 * The "Achievement unlocked" banner: it drops in from the top of the window
 * with confetti bursting out from under it, stays a few seconds, and slides
 * back up. lib/achievements.ts decides what shows; this plays it.
 *
 * A milestone celebration playing at the same moment goes first; the
 * banner waits for it. Clicking the banner opens the Achievements page.
 * With reduced motion there is no confetti and the banner only fades.
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  achievements,
  useAnnouncement,
  type Announcement,
} from "../../lib/achievements";
import { useAppData } from "../../lib/appData";
import { useCelebration } from "../../lib/celebrate";
import { playCelebrationSound } from "../../lib/celebrationSound";
import { runScene } from "../celebration/engine";
import { Icon } from "../ui/Icon";
import { achievementScene } from "./confetti";
import "./achievements.css";

/** How long the banner stays before it slides away. */
export const BANNER_MS = 5200;
/** The slide out (achievements.css matches it). */
export const BANNER_OUT_MS = 360;

function prefersReducedMotion(): boolean {
  return (
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
  );
}

export function AchievementHost() {
  const announcement = useAnnouncement();
  const celebration = useCelebration();
  // An earned milestone celebration owns the window until it ends.
  const waiting = !!celebration && !celebration.preview;
  return (
    <div className="achievement-layer" role="status" aria-live="polite">
      {announcement && !waiting && (
        <AchievementBanner key={announcement.id} announcement={announcement} />
      )}
    </div>
  );
}

function AchievementBanner({ announcement }: { announcement: Announcement }) {
  const { id, achievement } = announcement;
  const { settings } = useAppData();
  const navigate = useNavigate();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [reduced] = useState(prefersReducedMotion);
  const [leaving, setLeaving] = useState(false);
  // Read when the banner starts; a settings change must not restart it.
  const soundRef = useRef(settings.celebrations);

  useEffect(() => {
    const cancel =
      canvas.current && !reduced
        ? runScene(canvas.current, achievementScene, {
            count: 0,
            onDone: () => {},
          })
        : null;
    const { sound, volume } = soundRef.current;
    if (sound) playCelebrationSound("loot", volume);
    const out = setTimeout(() => setLeaving(true), BANNER_MS - BANNER_OUT_MS);
    const done = setTimeout(() => achievements.finish(id), BANNER_MS);
    return () => {
      cancel?.();
      clearTimeout(out);
      clearTimeout(done);
    };
  }, [id, reduced]);

  const close = () => {
    setLeaving(true);
    setTimeout(() => achievements.finish(id), BANNER_OUT_MS);
  };

  return (
    <>
      {!reduced && (
        <canvas
          ref={canvas}
          className="achievement-canvas"
          aria-hidden="true"
        />
      )}
      <div
        className={"achievement-banner" + (leaving ? " is-leaving" : "")}
        data-category={achievement.category}
      >
        <button
          type="button"
          className="achievement-banner-body"
          onClick={() => {
            navigate("/achievements");
            close();
          }}
          title="See all achievements"
        >
          <span className="achievement-medal" aria-hidden="true">
            <span className="achievement-medal-emoji">{achievement.emoji}</span>
          </span>
          <span className="achievement-text">
            <span className="achievement-kicker">Achievement unlocked</span>
            <span className="achievement-title">{achievement.title}</span>
            <span className="achievement-desc">{achievement.description}</span>
          </span>
        </button>
        <button
          type="button"
          className="achievement-close"
          aria-label="Dismiss"
          onClick={close}
        >
          <Icon name="x" size={14} />
        </button>
      </div>
    </>
  );
}
