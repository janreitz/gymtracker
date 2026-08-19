import * as React from 'react';
import { WorkoutSession } from '../../types';
import { useExercises, useSessionTemplate } from '../../api/hooks';
import { formatDuration, formatExerciseSet } from '../../format';

export function ActiveSessionCard({ session, onContinue }: { session: WorkoutSession; onContinue: () => void }) {
  const { data: exercises } = useExercises();
  const { data: template } = useSessionTemplate(session.template_id ?? undefined);
  const [now, setNow] = React.useState(Date.now());

  React.useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const elapsedSeconds = Math.floor((now - new Date(session.started_at).getTime()) / 1000);

  return (
    <div className="panel">
      <div className="status-pill-row">
        <span className="status-pill">In progress</span>
        <span className="elapsed-time">{formatDuration(elapsedSeconds)}</span>
      </div>
      {template && <h3 className="panel-subtitle">{template.name}</h3>}
      {session.exercises.slice(0, 3).map((le) => {
        const exercise = exercises?.find((e) => e.id === le.exercise_id);
        const lastSet = le.sets[le.sets.length - 1];
        return (
          <div className="ex-row" key={le.id}>
            <span>{exercise?.name ?? '…'}</span>
            {lastSet && <span className="ex-detail">{`${le.sets.length} × ${formatExerciseSet(lastSet)}`}</span>}
          </div>
        );
      })}
      <button className="btn-block" onClick={onContinue}>
        Continue session &rarr;
      </button>
    </div>
  );
}
