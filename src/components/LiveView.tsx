import { Uuid } from '../types';
import { useSessions } from '../api/hooks';
import { MainEditor } from '../editor/MainEditor';
import { ActiveSessionHeader } from '../editor/ActiveSessionHeader';

// The Live tab: shows whichever session App.tsx points it at (explicitly
// picked from Dashboard's session list, or from starting a new one), falling
// back to the in-progress session if there is one. Replaces the old app's
// habit of auto-redirecting the whole main view into whatever session was
// active - Dashboard now stays put, and "continue"/"start" explicitly
// switches over to this tab instead.
export function LiveView({
  session_id: overrideSessionId,
  onSessionChange,
}: {
  session_id: Uuid | null;
  onSessionChange: (session_id: Uuid | null) => void;
}) {
  const { data: sessions } = useSessions();
  if (!sessions) return null;

  const activeSession = sessions.find((s) => s.completed_at === null);
  const session_id = overrideSessionId ?? activeSession?.id ?? null;

  if (!session_id) {
    return (
      <div className="container empty-state">
        <p>No active session right now.</p>
        <p>Start one from the Dashboard tab, or from a template.</p>
      </div>
    );
  }

  const session = sessions.find((s) => s.id === session_id);

  return (
    <div className="container">
      {session && session.completed_at === null && <ActiveSessionHeader session_id={session_id} />}
      <MainEditor kind="session" id={session_id} onDone={() => onSessionChange(null)} />
    </div>
  );
}
