import * as React from 'react';
import { LoggedExercise, WorkoutSession } from '../../types';
import { ExerciseDisplay } from './ExerciseDisplay';

export function ExerciseDetails({
  exercises,
  kind,
  session,
}: {
  exercises: LoggedExercise[];
  kind: 'session' | 'template';
  session: WorkoutSession | null;
}) {
  const [isOpen, setIsOpen] = React.useState(false);

  return (
    <details className="content-details" open={isOpen} onToggle={(e) => setIsOpen((e.target as HTMLDetailsElement).open)}>
      <summary>{exercises.length} Exercises</summary>
      {isOpen && (
        <div className="content-list">
          {exercises.map((le) => (
            <ExerciseDisplay key={le.id} loggedExercise={le} kind={kind} session={session} />
          ))}
        </div>
      )}
    </details>
  );
}
