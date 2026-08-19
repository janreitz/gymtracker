import * as React from 'react';
import { useExercises, useSessions } from '../api/hooks';
import { ExerciseAnalysis } from './ExerciseAnalysis';
import { CalendarHeatmap } from './CalendarHeatmap';
import { getTotalSets } from './metrics';
import { Uuid } from '../types';

export function AnalysisView() {
  const { data: sessions } = useSessions();
  const { data: exercises } = useExercises();
  const [selectedExerciseId, setSelectedExerciseId] = React.useState<Uuid>('');
  const [activeTab, setActiveTab] = React.useState('progress');
  const [mainView, setMainView] = React.useState<'exercises' | 'activity'>('exercises');

  const sortedSessions = React.useMemo(
    () => [...(sessions ?? [])].sort((a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime()),
    [sessions]
  );

  React.useEffect(() => {
    if (exercises && exercises.length > 0 && !selectedExerciseId) {
      setSelectedExerciseId([...exercises].sort((a, b) => a.name.localeCompare(b.name))[0].id);
    }
  }, [exercises, selectedExerciseId]);

  if (!sessions || !exercises) {
    return <div className="container">Loading analysis data...</div>;
  }

  if (sortedSessions.length === 0) {
    return (
      <div className="container">
        <h2 className="container-header">📊 Analysis</h2>
        <div className="empty-state">
          <p>No completed sessions found. Start tracking workouts to see your progress!</p>
        </div>
      </div>
    );
  }

  return (
    <div className="container">
      <div className="tab-container">
        <button className={`tab ${mainView === 'exercises' ? 'tab-active' : ''}`} onClick={() => setMainView('exercises')}>
          💪 Exercise Analysis
        </button>
        <button className={`tab ${mainView === 'activity' ? 'tab-active' : ''}`} onClick={() => setMainView('activity')}>
          📅 Workout Activity
        </button>
      </div>

      {mainView === 'exercises' && (
        <ExerciseAnalysis
          sessions={sortedSessions}
          exercises={exercises}
          selectedExerciseId={selectedExerciseId}
          setSelectedExerciseId={setSelectedExerciseId}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
        />
      )}

      {mainView === 'activity' && (
        <div>
          <div className="exercise-stats-row">
            <div className="stat-card">
              <span className="stat-icon">📊</span>
              <div className="stat-content">
                <div className="stat-value">{sortedSessions.length}</div>
                <div className="stat-label">Total Sessions</div>
              </div>
            </div>
            <div className="stat-card">
              <span className="stat-icon">💪</span>
              <div className="stat-content">
                <div className="stat-value">{exercises.length}</div>
                <div className="stat-label">Exercises</div>
              </div>
            </div>
            <div className="stat-card">
              <span className="stat-icon">🔢</span>
              <div className="stat-content">
                <div className="stat-value">{getTotalSets(sortedSessions)}</div>
                <div className="stat-label">Total Sets</div>
              </div>
            </div>
            <div className="stat-card">
              <span className="stat-icon">📅</span>
              <div className="stat-content">
                <div className="stat-value">
                  {Math.ceil((new Date().getTime() - new Date(sortedSessions[0].started_at).getTime()) / (1000 * 60 * 60 * 24))}
                </div>
                <div className="stat-label">Days Tracked</div>
              </div>
            </div>
          </div>

          <div className="chart-container">
            <CalendarHeatmap sessions={sortedSessions} />
          </div>
        </div>
      )}
    </div>
  );
}
