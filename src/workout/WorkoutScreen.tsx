import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  dropSession,
  isUnsaved,
  patchSession,
  patchSets,
  putSession,
  useAddLoggedExercise,
  useCompleteSession,
  useCreateExercise,
  useDeleteSession,
  useDeleteSet,
  useExercises,
  useLogSet,
  useRemoveLoggedExercise,
  useSession,
  useSessions,
  useUpdateExercise,
  useUpdateSet,
} from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { useToast } from '../components/Toast';
import { age } from '../format';
import { Exercise, ExerciseSet, LoggedExercise, User, Uuid, WorkoutSession } from '../types';
import { AddExercise } from './AddExercise';
import { LiveHeader, PastHeader } from './WorkoutHeader';
import { WorkoutDetails } from './WorkoutDetails';
import { Plus, Tick } from './icons';
import { SetCard } from './SetCard';
import { SwipeRow } from './SwipeRow';
import { Draft, History, PlannedSet, describe, describeShort, e1rm, exerciseHistory, fieldsFor, isBy, isEmpty, planFromHistory, sameDraft, toDraft, toInput } from './sets';
import { isLogged, usePlans } from './usePlans';

// The workout in progress, or a finished one opened from Home to look at or
// correct.
export function WorkoutScreen({ session_id, onExit }: { session_id: Uuid; onExit: () => void }) {
  const { user } = useAuth();
  const { data: sessions } = useSessions();
  const { data: exercises } = useExercises();
  const { data: session } = useSession(session_id);
  if (!user || !sessions || !exercises || !session) return null;
  return <Workout key={session.id} me={user} sessions={sessions} exercises={exercises} session={session} onExit={onExit} />;
}

interface Entry {
  le: LoggedExercise;
  exercise: Exercise | undefined;
  history: History;
  plan: PlannedSet[];
  // The plan as it stands before anything about it was changed.
  start: PlannedSet[];
  bestSet: ExerciseSet | undefined;
}

const putBack = <T,>(list: T[], index: number, item: T) => [...list.slice(0, index), item, ...list.slice(index)];

