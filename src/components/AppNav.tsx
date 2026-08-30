import { AppView } from '../route';
import { useAuth } from '../auth/AuthContext';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

// Two destinations now - Home and More - rather than the old four-tab
// bottom bar. That bar was the actual problem behind "rethink mobile nav":
// a position:fixed bottom bar fights the mobile keyboard (browsers reflow
// or reposition fixed elements around it inconsistently), stacking badly
// with the already-sticky live session header. The fix isn't a nicer bottom
// bar, it's not having a fixed bar at all - .mobile-topbar below is plain
// document flow, so once you've scrolled down into an editing session it's
// already off-screen and never competes with the keyboard for space.
//
// Renders both surfaces unconditionally, same as the old BottomTabBar -
// a media query (not a JS width check) picks which is visible, so there's
// no layout flash while JS decides and this stays a plain CSS breakpoint
// like the rest of the app's mobile-tightening rules.
export function AppNav({ view, setView }: { view: AppView; setView: (view: AppView) => void }) {
  const { user } = useAuth();

  return (
    <>
      <header className="mobile-topbar">
        <button type="button" className="mobile-topbar-brand" onClick={() => setView('home')} aria-label="Home">
          <span className="sidebar-brand-mark">GT</span>
        </button>
        <button type="button" className="mobile-topbar-account" onClick={() => setView('more')}>
          {user && <span className="mobile-topbar-username">{user.display_name}</span>}
          <span className="tab-icon">☰</span>
        </button>
      </header>

      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="sidebar-brand-mark">GT</span>
          <span className="sidebar-brand-name">Gymtracker</span>
        </div>

        <div className="sidebar-nav">
          <button type="button" className={`sidebar-nav-item${view === 'home' ? ' is-active' : ''}`} onClick={() => setView('home')}>
            <span className="tab-icon">📓</span>
            Home
          </button>
          <button type="button" className={`sidebar-nav-item${view === 'more' ? ' is-active' : ''}`} onClick={() => setView('more')}>
            <span className="tab-icon">☰</span>
            More
          </button>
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
