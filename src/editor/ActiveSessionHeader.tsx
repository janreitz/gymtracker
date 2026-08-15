import * as React from 'react';
import { useSession, useSessionTemplate } from '../api/hooks';
import { Uuid } from '../types';
import { CollaboratorsPanel } from '../components/collaborators/CollaboratorsPanel';

export function ActiveSessionHeader({ sessionId }: { sessionId: Uuid }) {
  const { data: session } = useSession(sessionId);
  const { data: template } = useSessionTemplate(session?.templateId ?? undefined);
  const [currentTime, setCurrentTime] = React.useState(Date.now());

  React.useEffect(() => {
    const interval = setInterval(() => setCurrentTime(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  if (!session) return null;

  const durationSeconds = Math.floor((currentTime - new Date(session.startedAt).getTime()) / 1000);
  const hours = Math.floor(durationSeconds / 3600);
  const minutes = Math.floor((durationSeconds % 3600) / 60);
  const seconds = durationSeconds % 60;
  const formattedDuration =
    hours > 0
      ? `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
      : `${minutes}:${seconds.toString().padStart(2, '0')}`;

  return (
    <div className="active-session-header">
      <div className="info-container">
        <div className="session-secondary-info">
          <span className="session-time-info">{`⏱️ ${formattedDuration} (Started ${new Date(session.startedAt).toLocaleTimeString()})`}</span>
        </div>
        <div className="session-secondary-info">
          {template && <span className="session-template-info">{`📋 ${template.name}`}</span>}
          {session.collaborators.length > 0 && (
            <span className="session-participants-info">
              {`👥 ${session.collaborators.map((c) => c.displayName).join(', ')}`}
            </span>
          )}
        </div>
      </div>
      <CollaboratorsPanel resource={{ type: 'session', id: sessionId }} />
    </div>
  );
}
