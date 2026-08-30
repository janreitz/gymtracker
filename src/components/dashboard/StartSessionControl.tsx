import { Uuid } from '../../types';
import { useCreateSession, useSessionTemplates } from '../../api/hooks';

// Dashboard is the one place a session gets started - Live only ever shows
// an already-in-progress session (see LiveView.tsx). Blank is the primary
// action; templates sit behind a details/summary reveal rather than a
// second equally-weighted button, since blank is the common case.
//
// No kind picker here (there was one, briefly) - live cardio tracking never
// worked (screen-lock kills BLE notifications - see useWakeLock.ts and the
// TCX-import pivot in ImportCardioActivityControl.tsx), so a session
// started from this screen is always 'strength'. 'cardio' still exists as a
// real kind, just never chosen here - only the importer creates one, for an
// activity that's already over by the time the session exists.
export function StartSessionControl({ onGoLive }: { onGoLive: (session_id: Uuid) => void }) {
  const { data: templates } = useSessionTemplates();
  const createSession = useCreateSession();

  const start = async (template_id?: Uuid) => {
    const session = await createSession.mutateAsync({ template_id: template_id ?? null });
    onGoLive(session.id);
  };

  return (
    <div className="panel start-cta">
      <p className="start-cta-label">Start a session</p>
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
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
