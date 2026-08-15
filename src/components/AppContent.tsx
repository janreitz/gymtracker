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

  const activeSession = sessions?.find((s) => s.completedAt === null);

  // Mirror the old app's behavior of dropping straight into the in-progress
  // session instead of the dashboard.
  React.useEffect(() => {
    if (route.type === 'dashboard' && activeSession) {
      setRoute({ type: 'session-editor', sessionId: activeSession.id });
    }
  }, [route.type, activeSession?.id]);

  if (route.type === 'session-editor') {
    return (
      <div className="container">
        {activeSession && activeSession.id === route.sessionId && <ActiveSessionHeader sessionId={route.sessionId} />}
        <MainEditor kind="session" id={route.sessionId} onDone={() => setRoute({ type: 'dashboard' })} />
      </div>
    );
  }

  if (route.type === 'template-editor') {
    return (
      <div className="container">
        <MainEditor kind="template" id={route.templateId} onDone={() => setRoute({ type: 'dashboard' })} />
      </div>
    );
  }

  if (route.type === 'exercise-editor') {
    return (
      <div className="container">
        <ExerciseDocumentEditor exerciseId={route.exerciseId} onDone={() => setRoute({ type: 'dashboard' })} />
      </div>
    );
  }

  return (
    <Dashboard
      onEditSession={(sessionId) => setRoute({ type: 'session-editor', sessionId })}
      onEditTemplate={(templateId) => setRoute({ type: 'template-editor', templateId })}
      onEditExercise={(exerciseId) => setRoute({ type: 'exercise-editor', exerciseId })}
    />
  );
}
