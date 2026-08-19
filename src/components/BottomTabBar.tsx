import { AppView } from '../route';
import { useSessions } from '../api/hooks';

const TABS: { view: AppView; label: string; icon: string }[] = [
  { view: 'dashboard', label: 'Dashboard', icon: '📓' },
  { view: 'live', label: 'Live', icon: '🏃' },
  { view: 'analysis', label: 'Analysis', icon: '📊' },
  { view: 'more', label: 'More', icon: '☰' },
];

// Mobile-only nav (hidden on wider viewports via CSS - see .bottom-tabbar in
// style.css). Desktop keeps using Shell's top nav; this is additive, not a
// replacement, since most logging happens on a phone.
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
