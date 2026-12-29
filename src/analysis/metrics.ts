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
    if (set.weight_kg && set.reps) {
      const e1rm = calculate1RM(set.weight_kg, set.reps);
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

export function getExerciseData(sessions: WorkoutSession[], exercise_id: Uuid): ExerciseDataPoint[] {
  const data: ExerciseDataPoint[] = [];

  for (const session of sessions) {
    const loggedExercise = session.exercises.find((le) => le.exercise_id === exercise_id);
    if (loggedExercise && loggedExercise.sets.length > 0) {
      const bestSet = getBestSet(loggedExercise.sets);
      if (bestSet && bestSet.weight_kg && bestSet.reps) {
        data.push({
          date: new Date(session.started_at),
          weight: bestSet.weight_kg,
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

export function getBestSetsPerSession(sessions: WorkoutSession[], exercise_id: Uuid): SetDataPoint[] {
  const sets: SetDataPoint[] = [];

  sessions.forEach((session, session_index) => {
    const loggedExercise = session.exercises.find((le) => le.exercise_id === exercise_id);
    if (!loggedExercise) return;

    const bestSet = maxBy(loggedExercise.sets, (set) => calculate1RM(set.weight_kg ?? 0, set.reps ?? 0));
    if (!bestSet || !bestSet.weight_kg || !bestSet.reps) return;
    sets.push({
      date: new Date(session.started_at),
      weight: bestSet.weight_kg,
      reps: bestSet.reps,
      e1rm: calculate1RM(bestSet.weight_kg, bestSet.reps),
      exercise_idx: loggedExercise.sets.indexOf(bestSet),
      session_idx: session_index,
    });
  });

  return sets.sort((a, b) => a.date.getTime() - b.date.getTime());
}

export interface Series {
  metric: 'e1rm' | 'reps' | 'time' | 'distance';
  // `set` is what an estimated one-rep max comes from.
  points: { date: Date; value: number; set?: { weight: number; reps: number } }[];
}

// The best set of each session, by what the exercise is mostly about: weight
// if there is any, else distance, reps or time.
export function getSeries(sessions: WorkoutSession[], exercise_id: Uuid): Series | null {
  const days = sessions
    .map((s) => ({ date: new Date(s.started_at), sets: s.exercises.filter((le) => le.exercise_id === exercise_id).flatMap((le) => le.sets) }))
    .filter((d) => d.sets.length > 0)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  const value: Record<Series['metric'], (set: ExerciseSet) => number> = {
    e1rm: (s) => calculate1RM(s.weight_kg ?? 0, s.reps ?? 0),
    distance: (s) => s.distance_meters ?? 0,
    reps: (s) => s.reps ?? 0,
    time: (s) => s.duration_seconds ?? 0,
  };
  const has = (metric: Series['metric']) => days.filter((d) => d.sets.some((s) => value[metric](s) > 0)).length;
  // A single weighted pull-up shouldn't hide all the ones without.
  const metric = (['e1rm', 'distance', 'reps', 'time'] as const).find((m) => has(m) > 0 && has(m) >= days.length / 2);
  if (!metric) return null;
  const points = days
    .map((d) => {
      const best = d.sets.reduce((a, b) => (value[metric](b) > value[metric](a) ? b : a));
      const set = metric === 'e1rm' ? { weight: best.weight_kg ?? 0, reps: best.reps ?? 0 } : undefined;
      return { date: d.date, value: value[metric](best), set };
    })
    .filter((p) => p.value > 0);
  return { metric, points };
}
