import { WorkoutSession } from '../../types';
import { useDeleteSession } from '../../api/hooks';
import { SessionInfo } from './SessionInfo';
import { ExerciseDetails } from './ExerciseDetails';
import { CollaboratorsPanel } from '../collaborators/CollaboratorsPanel';

export function SessionListElement({ session, onEdit }: { session: WorkoutSession; onEdit: () => void }) {
  const deleteSession = useDeleteSession();

  return (
    <div className="list-item list-item--compact">
      <div className="item-header-wrapper">
        <div className="item-header">
          <SessionInfo session={session} />
        </div>
      </div>

      <div className="compact-button-row">
        <button className="compact-btn btn-colors-subtle" title="Edit" onClick={onEdit}>
          ✏️
        </button>
        <button
          className="compact-btn close-btn"
          title="Remove session"
          onClick={() => deleteSession.mutate(session.id)}
        >
          ✘
        </button>
      </div>

      <ExerciseDetails exercises={session.exercises} kind="session" session={session} />
      <CollaboratorsPanel resource={{ type: 'session', id: session.id }} />
    </div>
  );
}
