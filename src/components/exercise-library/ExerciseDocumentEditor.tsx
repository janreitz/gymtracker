import * as React from 'react';
import { useExercises, useMergeExercise, useUpdateExercise } from '../../api/hooks';
import { TagsEditor } from './TagsEditor';

// Replaces the old ExerciseDocumentEditor. Rename is a plain field update
// (logged exercises reference this row by id, so nothing else needs to
// change) - except the one case v1 handled specially, renaming onto an
// already-existing name, which prompts to merge instead (see handleRename;
// POST /exercises/:id/merge on the backend).
export function ExerciseDocumentEditor({ exercise_id, onDone }: { exercise_id: string; onDone: () => void }) {
  const { data: exercises } = useExercises();
  const updateExercise = useUpdateExercise();
  const mergeExercise = useMergeExercise();
  const [nameInputValue, setNameInputValue] = React.useState('');
  const notesTextareaRef = React.useRef<HTMLTextAreaElement>(null);

  const exercise = exercises?.find((e) => e.id === exercise_id);

  React.useEffect(() => {
    if (exercise) setNameInputValue(exercise.name);
  }, [exercise?.name]);

  if (!exercise) return null;

  const newName = nameInputValue.trim();
  const hasChanged = newName !== exercise.name;
  const duplicate = (exercises ?? []).find((e) => e.id !== exercise.id && e.name === newName);
  const renameDisabled = updateExercise.isPending || mergeExercise.isPending || !hasChanged || !newName;

  const handleRename = () => {
    if (duplicate) {
      const ok = window.confirm(
        `"${newName}" already exists. Merge "${exercise.name}" into it? ` +
          `Every set logged under "${exercise.name}" moves to "${newName}", and "${exercise.name}" is deleted. This can't be undone.`
      );
      if (!ok) return;
      mergeExercise.mutate({ id: exercise.id, into_id: duplicate.id }, { onSuccess: onDone });
      return;
    }
    updateExercise.mutate({ id: exercise.id, patch: { name: newName } });
  };

  const kinds = [
    { kind: 'strength', label: 'Strength' },
    { kind: 'cardio', label: 'Cardio' },
    { kind: 'mixed', label: 'Undecided' },
  ] as const;

  return (
    <div className="stack">
      <input
        className="line-input is-title"
        aria-label="Name"
        autoComplete="off"
        value={nameInputValue}
        onChange={(e) => setNameInputValue(e.target.value)}
      />
      {hasChanged && newName && (
        <button type="button" className="btn btn-ink" disabled={renameDisabled} onClick={handleRename}>
          {duplicate ? `Merge into ${newName}` : 'Rename'}
        </button>
      )}

      <section>
        <h2>Notes</h2>
        <textarea
          ref={notesTextareaRef}
          aria-label="Notes"
          defaultValue={exercise.notes || ''}
          placeholder="How to do it, settings, tips"
          rows={4}
          onBlur={() => updateExercise.mutate({ id: exercise.id, patch: { notes: notesTextareaRef.current?.value ?? '' } })}
        />
      </section>

      <section>
        <h2>Tags</h2>
        <TagsEditor
          exercise={exercise}
          onAddTag={(tag) => updateExercise.mutate({ id: exercise.id, patch: { tags: [...exercise.tags, tag] } })}
          onRemoveTag={(tag) =>
            updateExercise.mutate({ id: exercise.id, patch: { tags: exercise.tags.filter((t) => t !== tag) } })
          }
        />
      </section>

      <section>
        <h2>Kind</h2>
        <div className="segmented">
          {kinds.map((k) => (
            <button
              key={k.kind}
              type="button"
              aria-pressed={exercise.kind === k.kind}
              onClick={() => updateExercise.mutate({ id: exercise.id, patch: { kind: k.kind } })}
            >
              {k.label}
            </button>
          ))}
        </div>
        {exercise.kind === 'mixed' && <p className="hint">Settled by the first set you log.</p>}
      </section>
    </div>
  );
}
