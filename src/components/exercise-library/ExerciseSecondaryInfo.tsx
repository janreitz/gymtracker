import { Exercise, ExerciseSet, WorkoutSession } from '../../types';
import { formatExerciseSet, formatTimeAgo } from '../../format';

export function ExerciseSecondaryInfo({ exercise, sessions }: { exercise: Exercise; sessions: WorkoutSession[] }) {
  let lastPerformance: { date: Date; set: ExerciseSet } | null = null;

  for (const session of sessions) {
    const sessionDate = new Date(session.started_at);
    for (const le of session.exercises) {
      if (le.exercise_id === exercise.id && le.sets.length > 0) {
        const lastSet = le.sets.filter((s) => s.weight_kg || s.reps || s.duration_seconds).pop();
        if (lastSet && (!lastPerformance || sessionDate > lastPerformance.date)) {
          lastPerformance = { date: sessionDate, set: lastSet };
        }
      }
    }
  }

  const totalSessions = sessions.filter((s) => s.exercises.some((le) => le.exercise_id === exercise.id)).length;

  return (
    <div className="exercise-info-compact">
      <div className="exercise-secondary-info">
        {lastPerformance && (
          <>
            <span className="exercise-secondary-info-item">📅 {formatTimeAgo(lastPerformance.date)}</span>
            <span className="exercise-secondary-info-item">🏋️ {formatExerciseSet(lastPerformance.set) || 'No data'}</span>
          </>
        )}

        {totalSessions > 0 && <span className="exercise-secondary-info-item">📊 {totalSessions} sessions</span>}

        {exercise.tags.length > 0 && (
          <span className="exercise-secondary-info-item">
            🏷️ {exercise.tags.length > 2 ? `${exercise.tags.slice(0, 2).join(', ')}...` : exercise.tags.join(', ')}
          </span>
        )}

        {exercise.aliases.length > 0 && (
          <span className="exercise-secondary-info-item" title={`Aliases: ${exercise.aliases.join(', ')}`}>
            🔗 {exercise.aliases.length > 2 ? `${exercise.aliases.slice(0, 2).join(', ')}...` : exercise.aliases.join(', ')}
          </span>
        )}
      </div>

      {exercise.notes.trim() && <div className="exercise-notes-compact">{exercise.notes}</div>}
    </div>
  );
}
