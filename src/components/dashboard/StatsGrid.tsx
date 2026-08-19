import { WorkoutSession } from '../../types';
import { getDayStreak, getSetsThisWeek, getVolumeThisWeek } from './metrics';

// Resting HR has no real data source yet - no heart-rate hardware
// integration exists - so it stays a dashed "preview" tile rather than a
// fabricated number, same as the mockup this was built from.
export function StatsGrid({ sessions }: { sessions: WorkoutSession[] }) {
  const streak = getDayStreak(sessions);
  const volume = getVolumeThisWeek(sessions);
  const sets = getSetsThisWeek(sessions);

  return (
    <div className="stats-grid">
      <div className="stat">
        <div className="stat-value">{streak}</div>
        <div className="stat-label">Day streak</div>
      </div>
      <div className="stat">
        <div className="stat-value">
          {volume.toLocaleString()}
          <small>kg</small>
        </div>
        <div className="stat-label">Volume this week</div>
      </div>
      <div className="stat">
        <div className="stat-value">{sets}</div>
        <div className="stat-label">Sets this week</div>
      </div>
      <div className="stat stat--pending">
        <div className="stat-value">&mdash;</div>
        <div className="stat-label">Resting HR &middot; preview</div>
      </div>
    </div>
  );
}
