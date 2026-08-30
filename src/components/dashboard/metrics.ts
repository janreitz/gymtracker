import { Exercise, Uuid, WorkoutSession } from '../../types';
import { getExerciseData } from '../../analysis/metrics';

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
