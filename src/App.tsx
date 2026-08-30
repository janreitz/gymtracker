import * as React from 'react';
import { AppView } from './route';
import { Uuid } from './types';
import { useAuth } from './auth/AuthContext';
import { AuthScreen } from './auth/AuthScreen';
import { HomeView } from './components/HomeView';
import { LiveView } from './components/LiveView';
import { MoreView } from './components/MoreView';
import { AppNav } from './components/AppNav';

export function App() {
  const { user, isLoading } = useAuth();
  const [view, setView] = React.useState<AppView>('home');
  const [liveSessionId, setLiveSessionId] = React.useState<Uuid | null>(null);

  if (isLoading) {
    return <div id="loading-screen"><h2>Loading...</h2></div>;
  }

  if (!user) {
    return <AuthScreen />;
  }

  const goLive = (session_id: Uuid) => {
    setLiveSessionId(session_id);
    setView('live');
  };

  // Done (or any other path back to null) lands on Home, not a dangling
  // "no session" empty state on a view nothing navigates to anymore - see
  // route.ts.
  const exitLive = (session_id: Uuid | null) => {
    setLiveSessionId(session_id);
    if (session_id === null) setView('home');
  };

  return (
    <div className="app-shell">
      {/* Hidden during a live session on purpose, not just unstyled: leaving
          via More instead of Done unmounts HeartRateMonitor, which
          disconnects the BLE monitor (see useHeartRateMonitor.ts's cleanup
          effect) with no way back to the same connection - "Done" has to
          stay the only exit. */}
      {view !== 'live' && <AppNav view={view} setView={setView} />}
      <div className="app-content">
        {view === 'home' && <HomeView onGoLive={goLive} />}
        {view === 'live' && <LiveView session_id={liveSessionId} onSessionChange={exitLive} />}
        {view === 'more' && <MoreView onGoLive={goLive} />}
      </div>
    </div>
  );
}
