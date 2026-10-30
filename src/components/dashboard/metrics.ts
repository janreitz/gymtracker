import { Exercise, Uuid, WorkoutSession } from '../../types';
import { getExerciseData } from '../../analysis/metrics';

export type DayActivityKind = 'strength' | 'cardio' | 'mixed';

// A session mixing kinds (a run with a bodyweight circuit in the middle,
// a lift day with a cardio warm-up) can't be classified by exercise or
// set count - the minority activity often has the most sets logged (a
// 5-exercise circuit vs. two single "ran 5k" entries), which would call
// the run "strength". Weighting by actual elapsed time fixes that: two
// sets with 25 logged minutes each outweigh a dozen sets that took five
// minutes combined, without needing anything beyond what's already
// logged (duration_seconds, session start/end).
const CARDIO_RATIO_LOW = 0.35;
const CARDIO_RATIO_HIGH = 0.65;

function cardioSeconds(session: WorkoutSession, exercises: Exercise[]): number {
  let seconds = 0;
  for (const le of session.exercises) {
    if (exercises.find((e) => e.id === le.exercise_id)?.kind !== 'cardio') continue;
    for (const set of le.sets) seconds += set.duration_seconds ?? 0;
  }
  return seconds;
}

function sessionSeconds(session: WorkoutSession): number {
  if (!session.completed_at) return 0;
  return (new Date(session.completed_at).getTime() - new Date(session.started_at).getTime()) / 1000;
}

// One or more sessions sharing a calendar day are classified together -
// see ActivityHeatmap.tsx, which already groups by date for the count/
// level it was already showing.
export function classifyDayActivity(sessions: WorkoutSession[], exercises: Exercise[]): DayActivityKind {
  let cardio = 0;
  let total = 0;
  for (const session of sessions) {
    cardio += cardioSeconds(session, exercises);
    total += sessionSeconds(session);
  }
  if (total <= 0) return 'strength';
  const ratio = cardio / total;
  if (ratio > CARDIO_RATIO_HIGH) return 'cardio';
  if (ratio < CARDIO_RATIO_LOW) return 'strength';
  return 'mixed';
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
