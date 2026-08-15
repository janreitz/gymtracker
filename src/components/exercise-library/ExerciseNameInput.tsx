import * as React from 'react';
import { useExercises } from '../../api/hooks';

interface ExerciseNameInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  value?: string;
}

export const ExerciseNameInput = React.forwardRef<HTMLInputElement, ExerciseNameInputProps>(
  function ExerciseNameInput({ value, ...rest }, ref) {
    const { data: exercises } = useExercises();
    const exerciseNames = [...(exercises ?? [])].map((e) => e.name).sort((a, b) => a.localeCompare(b));

    return (
      <>
        <input
          ref={ref}
          type="text"
          className="exercise-name-input"
          placeholder="Exercise Name..."
          list="exercise-suggestions"
          defaultValue={value}
          {...rest}
        />
        <datalist id="exercise-suggestions">
          {exerciseNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </>
    );
  }
);
