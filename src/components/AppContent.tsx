import * as React from 'react';
import { MainRoute } from '../route';
import { useSessions } from '../api/hooks';
import { Dashboard } from './Dashboard';
import { MainEditor } from '../editor/MainEditor';
import { ActiveSessionHeader } from '../editor/ActiveSessionHeader';
import { ExerciseDocumentEditor } from './exercise-library/ExerciseDocumentEditor';

// Replaces the old AppContent's routing through GymLog.activeSessionUrl /
// editingDocUrl / editingExerciseName - that was CRDT state living in a
// synced document; it's local UI state now (see route.ts).
export function AppContent() {
  const { data: sessions } = useSessions();
  const [route, setRoute] = React.useState<MainRoute>({ type: 'dashboard' });

  const activeSession = sessions?.find((s) => s.completed_at === null);

  // Mirror the old app's behavior of dropping straight into the in-progress
  // session instead of the dashboard.
  React.useEffect(() => {
    if (route.type === 'dashboard' && activeSession) {
      setRoute({ type: 'session-editor', session_id: activeSession.id });
    }
  }, [route.type, activeSession?.id]);

  if (route.type === 'session-editor') {
    return (
      <div className="container">
        {activeSession && activeSession.id === route.session_id && <ActiveSessionHeader session_id={route.session_id} />}
        <MainEditor kind="session" id={route.session_id} onDone={() => setRoute({ type: 'dashboard' })} />
      </div>
    );
  }

  if (route.type === 'template-editor') {
    return (
      <div className="container">
        <MainEditor kind="template" id={route.template_id} onDone={() => setRoute({ type: 'dashboard' })} />
      </div>
    );
  }

  if (route.type === 'exercise-editor') {
    return (
      <div className="container">
        <ExerciseDocumentEditor exercise_id={route.exercise_id} onDone={() => setRoute({ type: 'dashboard' })} />
      </div>
    );
  }

  return (
    <Dashboard
      onEditSession={(session_id) => setRoute({ type: 'session-editor', session_id })}
      onEditTemplate={(template_id) => setRoute({ type: 'template-editor', template_id })}
      onEditExercise={(exercise_id) => setRoute({ type: 'exercise-editor', exercise_id })}
    />
  );
}
