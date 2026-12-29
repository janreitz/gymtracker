import * as React from 'react';
import { MoreRoute } from '../route';
import { useAuth } from '../auth/AuthContext';
import {
  useCreateSessionTemplate,
  useDeleteExercise,
  useDeleteSessionTemplate,
  useExercises,
  useLogout,
  useSessions,
  useSessionTemplates,
  useUpdateSessionTemplate,
} from '../api/hooks';
import { age } from '../format';
import { SessionTemplate } from '../types';
import { lastDone } from '../workout/AddExercise';
import { Back, Plus } from '../workout/icons';
import { SwipeRow } from '../workout/SwipeRow';
import { CollaboratorsPanel } from './collaborators/CollaboratorsPanel';
import { ExerciseDocumentEditor } from './exercise-library/ExerciseDocumentEditor';
import { ImportBackupControl } from './more/ImportBackupControl';
import { ImportCardioActivityControl } from './more/ImportCardioActivityControl';
import { useToast } from './Toast';

function Page({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className="screen">
      <header className="workout-header is-past">
        <div className="workout-bar">
          <button type="button" className="icon-button" aria-label="Back" onClick={onBack}>
            <Back />
          </button>
          <h1 className="cut">{title}</h1>
        </div>
      </header>
      <main className="more">{children}</main>
    </div>
  );
}

function TemplatePage({ template, onBack }: { template: SessionTemplate; onBack: () => void }) {
  const updateTemplate = useUpdateSessionTemplate();
  return (
    <Page title="Template" onBack={onBack}>
      <section>
        <input
          className="line-input is-title"
          aria-label="Name"
          placeholder="Name"
          autoComplete="off"
          enterKeyHint="done"
          autoFocus={template.name === ''}
          defaultValue={template.name}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== template.name) updateTemplate.mutate({ id: template.id, patch: { name } });
          }}
        />
        <p className="hint">A workout started from it begins with the exercises you did the last time you used it.</p>
        <CollaboratorsPanel resource={{ type: 'template', id: template.id }} />
      </section>
    </Page>
  );
}

// Templates, the exercise library, imports and the account.
export function MoreView({ onBack }: { onBack: () => void }) {
  const { user } = useAuth();
  const { data: exercises = [] } = useExercises();
  const { data: sessions = [] } = useSessions();
  const { data: templates = [] } = useSessionTemplates();
  const createTemplate = useCreateSessionTemplate();
  const deleteTemplate = useDeleteSessionTemplate();
  const deleteExercise = useDeleteExercise();
  const logout = useLogout();
  const toast = useToast();
  const [route, setRoute] = React.useState<MoreRoute>({ type: 'more' });
  const [leaving, setLeaving] = React.useState<string[]>([]);
  const scroll = React.useRef(0);
  const last = React.useMemo(() => lastDone(sessions), [sessions]);

  React.useLayoutEffect(() => {
    window.scrollTo(0, route.type === 'more' ? scroll.current : 0);
  }, [route]);
  const open = (next: MoreRoute) => {
    scroll.current = window.scrollY;
    setRoute(next);
  };
  const back = () => setRoute({ type: 'more' });

  if (!user) return null;

  if (route.type === 'template') {
    const template = templates.find((t) => t.id === route.template_id);
    if (template) return <TemplatePage template={template} onBack={back} />;
  }
  if (route.type === 'exercise') {
    return (
      <Page title="Exercise" onBack={back}>
        <ExerciseDocumentEditor exercise_id={route.exercise_id} onDone={back} />
      </Page>
    );
  }

  const remove = (id: string, text: string, commit: () => void) => {
    setLeaving((all) => [...all, id]);
    toast.show({ text, undo: () => setLeaving((all) => all.filter((x) => x !== id)), commit });
  };
  // Only what no workout refers to can go; the server refuses the rest.
  const usedTemplates = new Set(sessions.map((s) => s.template_id));
  const usedExercises = new Set(sessions.flatMap((s) => s.exercises.map((le) => le.exercise_id)));

  return (
    <Page title="More" onBack={onBack}>
      <section>
        <h2>Templates</h2>
        {templates
          .filter((t) => !leaving.includes(t.id))
          .map((t) => (
            <SwipeRow
              key={t.id}
              label="Remove"
              className="list-line"
              onTap={() => open({ type: 'template', template_id: t.id })}
              onRemove={usedTemplates.has(t.id) ? undefined : () => remove(t.id, 'Template removed', () => deleteTemplate.mutate(t.id))}
            >
              <span className="cut">{t.name || 'Untitled'}</span>
            </SwipeRow>
          ))}
        <button
          type="button"
          className="add-set"
          disabled={createTemplate.isPending}
          onClick={async () => open({ type: 'template', template_id: (await createTemplate.mutateAsync({ name: '' })).id })}
        >
          <Plus />
          New template
        </button>
      </section>

      <section>
        <h2>Exercises</h2>
        {[...exercises]
          .filter((e) => !leaving.includes(e.id))
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((e) => (
            <SwipeRow
              key={e.id}
              label="Remove"
              className="list-line"
              onTap={() => open({ type: 'exercise', exercise_id: e.id })}
              onRemove={usedExercises.has(e.id) ? undefined : () => remove(e.id, `${e.name} removed`, () => deleteExercise.mutate(e.id))}
            >
              <span className="cut">{e.name}</span>
              <span className="aside">{last.has(e.id) && age(last.get(e.id)!)}</span>
            </SwipeRow>
          ))}
      </section>

      <ImportCardioActivityControl />
      <ImportBackupControl />

      <section>
        <h2>Account</h2>
        <p>Signed in as {user.display_name}</p>
        <button type="button" className="btn" onClick={() => logout.mutate()}>
          Log out
        </button>
      </section>
    </Page>
  );
}
