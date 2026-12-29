import { useUpdateSession } from '../api/hooks';
import { CollaboratorsPanel } from '../components/collaborators/CollaboratorsPanel';
import { HrChart } from '../components/session/HrChart';
import { WorkoutSession } from '../types';

function toInputValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// How to log something that happened earlier: start a workout, fill it in,
// move it to the right day. The server moves completed_at and every logged
// set by the same amount, so the gaps between them stay as they were.
function StartTime({ session }: { session: WorkoutSession }) {
  const updateSession = useUpdateSession();
  const started = new Date(session.started_at);
  const today = started.toDateString() === new Date().toDateString();
  const time = started.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  return (
    <label className="detail-row">
      <span>Started</span>
      <span className="aside">{today ? time : `${started.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`}</span>
      {/* Lies on top of the row, so that a tap opens the phone's own picker.
          Saved when it closes: it reports every wheel that turns. */}
      <input
        key={session.started_at}
        type="datetime-local"
        aria-label="Start of the workout"
        defaultValue={toInputValue(session.started_at)}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            // Already open, or not allowed here: the field still works.
          }
        }}
        onBlur={(e) => {
          const value = e.target.value;
          if (value && value !== toInputValue(session.started_at)) {
            updateSession.mutate({ id: session.id, patch: { started_at: new Date(value).toISOString() } });
          }
        }}
      />
    </label>
  );
}

// What's rarely needed, below the exercises.
export function WorkoutDetails({ session, onDelete }: { session: WorkoutSession; onDelete?: () => void }) {
  return (
    <section className="details">
      {session.completed_at !== null && session.avg_heart_rate_bpm !== undefined && (
        <div className="hr-review">
          <h2>Heart rate</h2>
          <p className="aside">
            {session.avg_heart_rate_bpm} bpm on average, {session.max_heart_rate_bpm} at most
          </p>
          <HrChart session={session} />
        </div>
      )}
      <StartTime session={session} />
      <CollaboratorsPanel resource={{ type: 'session', id: session.id }} />
      {onDelete && (
        <button type="button" className="detail-row" onClick={onDelete}>
          Delete workout
        </button>
      )}
    </section>
  );
}
