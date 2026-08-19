import { Exercise, Uuid, WorkoutSession } from '../../types';
import { getExerciseData, getTotalSets } from '../../analysis/metrics';

function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getUTCDay(); // 0 = Sunday
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function dateKey(date: Date): string {
  return date.toISOString().split('T')[0];
}

// Consecutive days (ending today, or yesterday if today has no session yet
// so an in-progress streak doesn't look broken before the day is over) with
// at least one completed session.
export function getDayStreak(sessions: WorkoutSession[]): number {
  const days = new Set(sessions.filter((s) => s.completed_at !== null).map((s) => dateKey(new Date(s.started_at))));
  const cursor = new Date();
  if (!days.has(dateKey(cursor))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  let streak = 0;
  while (days.has(dateKey(cursor))) {
    streak++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export function getVolumeThisWeek(sessions: WorkoutSession[]): number {
  const start = startOfWeek(new Date());
  let volume = 0;
  for (const session of sessions) {
    if (new Date(session.started_at) < start) continue;
    for (const le of session.exercises) {
      for (const set of le.sets) {
        if (set.weight_kg && set.reps) volume += set.weight_kg * set.reps;
      }
    }
  }
  return Math.round(volume);
}

export function getSetsThisWeek(sessions: WorkoutSession[]): number {
  const start = startOfWeek(new Date());
  return getTotalSets(sessions.filter((session) => new Date(session.started_at) >= start));
}

export interface PrEvent {
  exerciseId: Uuid;
  exerciseName: string;
  e1rm: number;
  previousBest: number | null;
  date: Date;
}

// The most recent occasion any exercise's all-time-best e1RM improved -
// walks each exercise's history chronologically, collecting every new-best
// event, then picks whichever happened last across all exercises.
export function getMostRecentPr(sessions: WorkoutSession[], exercises: Exercise[]): PrEvent | null {
  let best: PrEvent | null = null;
  for (const exercise of exercises) {
    let runningMax = 0;
    let previousBest: number | null = null;
    for (const point of getExerciseData(sessions, exercise.id)) {
      if (point.e1rm > runningMax) {
        const event: PrEvent = { exerciseId: exercise.id, exerciseName: exercise.name, e1rm: point.e1rm, previousBest, date: point.date };
        if (!best || event.date.getTime() > best.date.getTime()) best = event;
        previousBest = point.e1rm;
        runningMax = point.e1rm;
      }
    }
  }
  return best;
}
