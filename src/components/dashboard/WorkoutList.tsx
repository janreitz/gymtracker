import * as React from 'react';
import { Exercise, SessionTemplate, Uuid, WorkoutSession } from '../../types';
import { age, formatMinutes, formatNumber } from '../../format';
import { unique } from '../../util';

const PAGE = 10;
// Longer than this and it was finished late or moved to another day.
const LONGEST_MS = 8 * 3_600_000;

function about(session: WorkoutSession, templates: SessionTemplate[]): string {
  const ms = Date.parse(session.completed_at ?? session.started_at) - Date.parse(session.started_at);
  const metres = session.exercises.flatMap((le) => le.sets).reduce((sum, s) => sum + (s.distance_meters ?? 0), 0);
  return [
    templates.find((t) => t.id === session.template_id)?.name,
    ms >= 60_000 && ms < LONGEST_MS && formatMinutes(ms),
    metres > 0 && `${formatNumber(metres / 1000)} km`,
  ]
    .filter(Boolean)
    .join(', ');
}

export function WorkoutList({
  sessions,
  exercises,
  templates,
  onOpen,
}: {
  sessions: WorkoutSession[];
  exercises: Exercise[];
  templates: SessionTemplate[];
  onOpen: (session_id: Uuid) => void;
}) {
  const [shown, setShown] = React.useState(PAGE);
  const nameOf = (id: Uuid) => exercises.find((e) => e.id === id)?.name ?? '…';

  return (
    <section>
      <h2>Workouts</h2>
      {sessions.slice(0, shown).map((s) => (
        <button key={s.id} type="button" className="workout-row" onClick={() => onOpen(s.id)}>
          <span className="workout-what">
            <span className="workout-title">{unique(s.exercises.map((le) => le.exercise_id)).map(nameOf).join(', ') || 'Nothing logged'}</span>
            <span className="workout-about">{about(s, templates)}</span>
          </span>
          <span className="aside">{age(s.started_at)}</span>
        </button>
      ))}
      {shown < sessions.length && (
        <button type="button" className="text-button" onClick={() => setShown(shown + 3 * PAGE)}>
          Show more
        </button>
      )}
    </section>
  );
}
