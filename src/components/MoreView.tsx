import * as React from 'react';
import { MoreRoute } from '../route';
import { Uuid } from '../types';
import { useAuth } from '../auth/AuthContext';
import { useLogout } from '../api/hooks';
import { MainEditor } from '../editor/MainEditor';
import { ExerciseDocumentEditor } from './exercise-library/ExerciseDocumentEditor';
import { TemplateContainerPanel } from './session/TemplateContainerPanel';
import { ExerciseLibraryPanel } from './exercise-library/ExerciseLibraryPanel';
import { ImportBackupControl } from './more/ImportBackupControl';
import { ImportCardioActivityControl } from './more/ImportCardioActivityControl';

// Session history, templates, and the exercise library live here now that
// Dashboard is trimmed to a high-level summary (see route.ts's MoreRoute
// comment and the "restyle Dashboard" task this replaced).
export function MoreView({ onGoLive }: { onGoLive: (session_id: Uuid) => void }) {
  const { user } = useAuth();
  const logout = useLogout();
  const [route, setRoute] = React.useState<MoreRoute>({ type: 'more' });
  if (!user) return null;

  if (route.type === 'template-editor') {
    return (
      <div className="container">
        <MainEditor kind="template" id={route.template_id} onDone={() => setRoute({ type: 'more' })} />
      </div>
    );
  }

  if (route.type === 'exercise-editor') {
    return (
      <div className="container">
        <ExerciseDocumentEditor exercise_id={route.exercise_id} onDone={() => setRoute({ type: 'more' })} />
      </div>
    );
  }

  return (
    <div className="column-layout">
      <TemplateContainerPanel
        onEditTemplate={(template_id) => setRoute({ type: 'template-editor', template_id })}
        onSessionStarted={onGoLive}
      />
      <ExerciseLibraryPanel onEditExercise={(exercise_id) => setRoute({ type: 'exercise-editor', exercise_id })} />

      <div className="container">
        <h3 className="container-header">Account</h3>
        <p className="user-info-text">
          Signed in as <span className="user-name">{user.display_name}</span>
        </p>
        <button className="close-btn" onClick={() => logout.mutate()}>
          Logout
        </button>
      </div>

      <ImportCardioActivityControl />
      <ImportBackupControl />
    </div>
  );
}
