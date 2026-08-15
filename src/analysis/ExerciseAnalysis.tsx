import * as React from 'react';
import { Exercise, Uuid, WorkoutSession } from '../types';
import { getAllSets, getBestSetsPerSession, getExerciseData } from './metrics';
import { ProgressChart } from './ProgressChart';
import { ScatterChart } from './ScatterChart';
import { VolumeChart } from './VolumeChart';
import { ExerciseHistory } from './ExerciseHistory';

export function ExerciseAnalysis({
  sessions,
  exercises,
  selectedExerciseId,
  setSelectedExerciseId,
  activeTab,
  setActiveTab,
}: {
  sessions: WorkoutSession[];
  exercises: Exercise[];
  selectedExerciseId: Uuid;
  setSelectedExerciseId: (id: Uuid) => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
}) {
  const sortedExercises = [...exercises].sort((a, b) => a.name.localeCompare(b.name));
  const selectedExercise = exercises.find((e) => e.id === selectedExerciseId);

  const exerciseData = React.useMemo(() => getExerciseData(sessions, selectedExerciseId), [sessions, selectedExerciseId]);
  const allSets = React.useMemo(() => getAllSets(sessions, selectedExerciseId), [sessions, selectedExerciseId]);
  const bestSetsPerSession = React.useMemo(
    () => getBestSetsPerSession(sessions, selectedExerciseId),
    [sessions, selectedExerciseId]
  );

  const stats = React.useMemo(() => {
    if (exerciseData.length === 0) {
      return { maxE1RM: 0, totalSessions: 0, totalSets: 0, improvement: 0 };
    }
    const maxE1RM = Math.max(...exerciseData.map((d) => d.e1rm));
    const totalSets = allSets.length;
    const totalSessions = exerciseData.length;
    const improvement =
      exerciseData.length >= 2
        ? ((exerciseData[exerciseData.length - 1].e1rm - exerciseData[0].e1rm) / exerciseData[0].e1rm) * 100
        : 0;
    return { maxE1RM, totalSessions, totalSets, improvement };
  }, [exerciseData, allSets]);

  if (!selectedExerciseId || !selectedExercise) {
    return (
      <div className="exercise-analysis">
        <div className="empty-state">
          <p>Select an exercise to view analysis</p>
        </div>
      </div>
    );
  }

  return (
    <div className="exercise-analysis">
      <div className="exercise-selector">
        <label>Select Exercise:</label>
        <select value={selectedExerciseId} onChange={(e) => setSelectedExerciseId(e.target.value)}>
          {sortedExercises.map((exercise) => (
            <option key={exercise.id} value={exercise.id}>
              {exercise.name}
            </option>
          ))}
        </select>
      </div>

      <div className="exercise-stats-row">
        <div className="stat-card">
          <span className="stat-icon">🏆</span>
          <div className="stat-content">
            <div className="stat-value">{stats.maxE1RM.toFixed(1)}kg</div>
            <div className="stat-label">Best e1RM</div>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon">📈</span>
          <div className="stat-content">
            <div className="stat-value">
              {stats.improvement >= 0 ? '+' : ''}
              {stats.improvement.toFixed(1)}%
            </div>
            <div className="stat-label">Improvement</div>
            <div className="stat-subtitle">first → last</div>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon">🔢</span>
          <div className="stat-content">
            <div className="stat-value">{stats.totalSets}</div>
            <div className="stat-label">Total Sets</div>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon">📅</span>
          <div className="stat-content">
            <div className="stat-value">{stats.totalSessions}</div>
            <div className="stat-label">Sessions</div>
          </div>
        </div>
      </div>

      <div className="tab-container">
        {[
          { id: 'progress', label: '📈 1RM Progress' },
          { id: 'scatter', label: '⚡ Weight vs Reps' },
          { id: 'volume', label: '📊 Volume' },
          { id: 'history', label: '📋 History' },
        ].map((tab) => (
          <button
            key={tab.id}
            className={`tab ${activeTab === tab.id ? 'tab-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="chart-container">
        {activeTab === 'progress' && <ProgressChart exerciseData={exerciseData} exerciseName={selectedExercise.name} />}
        {activeTab === 'scatter' && <ScatterChart sets={bestSetsPerSession} exerciseName={selectedExercise.name} />}
        {activeTab === 'volume' && <VolumeChart exerciseData={exerciseData} exerciseName={selectedExercise.name} />}
        {activeTab === 'history' && <ExerciseHistory exerciseData={exerciseData} />}
      </div>
    </div>
  );
}
