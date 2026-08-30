import { CollaboratorResource, LoggedExercise, SessionKind, WorkoutSession } from '../types';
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
  sessionKind,
}: {
  parent: CollaboratorResource;
  loggedExercise: LoggedExercise;
  session: WorkoutSession | null;
  sessionKind: SessionKind;
}) {
  const { data: exercises } = useExercises();
  const addSet = useAddSet(parent);
  const removeLoggedExercise = useRemoveLoggedExercise();

  const name = exercises?.find((e) => e.id === loggedExercise.exercise_id)?.name ?? '...';

  return (
    <div className="panel live-exercise">
      <div className="live-exercise-head">
        <span className="live-exercise-name">{name}</span>
        <span className="ch">{loggedExercise.sets.length}</span>
        <button
          title="Remove Exercise"
          className="icon-btn icon-btn--danger"
          onClick={() => removeLoggedExercise.mutate({ logged_exercise_id: loggedExercise.id, parent })}
        >
          ✘
        </button>
      </div>

      <div className="live-set-list">
        {loggedExercise.sets.map((set) => (
          <SetItem key={set.id} parent={parent} session={session} set={set} sessionKind={sessionKind} />
        ))}
      </div>

      <button
        className="add-set-btn"
        onClick={() => addSet.mutate({ logged_exercise_id: loggedExercise.id, input: {} })}
      >
        + Add set
      </button>
    </div>
  );
}
