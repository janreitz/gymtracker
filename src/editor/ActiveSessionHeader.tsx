import * as React from 'react';
import { useSession, useSessionTemplate } from '../api/hooks';
import { Uuid } from '../types';
import { CollaboratorsPanel } from '../components/collaborators/CollaboratorsPanel';
import { formatDuration } from '../format';

// Mirrors the "in progress" panel shown on Dashboard (ActiveSessionCard) so
// the session reads the same whether you're glancing at it or inside it.
export function ActiveSessionHeader({ session_id }: { session_id: Uuid }) {
  const { data: session } = useSession(session_id);
  const { data: template } = useSessionTemplate(session?.template_id ?? undefined);
  const [now, setNow] = React.useState(Date.now());

  React.useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  if (!session) return null;

  const elapsedSeconds = Math.floor((now - new Date(session.started_at).getTime()) / 1000);

  return (
    <div className="panel live-header">
      <div className="status-pill-row">
        <span className="status-pill">In progress</span>
        <span className="elapsed-time">{formatDuration(elapsedSeconds)}</span>
      </div>
      {template && <p className="panel-subtitle">{template.name}</p>}
      <p className="live-header-meta">Started {new Date(session.started_at).toLocaleTimeString()}</p>
      {session.collaborators.length > 0 && (
        <p className="live-header-meta">{session.collaborators.map((c) => c.display_name).join(', ')}</p>
      )}
      <CollaboratorsPanel resource={{ type: 'session', id: session_id }} />
    </div>
  );
}
