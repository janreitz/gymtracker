import { Exercise, Uuid, WorkoutSession } from '../../types';
import { formatTimeAgo } from '../../format';
import { getMostRecentPr } from './metrics';

export function PrCallout({
  sessions,
  exercises,
  onClick,
}: {
  sessions: WorkoutSession[];
  exercises: Exercise[];
  onClick?: (exerciseId: Uuid) => void;
}) {
  const pr = getMostRecentPr(sessions, exercises);
  if (!pr) return null;

  const delta = pr.previousBest !== null ? pr.e1rm - pr.previousBest : null;

  return (
    <div
      className="panel pr-card"
      onClick={onClick ? () => onClick(pr.exerciseId) : undefined}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      <div className="pr-head">
        <svg className="pr-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="10" cy="10" r="7.5" />
          <path d="M10 13.2V6.8M6.8 10 10 6.8l3.2 3.2" />
        </svg>
        <span className="pr-label">NEW RECORD</span>
        {onClick && <span className="chev">&rsaquo;</span>}
      </div>
      <div className="pr-body">
        <span className="pr-exercise">{pr.exerciseName}</span>
        <span className="pr-value">
          {Math.round(pr.e1rm)}
          <small>kg e1RM</small>
        </span>
      </div>
      <div className="pr-meta">
        {delta !== null && `+${delta.toFixed(1)}kg vs previous best · `}
        {formatTimeAgo(pr.date)}
      </div>
    </div>
  );
}
