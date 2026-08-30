import { AppView } from '../route';
import { SessionKind } from '../types';
import { useSessions } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';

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

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

// The only nav - renders both surfaces from one tab list and lets CSS pick
// which is visible (a fixed bottom bar under ~768px, a left sidebar above
// it, per the "Gymtracker Telemetry" desktop sketch). Doing it this way
// rather than a JS width check keeps it a plain media-query swap like the
// rest of the app's mobile-tightening rules, and avoids a layout flash
// while JS figures out which one to mount.
//
// The Live tab only exists while a session is actually in progress -
// Dashboard is the one place to start one (see StartSessionControl), so
// there's nothing for it to do otherwise. It pops in (the --live modifier's
// animation) rather than just appearing, so starting a session is
// noticeable even if you're looking at another tab.
export function BottomTabBar({ view, setView }: { view: AppView; setView: (view: AppView) => void }) {
  const { data: sessions } = useSessions();
  const { user } = useAuth();
  const activeSession = sessions?.find((s) => s.completed_at === null) ?? null;

  const tabs = activeSession
    ? [STATIC_TABS[0], { view: 'live' as AppView, label: 'Live', icon: LIVE_ICON[activeSession.kind] }, ...STATIC_TABS.slice(1)]
    : STATIC_TABS;

  return (
    <>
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

      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="sidebar-brand-mark">GT</span>
          <span className="sidebar-brand-name">Gymtracker</span>
        </div>

        <div className="sidebar-nav">
          {tabs.map((tab) => (
            <button
              key={tab.view}
              className={`sidebar-nav-item ${tab.view === 'live' ? 'sidebar-nav-item--live' : ''} ${view === tab.view ? 'is-active' : ''}`}
              onClick={() => setView(tab.view)}
            >
              <span className="tab-icon">{tab.icon}</span>
              {tab.label}
            </button>
          ))}
        </div>

        <div className="sidebar-spacer" />
        {user && (
          <div className="sidebar-foot">
            <span className="sidebar-avatar">{initials(user.display_name)}</span>
            <div className="sidebar-foot-text">
              <b>{user.display_name}</b>
              <span>{user.email}</span>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
