import { Exercise } from '../../types';

export function ExercisePrimaryInfo({ exercise }: { exercise: Exercise }) {
  return (
    <div className="exercise-primary-info">
      <span className="exercise-name-compact">{exercise.name}</span>
    </div>
  );
}
