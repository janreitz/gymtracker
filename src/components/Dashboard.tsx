import { Uuid } from '../types';
import { useExercises, useSessions } from '../api/hooks';
import { ActiveSessionCard } from './dashboard/ActiveSessionCard';
import { StartSessionControl } from './dashboard/StartSessionControl';
import { StatsGrid } from './dashboard/StatsGrid';
import { PrCallout } from './dashboard/PrCallout';
import { ActivityHeatmap } from './dashboard/ActivityHeatmap';
import { RecentSessions } from './dashboard/RecentSessions';

// The account's high-level home: what's in progress, this week's numbers,
// the latest PR, activity, and recent history. Also the one place a session
// gets started (blank or from a template) - Live only ever shows a session
// already in progress, it doesn't offer its own start flow (see
// LiveView.tsx). Templates and the exercise library moved to the More tab
// once Dashboard no longer needed to show them inline.
export function Dashboard({
  onGoLive,
  onGoToAnalysis,
}: {
  onGoLive: (session_id: Uuid) => void;
  onGoToAnalysis?: () => void;
}) {
  const { data: sessions } = useSessions();
  const { data: exercises } = useExercises();
  if (!sessions || !exercises) return null;

  const activeSession = sessions.find((s) => s.completed_at === null);
  const completedSessions = sessions
    .filter((s) => s.completed_at !== null)
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());

  return (
    <div className="dashboard-view column-layout">
      {activeSession ? (
        <ActiveSessionCard session={activeSession} onContinue={() => onGoLive(activeSession.id)} />
      ) : (
        <StartSessionControl onGoLive={onGoLive} />
      )}

      <StatsGrid sessions={completedSessions} />

      <PrCallout sessions={completedSessions} exercises={exercises} onClick={onGoToAnalysis} />

      <div className="panel">
        <p className="panel-title">
          <span className="ch">01</span>Last 8 weeks
        </p>
        <ActivityHeatmap sessions={completedSessions} />
      </div>

      <div className="panel">
        <p className="panel-title">
          <span className="ch">02</span>Recent sessions
        </p>
        <RecentSessions sessions={completedSessions.slice(0, 3)} onSelect={onGoLive} />
      </div>
    </div>
  );
}
