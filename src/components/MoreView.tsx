import { useAuth } from '../auth/AuthContext';
import { useLogout } from '../api/hooks';

// Minimal stand-in for the full "More" menu sketched during the mobile
// design pass (session history, templates, exercise library, account).
// Only account/logout lives here for now - the rest moves in once
// Dashboard's trimmed layout frees them up (see task: restyle Dashboard).
export function MoreView() {
  const { user } = useAuth();
  const logout = useLogout();
  if (!user) return null;

  return (
    <div className="container">
      <h3 className="container-header">Account</h3>
      <p className="user-info-text">
        Signed in as <span className="user-name">{user.display_name}</span>
      </p>
      <button className="close-btn" onClick={() => logout.mutate()}>
        Logout
      </button>
    </div>
  );
}
