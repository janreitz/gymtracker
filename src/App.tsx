import * as React from 'react';
import { AppView } from './route';
import { useAuth } from './auth/AuthContext';
import { AuthScreen } from './auth/AuthScreen';
import { HomeView } from './components/HomeView';
import { MoreView } from './components/MoreView';
import { ToastProvider } from './components/Toast';
import { WorkoutScreen } from './workout/WorkoutScreen';

export function App() {
  const { user, isLoading } = useAuth();
  const [view, setView] = React.useState<AppView>({ type: 'home' });
  const homeScroll = React.useRef(0);

  // Every screen starts at the top, except for Home, which is where you left it.
  React.useLayoutEffect(() => {
    window.scrollTo(0, view.type === 'home' ? homeScroll.current : 0);
  }, [view]);

  if (isLoading) return null;
  if (!user) return <AuthScreen />;

  const go = (next: AppView) => {
    if (view.type === 'home') homeScroll.current = window.scrollY;
    setView(next);
  };
  const openWorkout = (session_id: string) => go({ type: 'workout', session_id });
  const goHome = () => go({ type: 'home' });

  return (
    <ToastProvider>
      {view.type === 'home' && <HomeView onOpen={openWorkout} onMore={() => go({ type: 'more' })} />}
      {view.type === 'workout' && <WorkoutScreen session_id={view.session_id} onExit={goHome} />}
      {view.type === 'more' && <MoreView onBack={goHome} />}
    </ToastProvider>
  );
}
