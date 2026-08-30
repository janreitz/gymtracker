import { AppView } from '../route';
import { SessionKind } from '../types';
import { useSessions } from '../api/hooks';

const STATIC_TABS: { view: AppView; label: string; icon: string }[] = [
  { view: 'dashboard', label: 'Dashboard', icon: '📓' },
  { view: 'analysis', label: 'Analysis', icon: '📊' },
  { view: 'more', label: 'More', icon: '☰' },
];

// Icon reflects what's actually in progress rather than always the runner -
// a strength session showing 🏃 read as "go for a run", not "you have a
// session going".
const LIVE_ICON: Record<SessionKind, string> = {
  strength: '🏋️',
  cardio: '🏃',
};

// The only nav now - Shell's separate desktop top bar was removed since it
// had nothing left in it but a username dropdown once account info moved
// to More's Account panel. The Live tab only exists while a session is
// actually in progress - Dashboard is the one place to start one (see
// StartSessionControl), so there's nothing for it to do otherwise. It pops
// in (bottom-tab-btn--live's animation) rather than just appearing, so
// starting a session is noticeable even if you're looking at another tab.
export function BottomTabBar({ view, setView }: { view: AppView; setView: (view: AppView) => void }) {
  const { data: sessions } = useSessions();
  const activeSession = sessions?.find((s) => s.completed_at === null) ?? null;

  const tabs = activeSession
    ? [STATIC_TABS[0], { view: 'live' as AppView, label: 'Live', icon: LIVE_ICON[activeSession.kind] }, ...STATIC_TABS.slice(1)]
    : STATIC_TABS;

  return (
    <nav className="bottom-tabbar">
      {tabs.map((tab) => (
        <button
          key={tab.view}
          className={`bottom-tab-btn ${tab.view === 'live' ? 'bottom-tab-btn--live' : ''} ${view === tab.view ? 'is-active' : ''}`}
          onClick={() => setView(tab.view)}
        >
          <span className="tab-icon">{tab.icon}</span>
          {tab.label}
        </button>
      ))}
    </nav>
  );
}
