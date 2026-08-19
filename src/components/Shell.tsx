import * as React from 'react';
import { AppView } from '../route';
import { useAuth } from '../auth/AuthContext';
import { useLogout } from '../api/hooks';

// Replaces the old UserInfo component. Drops the Automerge-specific "Export
// JSON" / "Copy URL" menu items (no doc URL to copy anymore) and DebugInfo
// entirely.
export function Shell({ view, setView }: { view: AppView; setView: (view: AppView) => void }) {
  const { user } = useAuth();
  const logout = useLogout();
  const [isMenuOpen, setIsMenuOpen] = React.useState(false);

  if (!user) return null;

  return (
    <div className="container user-info">
      <nav className="nav-bar">
        <button
          className={`btn-subtle ${view === 'dashboard' ? 'nav-btn--active' : 'btn-colors-subtle'}`}
          onClick={() => setView('dashboard')}
          disabled={view === 'dashboard'}
        >
          📓 Dashboard
        </button>
        <button
          className={`btn-subtle ${view === 'live' ? 'nav-btn--active' : 'btn-colors-subtle'}`}
          onClick={() => setView('live')}
          disabled={view === 'live'}
        >
          🏃 Live
        </button>
        <button
          className={`btn-subtle ${view === 'analysis' ? 'nav-btn--active' : 'btn-colors-subtle'}`}
          onClick={() => setView('analysis')}
          disabled={view === 'analysis'}
        >
          📊 Analysis
        </button>
        <button
          className={`btn-subtle ${view === 'more' ? 'nav-btn--active' : 'btn-colors-subtle'}`}
          onClick={() => setView('more')}
          disabled={view === 'more'}
        >
          ☰ More
        </button>
      </nav>

      <div className="user-actions">
        <div className="user-menu">
          <button
            className="user-menu-toggle btn-subtle btn-colors-subtle"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="User menu"
          >
            <span className="user-avatar">{user.display_name}</span>
            <span className="menu-arrow">{isMenuOpen ? '▲' : '▼'}</span>
          </button>

          {isMenuOpen && (
            <div className="user-menu-dropdown">
              <button
                className="user-menu-item user-menu-item--danger"
                onClick={() => {
                  logout.mutate();
                  setIsMenuOpen(false);
                }}
              >
                🚪 Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
