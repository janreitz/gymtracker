import { Uuid } from '../types';
import { SessionSetupPanel } from './session/SessionSetupPanel';
import { TemplateContainerPanel } from './session/TemplateContainerPanel';
import { ExerciseLibraryPanel } from './exercise-library/ExerciseLibraryPanel';

export function Dashboard({
  onEditSession,
  onEditTemplate,
  onEditExercise,
}: {
  onEditSession: (session_id: Uuid) => void;
  onEditTemplate: (template_id: Uuid) => void;
  onEditExercise: (exercise_id: Uuid) => void;
}) {
  return (
    <div id="main-menu-div" className="column-layout" style={{ display: 'flex' }}>
      <SessionSetupPanel onSessionStarted={onEditSession} onEditSession={onEditSession} />
      <TemplateContainerPanel onEditTemplate={onEditTemplate} onSessionStarted={onEditSession} />
      <ExerciseLibraryPanel onEditExercise={onEditExercise} />
    </div>
  );
}
