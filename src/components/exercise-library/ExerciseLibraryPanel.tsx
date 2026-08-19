import * as React from 'react';
import { useExercises, useSessions, useSessionTemplates } from '../../api/hooks';
import { ExerciseListElement } from './ExerciseListElement';

export function ExerciseLibraryPanel({ onEditExercise }: { onEditExercise: (exercise_id: string) => void }) {
  const { data: exercises } = useExercises();
  const { data: sessions } = useSessions();
  const { data: templates } = useSessionTemplates();
  const [isOpen, setIsOpen] = React.useState(false);

  if (!exercises) return null;

  const exercisesInUse = new Set([
    ...(sessions ?? []).flatMap((s) => s.exercises.map((le) => le.exercise_id)),
    ...(templates ?? []).flatMap((t) => t.exercises.map((le) => le.exercise_id)),
  ]);

  const sortedExercises = [...exercises].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="container">
      <h3 className="container-header">Exercise Library</h3>

      {exercises.length > 0 && (
        <details className="content-details" open={isOpen} onToggle={(e) => setIsOpen((e.target as HTMLDetailsElement).open)}>
          <summary>{exercises.length} exercises</summary>
          {isOpen && (
            <div className="content-list">
              {sortedExercises.map((exercise) => (
                <ExerciseListElement
                  key={exercise.id}
                  exercise={exercise}
                  isInUse={exercisesInUse.has(exercise.id)}
                  sessions={sessions ?? []}
                  onEdit={() => onEditExercise(exercise.id)}
                />
              ))}
            </div>
          )}
        </details>
      )}
    </div>
  );
}
