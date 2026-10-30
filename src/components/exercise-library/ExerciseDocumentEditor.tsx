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

  return (
    <div>
      <div className="form-row">
        <label className="container-header">Exercise: </label>
        <input type="text" value={nameInputValue} onChange={(e) => setNameInputValue(e.target.value)} />
        <button
          className={duplicate ? 'btn-colors-warn' : 'btn-colors-subtle'}
          disabled={renameDisabled}
          onClick={handleRename}
        >
          {duplicate ? 'Merge exercises' : 'Rename'}
        </button>
      </div>

      <div className="info-container">
        <span className="info-item">Created: {new Date(exercise.created_at).toLocaleString()}</span>
        {exercise.last_edited_at !== exercise.created_at && (
          <span className="info-item">Last edited: {new Date(exercise.last_edited_at).toLocaleString()}</span>
        )}
      </div>

      <div className="form-section">
        <label className="field-label" htmlFor="exercise-notes-input">
          Notes
        </label>
        <textarea
          ref={notesTextareaRef}
          id="exercise-notes-input"
          className="notes-textarea"
          defaultValue={exercise.notes || ''}
          placeholder="Add exercise notes, instructions, or tips..."
          rows={4}
          onBlur={() => updateExercise.mutate({ id: exercise.id, patch: { notes: notesTextareaRef.current?.value ?? '' } })}
        />
      </div>

      <div className="form-section">
        <label className="field-label">Tags</label>
        <TagsEditor
          exercise={exercise}
          onAddTag={(tag) => updateExercise.mutate({ id: exercise.id, patch: { tags: [...exercise.tags, tag] } })}
          onRemoveTag={(tag) =>
            updateExercise.mutate({ id: exercise.id, patch: { tags: exercise.tags.filter((t) => t !== tag) } })
          }
        />
      </div>

      <div className="form-section">
        <label className="field-label">Field style</label>
        <div className="tab-container tab-container--compact">
          <button
            type="button"
            className={`tab ${exercise.kind === 'strength' ? 'tab-active' : ''}`}
            onClick={() => updateExercise.mutate({ id: exercise.id, patch: { kind: 'strength' } })}
          >
            Strength
          </button>
          <button
            type="button"
            className={`tab ${exercise.kind === 'cardio' ? 'tab-active' : ''}`}
            onClick={() => updateExercise.mutate({ id: exercise.id, patch: { kind: 'cardio' } })}
          >
            Cardio
          </button>
          <button
            type="button"
            className={`tab ${exercise.kind === 'mixed' ? 'tab-active' : ''}`}
            onClick={() => updateExercise.mutate({ id: exercise.id, patch: { kind: 'mixed' } })}
          >
            Mixed
          </button>
        </div>
        {exercise.kind === 'mixed' && (
          <p className="field-hint">
            Shows every field in the set editor until a logged set narrows this automatically, or you set it above.
          </p>
        )}
      </div>

      <div className="form-row">
        <button className="ok-btn" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}
