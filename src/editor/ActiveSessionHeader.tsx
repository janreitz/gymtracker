import * as React from 'react';
import { useSession, useSessionTemplate } from '../api/hooks';
import { Uuid } from '../types';
import { CollaboratorsPanel } from '../components/collaborators/CollaboratorsPanel';

export function ActiveSessionHeader({ session_id }: { session_id: Uuid }) {
  const { data: session } = useSession(session_id);
  const { data: template } = useSessionTemplate(session?.template_id ?? undefined);
  const [currentTime, setCurrentTime] = React.useState(Date.now());

  React.useEffect(() => {
    const interval = setInterval(() => setCurrentTime(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  if (!session) return null;

  const duration_seconds = Math.floor((currentTime - new Date(session.started_at).getTime()) / 1000);
  const hours = Math.floor(duration_seconds / 3600);
  const minutes = Math.floor((duration_seconds % 3600) / 60);
  const seconds = duration_seconds % 60;
  const formattedDuration =
    hours > 0
      ? `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
      : `${minutes}:${seconds.toString().padStart(2, '0')}`;

  return (
    <div className="active-session-header">
      <div className="info-container">
        <div className="session-secondary-info">
          <span className="session-time-info">{`⏱️ ${formattedDuration} (Started ${new Date(session.started_at).toLocaleTimeString()})`}</span>
        </div>
        <div className="session-secondary-info">
          {template && <span className="session-template-info">{`📋 ${template.name}`}</span>}
          {session.collaborators.length > 0 && (
            <span className="session-participants-info">
              {`👥 ${session.collaborators.map((c) => c.display_name).join(', ')}`}
            </span>
          )}
        </div>
      </div>
      <CollaboratorsPanel resource={{ type: 'session', id: session_id }} />
    </div>
  );
}
