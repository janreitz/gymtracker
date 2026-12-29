import * as React from 'react';
import { ExerciseSet, Uuid, WorkoutSession } from '../types';
import { PlannedSet } from './sets';

type Plans = Record<Uuid, PlannedSet[]>;

// What's left to do in the workout in progress, per logged exercise. Kept on
// the device so that numbers already dialled in, extra sets and removed ones
// survive the phone reloading the page between two sets.
const KEY = 'gymtracker-plan';

const sameTime = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && Date.parse(a) === Date.parse(b);

// Once a set with this exact time is in the workout, it's done. If saving
// fails that set disappears again, and the planned one is back by itself.
export const isLogged = (planned: PlannedSet, sets: ExerciseSet[]) => sets.some((s) => sameTime(s.logged_at, planned.sentAt));

function read(session_id: Uuid): Plans {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { session_id: Uuid; plans: Plans } | null;
    return stored?.session_id === session_id ? stored.plans : {};
  } catch {
    return {};
  }
}

export function usePlans(session: WorkoutSession) {
  const live = session.completed_at === null;
  const [plans, setPlans] = React.useState<Plans>(() => (live ? read(session.id) : {}));

  React.useEffect(() => {
    if (!live) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ session_id: session.id, plans }));
    } catch {
      // Storage full or off: the plan then only lasts until the page reloads.
    }
  }, [live, plans, session.id]);

  // `start` is the plan as derived from last time, used until the first change.
  const editPlan = React.useCallback(
    (id: Uuid, start: PlannedSet[], edit: (plan: PlannedSet[]) => PlannedSet[]) =>
      setPlans((prev) => ({ ...prev, [id]: edit(prev[id] ?? start) })),
    []
  );
  return { plans, editPlan };
}
