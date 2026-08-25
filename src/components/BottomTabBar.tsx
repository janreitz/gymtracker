import { AppView } from '../route';
import { useSessions } from '../api/hooks';

const TABS: { view: AppView; label: string; icon: string }[] = [
  { view: 'dashboard', label: 'Dashboard', icon: '📓' },
  { view: 'live', label: 'Live', icon: '🏃' },
  { view: 'analysis', label: 'Analysis', icon: '📊' },
  { view: 'more', label: 'More', icon: '☰' },
];

// The only nav now - Shell's separate desktop top bar was removed since it
// had nothing left in it but a username dropdown once account info moved
// to More's Account panel.
export function BottomTabBar({ view, setView }: { view: AppView; setView: (view: AppView) => void }) {
  const { data: sessions } = useSessions();
  const hasActiveSession = sessions?.some((s) => s.completed_at === null) ?? false;

  return (
    <nav className="bottom-tabbar">
      {TABS.map((tab) => (
        <button
          key={tab.view}
          className={`bottom-tab-btn ${view === tab.view ? 'is-active' : ''}`}
          onClick={() => setView(tab.view)}
        >
          <span className="tab-icon">{tab.icon}</span>
          {tab.label}
          {tab.view === 'live' && hasActiveSession && <span className="bottom-tab-live-dot" />}
        </button>
      ))}
    </nav>
  );
}
