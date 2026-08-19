import { LoggedExercise, WorkoutSession } from '../../types';
import { useExercises } from '../../api/hooks';
import { CompletedSet } from './CompletedSet';
import { PlannedSet } from './PlannedSet';

export function ExerciseDisplay({
  loggedExercise,
  kind,
  session,
}: {
  loggedExercise: LoggedExercise;
  kind: 'session' | 'template';
  session: WorkoutSession | null;
}) {
  const { data: exercises } = useExercises();
  const name = exercises?.find((e) => e.id === loggedExercise.exercise_id)?.name ?? '...';

  return (
    <div className="exercise">
      <h3 className="container-header">{name}</h3>
      {kind === 'session' && session
        ? loggedExercise.sets.map((set) => <CompletedSet key={set.id} set={set} session={session} />)
        : loggedExercise.sets.map((set, index) => <PlannedSet key={set.id} set={set} index={index} />)}
    </div>
  );
}
