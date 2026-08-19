import * as React from 'react';
import { CollaboratorResource, ExerciseSet, WorkoutSession } from '../types';
import { useDeleteSet } from '../api/hooks';
import { useEditorMode } from './EditorModeContext';
import { SetEditor } from './SetEditor';
import { formatExerciseSet } from '../format';
import { participantName } from '../components/session/participants';
import { useAuth } from '../auth/AuthContext';

export function SetItem({
  parent,
  session,
  set,
}: {
  parent: CollaboratorResource;
  session: WorkoutSession | null;
  set: ExerciseSet;
}) {
  const editorMode = useEditorMode();
  const { user } = useAuth();
  const [isEditing, setIsEditing] = React.useState(false);
  const deleteSet = useDeleteSet(parent);

  const setIsEmpty = !set.weight_kg && !set.reps && !set.duration_seconds;

  if (isEditing || setIsEmpty || (editorMode === 'session' && set.logged_by === undefined)) {
    return <SetEditor parent={parent} session={session} set={set} onDone={() => setIsEditing(false)} />;
  }

  return (
    <div className="set-summary set-summary--completed">
      <div className="set-summary-text set-summary-text--completed">{formatExerciseSet(set) || 'Empty set'}</div>

      {editorMode === 'session' && session && (
        <div className="set-meta-info">
          {participantName(session, set.performed_by, user)} @ {set.logged_at ? new Date(set.logged_at).toLocaleTimeString() : ''}
        </div>
      )}

      {set.notes && set.notes.trim() && <div className="set-meta-info">📝 {set.notes}</div>}

      <div className="compact-button-row">
        <button className="compact-btn btn-colors-subtle" title="Edit set" onClick={() => setIsEditing(true)}>
          ✏️
        </button>
        <button className="compact-btn close-btn" title="Remove set" onClick={() => deleteSet.mutate(set)}>
          ✘
        </button>
      </div>
    </div>
  );
}
