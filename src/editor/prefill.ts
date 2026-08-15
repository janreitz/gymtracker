import { CreateSetInput } from '../api/client';
import { Uuid, WorkoutSession } from '../types';

// Replaces the old "search completed sessions for the last time this
// exercise was performed and prefill the new sets" behavior in MainEditor's
// Add Exercise handler. Only weight/reps/duration carry over - logging
// metadata (who, when) always starts fresh.
export function findMostRecentSets(sessions: WorkoutSession[], exerciseId: Uuid, excludeSessionId: Uuid): CreateSetInput[] {
  const candidates = sessions
    .filter((s) => s.id !== excludeSessionId && s.completedAt !== null)
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

  for (const session of candidates) {
    const loggedExercise = session.exercises.find((le) => le.exerciseId === exerciseId && le.sets.length > 0);
    if (loggedExercise) {
      return loggedExercise.sets.map((s) => ({
        weightKg: s.weightKg,
        weightDisplayUnit: s.weightDisplayUnit,
        reps: s.reps,
        durationSeconds: s.durationSeconds,
        durationDisplayUnit: s.durationDisplayUnit,
      }));
    }
  }
  return [];
}
