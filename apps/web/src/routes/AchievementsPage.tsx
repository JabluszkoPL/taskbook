import type { AchievementView } from "@taskbook/contracts";
import { ACHIEVEMENT_CATEGORIES } from "@taskbook/core";
import "../components/achievements/achievements.css";
import { Page, PageHeader } from "../components/ui/Page";
import { StatRow, StatTile } from "../components/ui/StatTile";
import { achievements as announcer } from "../lib/achievements";
import { api } from "../lib/api";
import { formatInstant, plural } from "../lib/format";
import { useQuery } from "../lib/useQuery";

/**
 * Every badge: unlocked ones in colour with the day they were earned,
 * locked ones greyed out with progress where it can be counted. Clicking an
 * unlocked badge plays its banner again.
 */
export function AchievementsPage() {
  const q = useQuery("achievements", api.achievements, ["achievements"]);
  const list = q.data;
  const unlocked = list?.achievements.filter((a) => a.unlockedAt).length ?? 0;
  const total = list?.achievements.length ?? 0;
  return (
    <Page>
      <PageHeader
        title="Achievements"
        subtitle="Badges for finishing tasks in style. Each task counts once, the first time it is done."
      />
      {q.error && !list && <p className="muted">{q.error}</p>}
      {list && (
        <>
          <section className="achievement-summary" aria-label="Summary">
            <StatRow>
              <StatTile
                label="Unlocked"
                value={`${unlocked} / ${total}`}
                hint={
                  <div
                    className="achievement-meter"
                    role="progressbar"
                    aria-label="Achievements unlocked"
                    aria-valuemin={0}
                    aria-valuemax={total}
                    aria-valuenow={unlocked}
                  >
                    <span
                      style={{
                        width: `${total ? (100 * unlocked) / total : 0}%`,
                      }}
                    />
                  </div>
                }
              />
              <StatTile
                label="Tasks done"
                value={list.stats.total}
                hint={`${list.stats.today} today`}
              />
              <StatTile
                label="Current streak"
                value={plural(list.stats.currentStreak, "day")}
                hint={`Best: ${plural(list.stats.bestStreak, "day")}`}
              />
              <StatTile
                label="Best day"
                value={plural(list.stats.bestDay, "task")}
              />
            </StatRow>
          </section>
          {ACHIEVEMENT_CATEGORIES.map((cat) => {
            const items = list.achievements.filter(
              (a) => a.category === cat.id,
            );
            if (!items.length) return null;
            const got = items.filter((a) => a.unlockedAt).length;
            return (
              <section
                key={cat.id}
                className="achievement-section"
                aria-labelledby={`ach-${cat.id}`}
              >
                <h2 id={`ach-${cat.id}`} className="achievement-section-head">
                  {cat.label}
                  <small>
                    {got} of {items.length}
                  </small>
                </h2>
                <ul className="achievement-grid">
                  {items.map((a) => (
                    <li key={a.id}>
                      <AchievementCard achievement={a} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </Page>
  );
}

function AchievementCard({ achievement: a }: { achievement: AchievementView }) {
  const body = (
    <>
      <span className="achievement-medal" aria-hidden="true">
        <span className="achievement-medal-emoji">{a.emoji}</span>
      </span>
      <span className="achievement-card-text">
        <span className="achievement-card-title">{a.title}</span>
        <span className="achievement-card-desc">{a.description}</span>
        {a.unlockedAt ? (
          <span className="achievement-card-meta">
            Unlocked {formatInstant(a.unlockedAt)}
          </span>
        ) : a.progress ? (
          <>
            <span
              className="achievement-meter"
              role="progressbar"
              aria-label={`${a.title} progress`}
              aria-valuemin={0}
              aria-valuemax={a.progress.target}
              aria-valuenow={a.progress.value}
            >
              <span
                style={{
                  width: `${(100 * a.progress.value) / a.progress.target}%`,
                }}
              />
            </span>
            <span className="achievement-card-meta">
              {a.progress.value.toLocaleString("en")} /{" "}
              {a.progress.target.toLocaleString("en")}
            </span>
          </>
        ) : (
          <span className="achievement-card-meta">Locked</span>
        )}
      </span>
    </>
  );
  if (!a.unlockedAt)
    return (
      <div className="achievement-card is-locked" data-achievement={a.id}>
        {body}
      </div>
    );
  return (
    <button
      type="button"
      className="achievement-card is-unlocked"
      data-achievement={a.id}
      title="Play its banner again"
      onClick={() => announcer.preview(a.id)}
    >
      {body}
    </button>
  );
}
