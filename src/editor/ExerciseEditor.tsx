import { CollaboratorResource, LoggedExercise, WorkoutSession } from '../types';
import { useAddSet, useExercises, useRemoveLoggedExercise } from '../api/hooks';
import { SetItem } from './SetItem';

// Replaces the old ExerciseEditor. The exercise name is no longer an
// editable field here - a LoggedExercise references a library entry by id,
// so "renaming" a slot in place (the old behavior, which silently swapped
// which exercise a set of already-logged sets belonged to) doesn't have a
// sound equivalent. Remove and re-add instead.
export function ExerciseEditor({
  parent,
  loggedExercise,
  session,
}: {
  parent: CollaboratorResource;
  loggedExercise: LoggedExercise;
  session: WorkoutSession | null;
}) {
  const { data: exercises } = useExercises();
  const addSet = useAddSet(parent);
  const removeLoggedExercise = useRemoveLoggedExercise();

  const name = exercises?.find((e) => e.id === loggedExercise.exercise_id)?.name ?? '...';

  return (
    <div className="template-exercise">
      <div className="form-row">
        <label>{name}</label>
        <div className="compact-button-row">
          <button
            title="Remove Exercise"
            className="compact-btn close-btn"
            onClick={() => removeLoggedExercise.mutate({ logged_exercise_id: loggedExercise.id, parent })}
          >
            ✘
          </button>
        </div>
      </div>

      <details className="content-details" open={true}>
        <summary>{`${loggedExercise.sets.length} Sets`}</summary>
        <div className="content-list">
          {loggedExercise.sets.map((set) => (
            <SetItem key={set.id} parent={parent} session={session} set={set} />
          ))}
        </div>

        <button style={{ marginTop: '5px' }} onClick={() => addSet.mutate({ logged_exercise_id: loggedExercise.id, input: {} })}>
          Add Set
        </button>
      </details>
    </div>
  );
}
