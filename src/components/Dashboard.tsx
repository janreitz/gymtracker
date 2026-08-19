import { Uuid } from '../types';
import { SessionSetupPanel } from './session/SessionSetupPanel';
import { TemplateContainerPanel } from './session/TemplateContainerPanel';
import { ExerciseLibraryPanel } from './exercise-library/ExerciseLibraryPanel';

export function Dashboard({
  onEditTemplate,
  onEditExercise,
  onGoLive,
}: {
  onEditTemplate: (template_id: Uuid) => void;
  onEditExercise: (exercise_id: Uuid) => void;
  onGoLive: (session_id: Uuid) => void;
}) {
  return (
    <div id="main-menu-div" className="column-layout" style={{ display: 'flex' }}>
      <SessionSetupPanel onSessionStarted={onGoLive} onEditSession={onGoLive} />
      <TemplateContainerPanel onEditTemplate={onEditTemplate} onSessionStarted={onGoLive} />
      <ExerciseLibraryPanel onEditExercise={onEditExercise} />
    </div>
  );
}
