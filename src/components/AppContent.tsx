import * as React from 'react';
import { MainRoute } from '../route';
import { Uuid } from '../types';
import { Dashboard } from './Dashboard';
import { MainEditor } from '../editor/MainEditor';
import { ExerciseDocumentEditor } from './exercise-library/ExerciseDocumentEditor';

// The 'dashboard' AppView's own sub-routing (template/exercise drill-downs).
// Session editing used to live here too, but that's now the 'live' AppView's
// job (see LiveView.tsx) - this component no longer needs to know about
// active sessions at all.
export function AppContent({ onGoLive }: { onGoLive: (session_id: Uuid) => void }) {
  const [route, setRoute] = React.useState<MainRoute>({ type: 'dashboard' });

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
      onEditTemplate={(template_id) => setRoute({ type: 'template-editor', template_id })}
      onEditExercise={(exercise_id) => setRoute({ type: 'exercise-editor', exercise_id })}
      onGoLive={onGoLive}
    />
  );
}
