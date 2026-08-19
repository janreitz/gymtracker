import * as React from 'react';
import { useCreateSession, useSessions } from '../../api/hooks';
import { SessionListElement } from './SessionListElement';
import { Uuid } from '../../types';

// Replaces the old SessionSetup. Dropped the "join session via URL" flow -
// being invited as a collaborator (see CollaboratorsPanel) is now what gives
// someone else access to a session, so there's nothing separate to "join".
export function SessionSetupPanel({
  onSessionStarted,
  onEditSession,
}: {
  onSessionStarted: (session_id: Uuid) => void;
  onEditSession: (session_id: Uuid) => void;
}) {
  const { data: sessions } = useSessions();
  const createSession = useCreateSession();
  const [isDetailsOpen, setIsDetailsOpen] = React.useState(false);

  if (!sessions) return null;

  const completedSessions = sessions
    .filter((s) => s.completed_at !== null)
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());

  return (
    <div className="container">
      <h3 className="container-header">Sessions</h3>

      <div className="compact-button-row">
        <button
          className="compact-btn ok-btn"
          onClick={async () => {
            const session = await createSession.mutateAsync({});
            onSessionStarted(session.id);
          }}
        >
          ▶
        </button>
      </div>

      {completedSessions.length > 0 && (
        <details
          className="content-details"
          open={isDetailsOpen}
          onToggle={(e) => setIsDetailsOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary>{completedSessions.length} completed sessions</summary>
          {isDetailsOpen && (
            <div className="content-list">
              {completedSessions.map((session) => (
                <SessionListElement key={session.id} session={session} onEdit={() => onEditSession(session.id)} />
              ))}
            </div>
          )}
        </details>
      )}
    </div>
  );
}
