import { ExerciseSet, Uuid, WorkoutSession } from '../types';
import { maxBy } from '../util';

// Epley formula for estimated 1RM
export function calculate1RM(weight: number, reps: number): number {
  if (reps === 1) return weight;
  if (reps === 0 || !weight) return 0;
  return weight * (1 + reps / 30);
}

function getBestSet(sets: ExerciseSet[]): (ExerciseSet & { e1rm: number }) | null {
  let best: (ExerciseSet & { e1rm: number }) | null = null;
  let bestE1RM = 0;

  for (const set of sets) {
    if (set.weightKg && set.reps) {
      const e1rm = calculate1RM(set.weightKg, set.reps);
      if (e1rm > bestE1RM) {
        bestE1RM = e1rm;
        best = { ...set, e1rm };
      }
    }
  }
  return best;
}

export interface ExerciseDataPoint {
  date: Date;
  weight: number;
  reps: number;
  e1rm: number;
  allSets: ExerciseSet[];
}

export function getExerciseData(sessions: WorkoutSession[], exerciseId: Uuid): ExerciseDataPoint[] {
  const data: ExerciseDataPoint[] = [];

  for (const session of sessions) {
    const loggedExercise = session.exercises.find((le) => le.exerciseId === exerciseId);
    if (loggedExercise && loggedExercise.sets.length > 0) {
      const bestSet = getBestSet(loggedExercise.sets);
      if (bestSet && bestSet.weightKg && bestSet.reps) {
        data.push({
          date: new Date(session.startedAt),
          weight: bestSet.weightKg,
          reps: bestSet.reps,
          e1rm: bestSet.e1rm,
          allSets: loggedExercise.sets,
        });
      }
    }
  }

  return data.sort((a, b) => a.date.getTime() - b.date.getTime());
}

export interface SetDataPoint {
  date: Date;
  weight: number;
  reps: number;
  e1rm: number;
  exercise_idx: number;
  session_idx: number;
}

export function getAllSets(sessions: WorkoutSession[], exerciseId: Uuid): SetDataPoint[] {
  const sets: SetDataPoint[] = [];

  sessions.forEach((session, session_index) => {
    const loggedExercise = session.exercises.find((le) => le.exerciseId === exerciseId);
    if (!loggedExercise) return;

    loggedExercise.sets.forEach((set, exercise_index) => {
      if (set.weightKg && set.reps) {
        sets.push({
          date: new Date(session.startedAt),
          weight: set.weightKg,
          reps: set.reps,
          e1rm: calculate1RM(set.weightKg, set.reps),
          exercise_idx: exercise_index,
          session_idx: session_index,
        });
      }
    });
  });

  return sets.sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function getBestSetsPerSession(sessions: WorkoutSession[], exerciseId: Uuid): SetDataPoint[] {
  const sets: SetDataPoint[] = [];

  sessions.forEach((session, session_index) => {
    const loggedExercise = session.exercises.find((le) => le.exerciseId === exerciseId);
    if (!loggedExercise) return;

    const bestSet = maxBy(loggedExercise.sets, (set) => calculate1RM(set.weightKg ?? 0, set.reps ?? 0));
    if (!bestSet || !bestSet.weightKg || !bestSet.reps) return;
    sets.push({
      date: new Date(session.startedAt),
      weight: bestSet.weightKg,
      reps: bestSet.reps,
      e1rm: calculate1RM(bestSet.weightKg, bestSet.reps),
      exercise_idx: loggedExercise.sets.indexOf(bestSet),
      session_idx: session_index,
    });
  });

  return sets.sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function getTotalSets(sessions: WorkoutSession[]): number {
  return sessions.reduce((total, session) => {
    return total + session.exercises.reduce((exerciseTotal, le) => exerciseTotal + le.sets.length, 0);
  }, 0);
}
