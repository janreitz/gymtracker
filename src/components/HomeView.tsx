import * as React from 'react';
import { SessionTemplate, Uuid } from '../types';
import { useExercises, useSessions, useSessionTemplates, useStartSession } from '../api/hooks';
import { unique } from '../util';
import { ActivityDots } from './dashboard/ActivityDots';
import { ExerciseProgress } from './dashboard/ExerciseProgress';
import { WorkoutList } from './dashboard/WorkoutList';
import { useToast } from './Toast';

export function HomeView({ onOpen, onMore }: { onOpen: (session_id: Uuid) => void; onMore: () => void }) {
  const { data: sessions, isError, refetch } = useSessions();
  const { data: exercises } = useExercises();
  const { data: templates = [] } = useSessionTemplates();
  const startSession = useStartSession();
  const toast = useToast();
  const [choosing, setChoosing] = React.useState(false);

  const completed = React.useMemo(
    () => (sessions ?? []).filter((s) => s.completed_at !== null).sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at)),
    [sessions]
  );
  const active = sessions?.find((s) => s.completed_at === null);

  // The server can't store exercises on a template yet. Until it can, a
  // template brings the exercises of the last workout started from it.
  const start = async (template?: SessionTemplate) => {
    const before = template && completed.find((s) => s.template_id === template.id && s.exercises.length > 0);
    try {
      const session = await startSession.mutateAsync({
        template_id: template?.id ?? null,
        exercise_ids: unique(before?.exercises.map((le) => le.exercise_id) ?? []),
      });
      onOpen(session.id);
    } catch {
      toast.show({ text: 'Couldn’t start a workout, please try again' });
    }
  };

  return (
    <div className="screen">
      <main className="home">
        <div className="home-top">
          <div className="section-head">
            <h1>Training</h1>
            <button type="button" className="text-button" onClick={onMore}>
              More
            </button>
          </div>
          {!sessions && (
            <p className="hint">
              {isError ? 'Couldn’t load your workouts. ' : 'Loading…'}
              {isError && (
                <button type="button" className="text-button" onClick={() => refetch()}>
                  Try again
                </button>
              )}
            </p>
          )}
          {sessions && exercises && (
            <>
              <button type="button" className="btn btn-ink btn-start" disabled={startSession.isPending} onClick={() => (active ? onOpen(active.id) : start())}>
                {active ? 'Continue workout' : 'Start workout'}
              </button>
              {!active && templates.length > 0 && (
                <button type="button" className="text-button is-centred" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
                  From a template
                </button>
              )}
              {!active && choosing && (
                <div className="card template-choice">
                  {templates.map((t) => (
                    <button key={t.id} type="button" className="add-row" disabled={startSession.isPending} onClick={() => start(t)}>
                      <span className="cut">{t.name || 'Untitled'}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        {sessions && exercises && completed.length > 0 && (
          <>
            <ActivityDots sessions={completed} exercises={exercises} />
            <ExerciseProgress sessions={completed} exercises={exercises} />
            <WorkoutList sessions={completed} exercises={exercises} templates={templates} onOpen={onOpen} />
          </>
        )}
      </main>
    </div>
  );
}
