import * as React from 'react';
import { SessionKind, Uuid } from '../../types';
import { useCreateSession, useSessionTemplates } from '../../api/hooks';

// Dashboard is the one place a session gets started - Live only ever shows
// an already-in-progress session (see LiveView.tsx). Blank is the primary
// action; templates sit behind a details/summary reveal rather than a
// second equally-weighted button, since blank is the common case. The
// kind toggle only applies to the blank-start path - a template-started
// session inherits its template's kind server-side (see create_session in
// main.rs), so there's nothing to pick there.
export function StartSessionControl({ onGoLive }: { onGoLive: (session_id: Uuid) => void }) {
  const { data: templates } = useSessionTemplates();
  const createSession = useCreateSession();
  const [kind, setKind] = React.useState<SessionKind>('strength');

  const start = async (template_id?: Uuid) => {
    const session = await createSession.mutateAsync({ template_id: template_id ?? null, kind: template_id ? undefined : kind });
    onGoLive(session.id);
  };

  return (
    <div className="panel start-cta">
      <p className="start-cta-label">Start a session</p>
      <div className="kind-toggle">
        <button
          type="button"
          className={`kind-toggle-btn kind-toggle-btn--strength${kind === 'strength' ? ' kind-toggle-btn--active' : ''}`}
          onClick={() => setKind('strength')}
        >
          Strength
        </button>
        <button
          type="button"
          className={`kind-toggle-btn kind-toggle-btn--cardio${kind === 'cardio' ? ' kind-toggle-btn--active' : ''}`}
          onClick={() => setKind('cardio')}
        >
          Cardio
        </button>
      </div>
      <button className="btn-block" onClick={() => start()} disabled={createSession.isPending}>
        Start blank session
      </button>

      {templates && templates.length > 0 && (
        <details className="start-template-picker">
          <summary>Or start from a template</summary>
          <div className="start-template-list">
            {templates.map((template) => (
              <button
                key={template.id}
                className="start-template-row"
                onClick={() => start(template.id)}
                disabled={createSession.isPending}
              >
                {template.name}
                {template.kind === 'cardio' && <span className="start-template-kind-badge">Cardio</span>}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
