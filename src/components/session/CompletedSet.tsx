import { ExerciseSet, WorkoutSession } from '../../types';
import { useAuth } from '../../auth/AuthContext';
import { formatExerciseSet } from '../../format';
import { participantName } from './participants';

export function CompletedSet({ set, session }: { set: ExerciseSet; session: WorkoutSession }) {
  const { user } = useAuth();
  const setInfo = formatExerciseSet(set);
  const performedByName = participantName(session, set.performedBy, user);
  const loggedByName = set.loggedBy ? participantName(session, set.loggedBy, user) : performedByName;

  const performedInfo = performedByName !== loggedByName ? ` (logged by ${loggedByName})` : '';
  const loggedTime = set.loggedAt ? new Date(set.loggedAt).toLocaleTimeString() : '';

  return (
    <div className="set-summary set-summary--completed">
      <span className="set-summary-text set-summary-text--completed">
        {setInfo}
        {performedInfo}
      </span>
      <div className="set-meta-info">
        {performedByName} @ {loggedTime}
      </div>
      {set.notes?.trim() && <div className="set-notes-preview">{set.notes}</div>}
    </div>
  );
}
