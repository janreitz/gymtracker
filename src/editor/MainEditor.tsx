import * as React from 'react';
import { CollaboratorResource, SessionTemplate, Uuid, WorkoutSession } from '../types';
import {
  useAddLoggedExercise,
  useAddSet,
  useCreateExercise,
  useDeleteSession,
  useExercises,
  useSession,
  useSessionTemplate,
  useSessions,
  useUpdateSessionTemplate,
} from '../api/hooks';
import { EditorModeProvider } from './EditorModeContext';
import { PendingSetsProvider, usePendingSetsState } from './PendingSetsContext';
import { BackdateSessionControl } from './BackdateSessionControl';
import { ExerciseEditor } from './ExerciseEditor';
import { ExerciseNameInput } from '../components/exercise-library/ExerciseNameInput';
import { getOrCreateExerciseId } from '../components/exercise-library/exerciseHelpers';
import { findMostRecentSets } from './prefill';
import { HrChart } from '../components/session/HrChart';

export function MainEditor({ kind, id, onDone }: { kind: 'session' | 'template'; id: Uuid; onDone: () => void }) {
  const sessionQuery = useSession(kind === 'session' ? id : undefined);
  const templateQuery = useSessionTemplate(kind === 'template' ? id : undefined);
  const { data: exercises } = useExercises();
  const { data: allSessions } = useSessions();
  const createExercise = useCreateExercise();
  const addLoggedExercise = useAddLoggedExercise();
  const parent: CollaboratorResource = { type: kind, id };
  const addSet = useAddSet(parent);
  const updateTemplate = useUpdateSessionTemplate();
  const deleteSession = useDeleteSession();
  const exerciseNameRef = React.useRef<HTMLInputElement>(null);
  const pendingSets = usePendingSetsState();

  const doc = kind === 'session' ? sessionQuery.data : templateQuery.data;
  if (!doc || !exercises) return null;

  const session: WorkoutSession | null = kind === 'session' ? (doc as WorkoutSession) : null;
  const template: SessionTemplate | null = kind === 'template' ? (doc as SessionTemplate) : null;

  const handleAddExercise = async () => {
    const name = exerciseNameRef.current?.value.trim();
    if (!name) {
      alert('Exercise name cannot be empty.');
      return;
    }
    exerciseNameRef.current!.value = '';

    const exercise_id = await getOrCreateExerciseId(name, exercises, (input) => createExercise.mutateAsync(input));
    if (!exercise_id) return;

    const loggedExercise = await addLoggedExercise.mutateAsync({ parent, exercise_id });

    const priorSets = findMostRecentSets(allSessions ?? [], exercise_id, id);
    if (priorSets.length > 0) {
      // Sequential, not Promise.all: each insert picks its position as
      // MAX(position)+1 over existing rows (see backend create_logged_set),
      // so concurrent inserts for the same exercise could race and land on
      // the same position.
      const createdIds: Uuid[] = [];
      for (const input of priorSets) {
        const created = await addSet.mutateAsync({ logged_exercise_id: loggedExercise.id, input });
        createdIds.push(created.id);
      }
      pendingSets.markPending(createdIds);
    } else {
      await addSet.mutateAsync({ logged_exercise_id: loggedExercise.id, input: {} });
    }
  };

  const handleDeleteSession = async () => {
    if (!session) return;
    if (!window.confirm('Delete this session? This cannot be undone.')) return;
    await deleteSession.mutateAsync(session.id);
    onDone();
  };

  return (
    <EditorModeProvider value={kind}>
    <PendingSetsProvider value={pendingSets}>
      <div className="live-editor column-layout">
        {template && (
          <input
            className="live-editor-title-input"
            type="text"
            id="template-name-input"
            defaultValue={template.name}
            placeholder="Push Day"
            onBlur={(e) => updateTemplate.mutate({ id, patch: { name: e.target.value } })}
          />
        )}

        {session && (
          <div className="session-meta-row">
            <BackdateSessionControl session_id={session.id} started_at={session.started_at} />
          </div>
        )}

        {/* Only for a completed session that actually has HR data - an
            in-progress one gets the live version in ActiveSessionHeader's
            panel instead (see LiveView.tsx), and avg/max stay unset for a
            session nothing was ever paired during. */}
        {session && session.completed_at !== null && session.avg_heart_rate_bpm !== undefined && (
          <div className="panel hr-review-panel">
            <p className="panel-title">
              <span className="ch">HR</span>Heart rate
            </p>
            <div className="hr-review-summary">
              <span>
                Avg <strong>{session.avg_heart_rate_bpm}</strong> bpm
              </span>
              <span>
                Max <strong>{session.max_heart_rate_bpm}</strong> bpm
              </span>
            </div>
            <HrChart session={session} />
          </div>
        )}

        <div id="template-exercises-builder" className="live-exercise-list">
          {doc.exercises.map((le) => (
            <ExerciseEditor key={le.id} parent={parent} loggedExercise={le} session={session} />
          ))}
        </div>

        <div className="panel add-exercise-row">
          <p className="start-cta-label">Add exercise</p>
          <div className="add-exercise-fields">
            <ExerciseNameInput ref={exerciseNameRef} />
            <button onClick={handleAddExercise}>Add</button>
          </div>
        </div>

        {kind === 'template' && (
          <button className="btn-block ok-btn" onClick={onDone}>
            Done
          </button>
        )}

        {/* An in-progress session already has its own Done (finishes the
            workout) in ActiveSessionHeader, above this in LiveView - this is
            only for a completed one, opened from Recent Sessions, which has
            no header at all and was otherwise a dead end (see the More-nav
            fix: LiveView is the only view AppNav doesn't render during, so
            there was no way back and no way to remove a stray session). */}
        {kind === 'session' && session && session.completed_at !== null && (
          <>
            <button className="btn-block ok-btn" onClick={onDone}>
              Done
            </button>
            <button className="btn-block close-btn" onClick={handleDeleteSession} disabled={deleteSession.isPending}>
              Delete session
            </button>
          </>
        )}
      </div>
    </PendingSetsProvider>
    </EditorModeProvider>
  );
}
