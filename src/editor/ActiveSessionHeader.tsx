import * as React from 'react';
import { useCompleteSession, useSession, useSessionTemplate } from '../api/hooks';
import { Uuid } from '../types';
import { CollaboratorsPanel } from '../components/collaborators/CollaboratorsPanel';
import { formatDuration } from '../format';

// One dense row instead of a full panel - status, elapsed time, template
// name, sharing, and finishing the session all fit on one line so the
// exercise list starts higher on screen. CollaboratorsPanel's own
// summary/details already collapses to a compact trigger; .session-strip-share
// in style.css just shrinks it further and pops its content as a dropdown
// instead of pushing the row taller. Done lives here (not MainEditor)
// because only the session case needs it at this density - MainEditor still
// owns its own Done button for the template-editing case in More.
export function ActiveSessionHeader({ session_id, onDone }: { session_id: Uuid; onDone: () => void }) {
  const { data: session } = useSession(session_id);
  const { data: template } = useSessionTemplate(session?.template_id ?? undefined);
  const completeSession = useCompleteSession();
  const [now, setNow] = React.useState(Date.now());

  React.useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  if (!session) return null;

  const elapsedSeconds = Math.floor((now - new Date(session.started_at).getTime()) / 1000);

  const handleDone = async () => {
    await completeSession.mutateAsync(session_id);
    onDone();
  };

  return (
    <div className="session-strip">
      <span className="status-pill">In progress</span>
      <span className="elapsed-time">{formatDuration(elapsedSeconds)}</span>
      {template && <span className="session-strip-template">{template.name}</span>}
      <div className="session-strip-share">
        <CollaboratorsPanel resource={{ type: 'session', id: session_id }} />
      </div>
      <button className="session-strip-done" onClick={handleDone} disabled={completeSession.isPending}>
        Done
      </button>
    </div>
  );
}
