import * as React from 'react';
import { age } from '../format';
import { Exercise, Uuid, WorkoutSession } from '../types';
import { Cross } from './icons';

const SHOWN = 8;

export function lastDone(sessions: WorkoutSession[]): Map<Uuid, string> {
  const last = new Map<Uuid, string>();
  for (const s of sessions) {
    for (const le of s.exercises) {
      const seen = last.get(le.exercise_id);
      if (le.sets.length > 0 && (!seen || Date.parse(seen) < Date.parse(s.started_at))) last.set(le.exercise_id, s.started_at);
    }
  }
  return last;
}

// The field isn't focused on its own: the keyboard would cover the list, and
// what's next is mostly something done recently.
export function AddExercise({
  exercises,
  sessions,
  here,
  busy,
  onPick,
  onCreate,
  onClose,
}: {
  exercises: Exercise[];
  sessions: WorkoutSession[];
  // Already in this workout: only listed when searched for.
  here: Uuid[];
  busy: boolean;
  onPick: (exercise_id: Uuid) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = React.useState('');
  const card = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.current?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  }, []);
  const last = React.useMemo(() => lastDone(sessions), [sessions]);
  const name = query.trim();
  const q = name.toLowerCase();
  const names = (e: Exercise) => [e.name, ...e.aliases].map((n) => n.toLowerCase());
  const matches = exercises
    .filter((e) => (q ? names(e).some((n) => n.includes(q)) : !here.includes(e.id)))
    .sort((a, b) => (last.get(b.id) ?? '').localeCompare(last.get(a.id) ?? '') || a.name.localeCompare(b.name));
  const known = exercises.some((e) => names(e).includes(q));

  return (
    <div className="card add-card" ref={card}>
      <div className="add-search">
        <input
          aria-label="Find or name an exercise"
          placeholder="Find or name an exercise"
          autoComplete="off"
          enterKeyHint="done"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <Cross />
        </button>
      </div>
      {matches.slice(0, SHOWN).map((e) => (
        <button key={e.id} type="button" className="add-row" disabled={busy} onClick={() => onPick(e.id)}>
          <span className="cut">{e.name}</span>
          {last.has(e.id) && <span className="aside">{age(last.get(e.id)!)}</span>}
        </button>
      ))}
      {name && !known && (
        <button type="button" className="add-row" disabled={busy} onClick={() => onCreate(name)}>
          <span className="cut">Add “{name}”</span>
        </button>
      )}
    </div>
  );
}
