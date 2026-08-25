import * as React from 'react';
import { CollaboratorResource, SessionTemplate, Uuid, WorkoutSession } from '../types';
import {
  useAddLoggedExercise,
  useAddSet,
  useCompleteSession,
  useCreateExercise,
  useExercises,
  useSession,
  useSessionTemplate,
  useSessions,
  useUpdateSessionTemplate,
} from '../api/hooks';
import { EditorModeProvider } from './EditorModeContext';
import { ExerciseEditor } from './ExerciseEditor';
import { ExerciseNameInput } from '../components/exercise-library/ExerciseNameInput';
import { getOrCreateExerciseId } from '../components/exercise-library/exerciseHelpers';
import { findMostRecentSets } from './prefill';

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
  const completeSession = useCompleteSession();
  const exerciseNameRef = React.useRef<HTMLInputElement>(null);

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
      for (const input of priorSets) {
        await addSet.mutateAsync({ logged_exercise_id: loggedExercise.id, input });
      }
    } else {
      await addSet.mutateAsync({ logged_exercise_id: loggedExercise.id, input: {} });
    }
  };

  const handleDone = async () => {
    if (kind === 'session' && session && session.completed_at === null) {
      await completeSession.mutateAsync(id);
    }
    onDone();
  };

  return (
    <EditorModeProvider value={kind}>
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

        <button className="btn-block ok-btn" onClick={handleDone}>
          Done
        </button>
      </div>
    </EditorModeProvider>
  );
}
