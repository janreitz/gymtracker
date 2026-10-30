import * as React from 'react';
import { Uuid } from '../types';
import { useExercises, useSessions } from '../api/hooks';
import { ActiveSessionCard } from './dashboard/ActiveSessionCard';
import { StartSessionControl } from './dashboard/StartSessionControl';
import { PrCallout } from './dashboard/PrCallout';
import { ActivityHeatmap } from './dashboard/ActivityHeatmap';
import { RecentSessions } from './dashboard/RecentSessions';
import { ExerciseAnalysis } from '../analysis/ExerciseAnalysis';

const ACTIVITY_RANGES: { value: string; label: string; days: number }[] = [
  { value: '8w', label: '8W', days: 56 },
  { value: '6m', label: '6M', days: 182 },
  { value: '1y', label: '1Y', days: 365 },
];

// Dashboard and Analysis used to be separate tabs; merged here because they
// overlapped enough that switching between them was mostly ceremony -
// Dashboard was already "Analysis-lite" (its own stats grid, its own
// activity calendar). The old per-view stat-tile rows (day streak, volume
// this week, resting HR preview; Analysis's own total-sessions/total-sets
// row) are gone entirely rather than merged - PrCallout and the activity
// section below already surface what actually mattered day to day, and the
// streak in particular was always redundant with the calendar right below
// it. What's left: start/continue a session, the latest PR, one activity
// section (calendar + recent list, replacing both Dashboard's fixed
// 8-week calendar and Analysis's separate full-history one - same data,
// now with a range selector instead of two hardcoded versions), then the
// exercise-specific analysis appended below rather than behind a tab.
export function HomeView({ onGoLive }: { onGoLive: (session_id: Uuid) => void }) {
  const { data: sessions } = useSessions();
  const { data: exercises } = useExercises();
  const [activityRange, setActivityRange] = React.useState(ACTIVITY_RANGES[0].value);
  const [selectedExerciseId, setSelectedExerciseId] = React.useState<Uuid>('');
  const [activeChartTab, setActiveChartTab] = React.useState('progress');
  const exerciseAnalysisRef = React.useRef<HTMLDivElement>(null);

  const sortedExercises = React.useMemo(() => [...(exercises ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [exercises]);

  React.useEffect(() => {
    if (sortedExercises.length > 0 && !selectedExerciseId) {
      setSelectedExerciseId(sortedExercises[0].id);
    }
  }, [sortedExercises, selectedExerciseId]);

  if (!sessions || !exercises) return null;

  const activeSession = sessions.find((s) => s.completed_at === null);
  const completedSessions = sessions
    .filter((s) => s.completed_at !== null)
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());

  const activityDays = ACTIVITY_RANGES.find((r) => r.value === activityRange)?.days ?? ACTIVITY_RANGES[0].days;

  const handlePrClick = (exerciseId: Uuid) => {
    setSelectedExerciseId(exerciseId);
    exerciseAnalysisRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="dashboard-view column-layout">
      {activeSession ? (
        <ActiveSessionCard session={activeSession} onContinue={() => onGoLive(activeSession.id)} />
      ) : (
        <StartSessionControl onGoLive={onGoLive} />
      )}

      {completedSessions.length > 0 && (
        <>
          <PrCallout sessions={completedSessions} exercises={exercises} onClick={handlePrClick} />

          <div className="panel">
            <p className="panel-title">
              <span className="ch">01</span>Activity
            </p>
            <div className="tab-container tab-container--compact">
              {ACTIVITY_RANGES.map((r) => (
                <button key={r.value} className={`tab ${activityRange === r.value ? 'tab-active' : ''}`} onClick={() => setActivityRange(r.value)}>
                  {r.label}
                </button>
              ))}
            </div>
            <ActivityHeatmap sessions={completedSessions} exercises={exercises} days={activityDays} />
            <div className="activity-recent-divider" />
            <RecentSessions sessions={completedSessions.slice(0, 3)} onSelect={onGoLive} />
            {completedSessions.length > 3 && (
              <details className="content-details activity-more-sessions">
                <summary>{completedSessions.length - 3} more session{completedSessions.length - 3 === 1 ? '' : 's'}</summary>
                <div className="content-list">
                  <RecentSessions sessions={completedSessions.slice(3)} onSelect={onGoLive} />
                </div>
              </details>
            )}
          </div>

          <div ref={exerciseAnalysisRef}>
            <ExerciseAnalysis
              sessions={completedSessions}
              exercises={exercises}
              selectedExerciseId={selectedExerciseId}
              setSelectedExerciseId={setSelectedExerciseId}
              activeTab={activeChartTab}
              setActiveTab={setActiveChartTab}
            />
          </div>
        </>
      )}

      {completedSessions.length === 0 && !activeSession && (
        <p className="empty-state-text">Complete a session to see your activity and progress here.</p>
      )}
    </div>
  );
}