function Workout({
  me,
  session,
  sessions,
  exercises,
  onExit,
}: {
  me: User;
  session: WorkoutSession;
  sessions: WorkoutSession[];
  exercises: Exercise[];
  onExit: () => void;
}) {
  const live = session.completed_at === null;
  const queryClient = useQueryClient();
  const toast = useToast();
  const { plans, editPlan } = usePlans(session);
  const logSet = useLogSet(session.id);
  const updateSet = useUpdateSet(session.id);
  const deleteSet = useDeleteSet(session.id);
  const addLoggedExercise = useAddLoggedExercise(session.id);
  const removeLoggedExercise = useRemoveLoggedExercise(session.id);
  const createExercise = useCreateExercise();
  const updateExercise = useUpdateExercise();
  const completeSession = useCompleteSession(session.id);
  const deleteSession = useDeleteSession();

  const entries: Entry[] = React.useMemo(
    () =>
      session.exercises.map((le) => {
        const history = exerciseHistory(sessions, le.exercise_id, session, me.id);
        const mine = le.sets.filter((s) => isBy(s, me.id));
        const start = live || le.sets.length === 0 ? planFromHistory(history, le, mine.length) : [];
        const top = mine.reduce<ExerciseSet | undefined>((best, s) => (e1rm(s) > (best ? e1rm(best) : (history.best ?? Infinity)) ? s : best), undefined);
        return {
          le,
          exercise: exercises.find((e) => e.id === le.exercise_id),
          history,
          start,
          plan: (plans[le.id] ?? start).filter((p) => !isLogged(p, le.sets)),
          bestSet: top,
        };
      }),
    [session, sessions, exercises, plans, live, me.id]
  );

  // One exercise is open, and at most one of its sets is being worked on.
  const [open, setOpen] = React.useState<Uuid | null>(() => (live ? (entries.find((e) => e.plan.length > 0)?.le.id ?? null) : null));
  const [current, setCurrent] = React.useState<string | null>(() => entries.find((e) => e.le.id === open)?.plan[0]?.id ?? null);
  const [adding, setAdding] = React.useState(live && entries.length === 0);

  const show = (entry: Entry | undefined) => {
    setOpen(entry?.le.id ?? null);
    setCurrent(entry?.plan[0]?.id ?? null);
  };

  // Opening one thing folds away another, often further up. What was tapped
  // stays where it is instead of jumping away from under the finger.
  const list = React.useRef<HTMLElement>(null);
  const tapped = React.useRef<{ id: string; top: number } | null>(null);
  const tap = (id: string, change: () => void) => {
    const row = document.getElementById(id);
    if (row) tapped.current = { id, top: row.getBoundingClientRect().top };
    change();
  };
  React.useLayoutEffect(() => {
    const was = tapped.current;
    tapped.current = null;
    const now = was && document.getElementById(was.id);
    if (!now) return;
    window.scrollBy({ top: now.getBoundingClientRect().top - was.top, behavior: 'instant' });
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Near the top of the page there's nothing left to scroll: glide there.
    const off = was.top - now.getBoundingClientRect().top;
    if (smooth && Math.abs(off) > 1) list.current?.animate([{ transform: `translateY(${off}px)` }, { transform: 'none' }], { duration: 220, easing: 'ease-out' });
    now.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
  });

  // An exercise opens on its list of sets, and a set only when it's tapped.
  const openExercise = ({ le }: Entry) =>
    tap(le.id, () => {
      setOpen(le.id);
      setCurrent(null);
    });
  const openSet = (id: string) => tap(id, () => setCurrent(id));

  const patch = (change: (s: WorkoutSession) => WorkoutSession) => patchSession(queryClient, session.id, change);

  // Sets added to a finished workout belong to that day, not to now. A
  // second apart, because the time is also what tells them apart.
  const logTime = () => {
    if (live) return new Date().toISOString();
    const times = session.exercises.flatMap((le) => le.sets.map((s) => Date.parse(s.logged_at ?? '') || 0));
    return new Date(Math.max(Date.parse(session.completed_at!), ...times) + 1000).toISOString();
  };

  const log = (entry: Entry, planned: PlannedSet, draft: Draft, performed_by: Uuid | undefined) => {
    const { le, exercise, plan, start } = entry;
    const sentAt = logTime();
    editPlan(le.id, start, (all) => all.map((p) => (p.id === planned.id ? { ...p, draft, sentAt } : p)));
    logSet
      .mutateAsync({ logged_exercise_id: le.id, key: planned.id, input: { ...toInput(draft), logged_at: sentAt, performed_by } })
      .then(() => editPlan(le.id, start, (all) => all.filter((p) => p.id !== planned.id)))
      .catch(() => toast.show({ text: `${exercise?.name ?? 'Set'}: not saved, please log it again` }));

    // The first set settles what kind of exercise a new one is.
    if (exercise?.kind === 'mixed') {
      const kind = draft.distance ? 'cardio' : draft.weight || draft.reps ? 'strength' : null;
      if (kind) updateExercise.mutate({ id: exercise.id, patch: { kind } });
    }

    const at = plan.indexOf(planned);
    const next = plan[at + 1] ?? plan.find((p) => p !== planned);
    if (next) return setCurrent(next.id);
    // The first time there's no telling how many sets it'll be: stay here.
    if (!entry.history.lastAt) return setCurrent(null);
    const i = entries.indexOf(entry);
    show([...entries.slice(i + 1), ...entries.slice(0, i)].find((e) => e.plan.length > 0));
  };

  const saveLogged = (set: ExerciseSet, draft: Draft, performed_by: Uuid | undefined) => {
    if (isEmpty(draft) || (sameDraft(draft, toDraft(set)) && performed_by === set.performed_by)) return;
    updateSet.mutate(
      { set, patch: { ...toInput(draft, set), performed_by } },
      { onError: () => toast.show({ text: 'That change wasn’t saved' }) }
    );
  };

  const keepNumbers = ({ le, start }: Entry, planned: PlannedSet, draft: Draft) => {
    if (sameDraft(draft, planned.draft)) return;
    editPlan(le.id, start, (all) => all.map((p) => (p.id === planned.id ? { ...p, draft } : p)));
  };

  const removePlanned = ({ le, start, plan }: Entry, planned: PlannedSet) => {
    const index = plan.indexOf(planned);
    editPlan(le.id, start, (all) => all.filter((p) => p.id !== planned.id));
    if (current === planned.id) setCurrent((plan[index + 1] ?? plan[index - 1])?.id ?? null);
    toast.show({ text: 'Set removed', undo: () => editPlan(le.id, start, (all) => putBack(all, index, planned)) });
  };

  const removeLogged = ({ le, start }: Entry, set: ExerciseSet) => {
    const index = le.sets.indexOf(set);
    // Fixes the plan as it is now, so that the set doesn't turn up there.
    editPlan(le.id, start, (all) => all.filter((p) => !isLogged(p, [set])));
    patch((s) => patchSets(s, le.id, (all) => all.filter((x) => x.id !== set.id)));
    if (current === set.id) setCurrent(null);
    toast.show({
      text: 'Set deleted',
      undo: () => patch((s) => patchSets(s, le.id, (all) => putBack(all, index, set))),
      commit: () => deleteSet.mutate(set),
    });
  };

  const removeExercise = ({ le, exercise }: Entry) => {
    const index = session.exercises.indexOf(le);
    patch((s) => ({ ...s, exercises: s.exercises.filter((x) => x.id !== le.id) }));
    if (open === le.id) show(undefined);
    toast.show({
      text: `${exercise?.name ?? 'Exercise'} removed`,
      undo: () => patch((s) => ({ ...s, exercises: putBack(s.exercises, index, le) })),
      commit: () => removeLoggedExercise.mutate(le.id),
    });
  };

  const addSet = ({ le, start, plan, history }: Entry) => {
    const before = plan[plan.length - 1]?.draft ?? toDraft(le.sets[le.sets.length - 1]);
    const planned = { id: `${le.id}-${Date.now()}`, draft: { ...before, note: history.carryNotes ? before.note : '' } };
    editPlan(le.id, start, (all) => [...all, planned]);
    if (!plan.some((p) => p.id === current)) setCurrent(planned.id);
  };

  const pick = async (exercise_id: Uuid) => {
    const here = entries.find((e) => e.le.exercise_id === exercise_id);
    if (here) {
      setAdding(false);
      setOpen(here.le.id);
      if (here.plan.length > 0) setCurrent(here.plan[0].id);
      else addSet(here);
      return;
    }
    try {
      const le = await addLoggedExercise.mutateAsync(exercise_id);
      setAdding(false);
      setOpen(le.id);
      setCurrent(planFromHistory(exerciseHistory(sessions, exercise_id, session, me.id), le, 0)[0].id);
    } catch {
      toast.show({ text: 'Couldn’t add that, please try again' });
    }
  };

  const create = async (name: string) => {
    try {
      const exercise = await createExercise.mutateAsync({ name, aliases: [], notes: '', tags: [] });
      await pick(exercise.id);
    } catch {
      toast.show({ text: 'Couldn’t add that, please try again' });
    }
  };

  const finish = async () => {
    toast.flush();
    try {
      await completeSession.mutateAsync();
      onExit();
    } catch {
      toast.show({ text: 'Couldn’t finish the workout, please try again' });
    }
  };

  const deleteWorkout = () => {
    dropSession(queryClient, session.id);
    onExit();
    toast.show({ text: 'Workout deleted', undo: () => putSession(queryClient, session), commit: () => deleteSession.mutate(session.id) });
  };

  const performers = [{ id: me.id, name: me.display_name }, ...session.collaborators.map((c) => ({ id: c.user_id, name: c.display_name }))];
  const nameOf = (id: Uuid | undefined) => (performers.length > 1 && id !== me.id ? performers.find((p) => p.id === id)?.name : undefined);
  const logged = entries.reduce((n, e) => n + e.le.sets.length, 0);
  const total = entries.reduce((n, e) => n + e.le.sets.length + e.plan.length, 0);

  return (
    <div className="screen">
      {live ? (
        <LiveHeader session={session} progress={total ? logged / total : 0} finishing={completeSession.isPending} onFinish={finish} />
      ) : (
        <PastHeader session={session} onBack={onExit} />
      )}

      <main ref={list}>
        {entries.map((entry) => {
          const { le, exercise, history, plan, bestSet } = entry;
          const name = exercise?.name ?? '…';
          const finished = live && le.sets.length > 0 && plan.length === 0;

          if (open !== le.id) {
            return (
              <SwipeRow key={le.id} id={le.id} label="Remove" className="exercise-line" expanded={false} onTap={() => openExercise(entry)} onRemove={() => removeExercise(entry)}>
                <span className={`exercise-name${finished ? ' is-done' : ''}`}>{name}</span>
                <span className="aside">{finished ? <Tick label="Done" /> : live && history.lastAt ? age(history.lastAt) : null}</span>
                <span className="exercise-sets">
                  <span>
                    {[...le.sets.map(toDraft), ...plan.map((p) => p.draft)].filter((d) => !isEmpty(d)).map((d, i) => (
                      <span key={i}>{describeShort(d, history.carryNotes)}</span>
                    ))}
                  </span>
                  {bestSet && <span className="best">best yet</span>}
                </span>
              </SwipeRow>
            );
          }

          const fields = fieldsFor(exercise, history, le.sets);
          const last = history.lastAt ? `${age(history.lastAt)} ago` : 'first time';
          return (
            <section key={le.id} id={le.id} className="exercise-open" aria-label={name}>
              <button type="button" className="exercise-head" aria-expanded="true" onClick={() => show(undefined)}>
                <h2>{name}</h2>
                {live && <span className="aside">{last}</span>}
              </button>

              {le.sets.map((set) =>
                current === set.id ? (
                  <SetCard
                    key={set.id}
                    id={set.id}
                    initial={toDraft(set)}
                    logged
                    fields={fields}
                    history={history}
                    performers={performers}
                    performed_by={set.performed_by}
                    onDone={(draft, by) => {
                      saveLogged(set, draft, by);
                      setCurrent(null);
                    }}
                    onCancel={() => setCurrent(null)}
                    onDelete={() => removeLogged(entry, set)}
                  />
                ) : (
                  <SwipeRow
                    key={set.id}
                    id={set.id}
                    label="Delete"
                    className="set-line"
                    onTap={() => !isUnsaved(set) && openSet(set.id)}
                    onRemove={isUnsaved(set) ? undefined : () => removeLogged(entry, set)}
                  >
                    <span className={`set-tick${isUnsaved(set) ? ' is-saving' : ''}`}>
                      <Tick label={isUnsaved(set) ? 'Saving' : 'Logged'} />
                    </span>
                    <span className="set-text">{describe(toDraft(set))}</span>
                    <span className="aside cut">{[nameOf(set.performed_by), set.notes].filter(Boolean).join(', ')}</span>
                    {set === bestSet && <span className="best">best yet</span>}
                  </SwipeRow>
                )
              )}

              {plan.map((planned) =>
                current === planned.id ? (
                  <SetCard
                    key={planned.id}
                    id={planned.id}
                    initial={planned.draft}
                    last={planned.last}
                    logged={false}
                    fields={fields}
                    history={history}
                    performers={performers}
                    performed_by={me.id}
                    onDone={(draft, by) => log(entry, planned, draft, by)}
                    onLeave={(draft) => keepNumbers(entry, planned, draft)}
                    onCancel={() => setCurrent(null)}
                    onDelete={() => removePlanned(entry, planned)}
                  />
                ) : (
                  <SwipeRow key={planned.id} id={planned.id} label="Remove" className="set-line is-planned" onTap={() => openSet(planned.id)} onRemove={() => removePlanned(entry, planned)}>
                    <span className="set-tick" />
                    <span className="set-text">{describe(planned.draft)}</span>
                    <span className="aside cut">{planned.draft.note}</span>
                  </SwipeRow>
                )
              )}

              <button type="button" className="add-set" onClick={() => addSet(entry)}>
                <Plus />
                Add set
              </button>
            </section>
          );
        })}

        {adding ? (
          <AddExercise
            exercises={exercises}
            sessions={sessions}
            here={session.exercises.map((le) => le.exercise_id)}
            busy={addLoggedExercise.isPending || createExercise.isPending}
            onPick={pick}
            onCreate={create}
            onClose={() => setAdding(false)}
          />
        ) : (
          <button type="button" className="add-exercise" onClick={() => setAdding(true)}>
            <Plus />
            Add exercise
          </button>
        )}

        <WorkoutDetails session={session} onDelete={live ? undefined : deleteWorkout} />
      </main>
    </div>
  );
}
