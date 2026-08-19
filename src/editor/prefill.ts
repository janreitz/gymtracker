import { CreateSetInput } from '../api/client';
import { Uuid, WorkoutSession } from '../types';

// Replaces the old "search completed sessions for the last time this
// exercise was performed and prefill the new sets" behavior in MainEditor's
// Add Exercise handler. Only weight/reps/duration carry over - logging
// metadata (who, when) always starts fresh.
export function findMostRecentSets(sessions: WorkoutSession[], exercise_id: Uuid, excludeSessionId: Uuid): CreateSetInput[] {
  const candidates = sessions
    .filter((s) => s.id !== excludeSessionId && s.completed_at !== null)
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());

  for (const session of candidates) {
    const loggedExercise = session.exercises.find((le) => le.exercise_id === exercise_id && le.sets.length > 0);
    if (loggedExercise) {
      return loggedExercise.sets.map((s) => ({
        weight_kg: s.weight_kg,
        weight_display_unit: s.weight_display_unit,
        reps: s.reps,
        duration_seconds: s.duration_seconds,
        duration_display_unit: s.duration_display_unit,
      }));
    }
  }
  return [];
}
