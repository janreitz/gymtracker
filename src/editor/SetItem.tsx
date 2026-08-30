import * as React from 'react';
import { CollaboratorResource, ExerciseSet, SessionKind, WorkoutSession } from '../types';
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
  sessionKind,
}: {
  parent: CollaboratorResource;
  session: WorkoutSession | null;
  set: ExerciseSet;
  sessionKind: SessionKind;
}) {
  const editorMode = useEditorMode();
  const { user } = useAuth();
  const [isEditing, setIsEditing] = React.useState(false);
  const deleteSet = useDeleteSet(parent);

  const setIsEmpty = !set.weight_kg && !set.reps && !set.duration_seconds && !set.distance_meters;

  if (isEditing || setIsEmpty || (editorMode === 'session' && set.logged_by === undefined)) {
    return <SetEditor parent={parent} session={session} set={set} sessionKind={sessionKind} onDone={() => setIsEditing(false)} />;
  }

  return (
    <div className="set-row">
      <div className="set-row-main">
        <span className="set-row-text">{formatExerciseSet(set) || 'Empty set'}</span>
        <div className="set-row-actions">
          <button className="icon-btn" title="Edit set" onClick={() => setIsEditing(true)}>
            ✏️
          </button>
          <button className="icon-btn icon-btn--danger" title="Remove set" onClick={() => deleteSet.mutate(set)}>
            ✘
          </button>
        </div>
      </div>

      {editorMode === 'session' && session && (
        <div className="set-row-meta">
          {participantName(session, set.performed_by, user)} @ {set.logged_at ? new Date(set.logged_at).toLocaleTimeString() : ''}
        </div>
      )}

      {set.notes && set.notes.trim() && <div className="set-row-meta">📝 {set.notes}</div>}
    </div>
  );
}
