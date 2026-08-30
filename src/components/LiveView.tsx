import * as React from 'react';
import { Uuid } from '../types';
import { useSessions } from '../api/hooks';
import { MainEditor } from '../editor/MainEditor';
import { ActiveSessionHeader } from '../editor/ActiveSessionHeader';
import { HeartRateMonitor } from './session/HeartRateMonitor';

// Sticky-ness of the whole top strip (session header + HRM) is a per-viewer
// preference, not session data - like max HR, localStorage is enough (see
// HeartRateMonitor.tsx). Defaults pinned (today's behavior); the toggle
// itself lives inside HeartRateMonitor's panel, but has to affect this
// wrapper since that's what's actually sticky.
const PINNED_STORAGE_KEY = 'gymtracker-live-top-pinned';

function readStoredPinned(): boolean {
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

// The Live tab: shows whichever session App.tsx points it at (explicitly
// picked from Dashboard's session list, or from starting a new one), falling
// back to the in-progress session if there is one. Starting a session lives
// entirely on Dashboard (see StartSessionControl.tsx) - this view only ever
// shows a session already in progress, never its own start flow.
export function LiveView({
  session_id: overrideSessionId,
  onSessionChange,
}: {
  session_id: Uuid | null;
  onSessionChange: (session_id: Uuid | null) => void;
}) {
  const { data: sessions } = useSessions();
  const [pinned, setPinned] = React.useState(readStoredPinned);

  const togglePinned = () => {
    setPinned((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PINNED_STORAGE_KEY, String(next));
      } catch {
        // localStorage unavailable - the toggle still works, just doesn't survive a reload
      }
      return next;
    });
  };

  if (!sessions) return null;

  const activeSession = sessions.find((s) => s.completed_at === null);
  const session_id = overrideSessionId ?? activeSession?.id ?? null;

  if (!session_id) {
    return (
      <div className="live-view column-layout empty-state">
        <p className="empty-state-text">No session in progress.</p>
        <p className="empty-state-text">Start one from the Dashboard tab.</p>
      </div>
    );
  }

  const session = sessions.find((s) => s.id === session_id);

  return (
    <div className="live-view column-layout">
      {session && session.completed_at === null && (
        <div className={`live-sticky-top${pinned ? '' : ' live-sticky-top--unpinned'}`}>
          <ActiveSessionHeader session_id={session_id} onDone={() => onSessionChange(null)} />
          <HeartRateMonitor session={session} pinned={pinned} onTogglePinned={togglePinned} />
        </div>
      )}
      <MainEditor kind="session" id={session_id} onDone={() => onSessionChange(null)} />
    </div>
  );
}
