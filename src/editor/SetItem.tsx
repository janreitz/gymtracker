import * as React from 'react';
import { CollaboratorResource, ExerciseSet, Uuid, WorkoutSession } from '../types';
import { useDeleteSet } from '../api/hooks';
import { useEditorMode } from './EditorModeContext';
import { usePendingSets } from './PendingSetsContext';
import { SetEditor } from './SetEditor';
import { PrCelebration } from './PrCelebration';
import { formatExerciseSet } from '../format';
import { participantName } from '../components/session/participants';
import { useAuth } from '../auth/AuthContext';

const PR_CELEBRATION_MS = 1600;

export function SetItem({
  parent,
  session,
  set,
  exercise_id,
}: {
  parent: CollaboratorResource;
  session: WorkoutSession | null;
  set: ExerciseSet;
  exercise_id: Uuid;
}) {
  const editorMode = useEditorMode();
  const { user } = useAuth();
  const [isEditing, setIsEditing] = React.useState(false);
  const [celebrating, setCelebrating] = React.useState(false);
  const deleteSet = useDeleteSet(parent);
  const { pendingIds, markConfirmed } = usePendingSets();

  React.useEffect(() => {
    if (!celebrating) return;
    const timer = setTimeout(() => setCelebrating(false), PR_CELEBRATION_MS);
    return () => clearTimeout(timer);
  }, [celebrating]);

  const setIsEmpty = !set.weight_kg && !set.reps && !set.duration_seconds && !set.distance_meters;
  // A prefilled set (last time's numbers, copied in automatically when the
  // exercise is added - see prefill.ts) starts pending: open for editing
  // just like a genuinely empty one, until confirmed or edited, rather than
  // presenting someone else's numbers as already logged.
  const isPending = pendingIds.has(set.id);

  if (isEditing || isPending || setIsEmpty || (editorMode === 'session' && set.logged_by === undefined)) {
    return (
      <SetEditor
        parent={parent}
        session={session}
        set={set}
        exercise_id={exercise_id}
        onDone={(justHitPr) => {
          setIsEditing(false);
          markConfirmed(set.id);
          if (justHitPr) setCelebrating(true);
        }}
      />
    );
  }

  return (
    <div className="set-row">
      {celebrating && <PrCelebration />}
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
