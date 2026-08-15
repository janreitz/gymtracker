import * as React from 'react';
import { AppView } from './route';
import { useAuth } from './auth/AuthContext';
import { AuthScreen } from './auth/AuthScreen';
import { Shell } from './components/Shell';
import { AppContent } from './components/AppContent';
import { AnalysisView } from './analysis/AnalysisView';

export function App() {
  const { user, isLoading } = useAuth();
  const [view, setView] = React.useState<AppView>('main');

  if (isLoading) {
    return <div id="loading-screen"><h2>Loading...</h2></div>;
  }

  if (!user) {
    return <AuthScreen />;
  }

  return (
    <div id="main-menu-div" className="column-layout" style={{ display: 'flex' }}>
      <Shell view={view} setView={setView} />
      {view === 'main' && <AppContent />}
      {view === 'analysis' && <AnalysisView />}
    </div>
  );
}
