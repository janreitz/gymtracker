import { Exercise, WorkoutSession } from '../../types';
import { useDeleteExercise } from '../../api/hooks';
import { ExercisePrimaryInfo } from './ExercisePrimaryInfo';
import { ExerciseSecondaryInfo } from './ExerciseSecondaryInfo';

export function ExerciseListElement({
  exercise,
  isInUse,
  sessions,
  onEdit,
}: {
  exercise: Exercise;
  isInUse: boolean;
  sessions: WorkoutSession[];
  onEdit: () => void;
}) {
  const deleteExercise = useDeleteExercise();

  return (
    <div className="list-item list-item--compact">
      <div className="item-header-wrapper">
        <div className="item-header">
          <ExercisePrimaryInfo exercise={exercise} />
        </div>
      </div>

      <div className="compact-button-row">
        <button className="compact-btn btn-colors-subtle" title="Edit exercise" onClick={onEdit}>
          ✏️
        </button>
        {!isInUse && (
          <button
            className="compact-btn close-btn"
            title="Remove exercise"
            onClick={() => deleteExercise.mutate(exercise.id)}
          >
            ✘
          </button>
        )}
      </div>

      <ExerciseSecondaryInfo exercise={exercise} sessions={sessions} />
    </div>
  );
}
