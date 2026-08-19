import * as React from 'react';
import { AppView } from './route';
import { Uuid } from './types';
import { useAuth } from './auth/AuthContext';
import { AuthScreen } from './auth/AuthScreen';
import { Shell } from './components/Shell';
import { Dashboard } from './components/Dashboard';
import { LiveView } from './components/LiveView';
import { MoreView } from './components/MoreView';
import { BottomTabBar } from './components/BottomTabBar';
import { AnalysisView } from './analysis/AnalysisView';

export function App() {
  const { user, isLoading } = useAuth();
  const [view, setView] = React.useState<AppView>('dashboard');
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

  return (
    <div id="main-menu-div" className="column-layout" style={{ display: 'flex' }}>
      <Shell view={view} setView={setView} />
      {view === 'dashboard' && <Dashboard onGoLive={goLive} onGoToAnalysis={() => setView('analysis')} />}
      {view === 'live' && <LiveView session_id={liveSessionId} onSessionChange={setLiveSessionId} />}
      {view === 'analysis' && <AnalysisView />}
      {view === 'more' && <MoreView onGoLive={goLive} />}
      <BottomTabBar view={view} setView={setView} />
    </div>
  );
}
