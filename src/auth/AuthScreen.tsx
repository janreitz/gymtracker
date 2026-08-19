import * as React from 'react';
import { useLogin, useRegister } from '../api/hooks';
import { ApiError } from '../api/client';

// Replaces the old SetupScreen's "create new doc / paste a doc URL" flow
// with real accounts.
export function AuthScreen() {
  const [mode, setMode] = React.useState<'login' | 'register'>('login');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [display_name, setDisplayName] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  const login = useLogin();
  const register = useRegister();
  const isLoading = login.isPending || register.isPending;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (mode === 'login') {
        await login.mutateAsync({ email, password });
      } else {
        await register.mutateAsync({ email, password, display_name });
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <div id="user-setup">
      <div className="add-form">
        {error && (
          <div
            style={{
              color: 'var(--danger)',
              marginBottom: '15px',
              padding: '10px',
              background: 'color-mix(in srgb, var(--danger) 14%, transparent)',
              borderRadius: '6px',
            }}
          >
            {error}
          </div>
        )}

        <div style={{ maxWidth: '360px', border: '2px solid var(--line-strong)', borderRadius: '8px', padding: '20px' }}>
          <h3 className="container-header">{mode === 'login' ? 'Log In' : 'Create Account'}</h3>

          <form onSubmit={handleSubmit}>
            {mode === 'register' && (
              <div className="form-row">
                <label>Display name:</label>
                <input
                  type="text"
                  placeholder="Alice"
                  value={display_name}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={isLoading}
                  required
                />
              </div>
            )}
            <div className="form-row">
              <label>Email:</label>
              <input
                type="email"
                placeholder="alice@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                required
              />
            </div>
            <div className="form-row">
              <label>Password:</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                required
              />
            </div>
            <div className="form-row">
              <button type="submit" className="ok-btn" disabled={isLoading} style={{ width: '100%' }}>
                {isLoading ? 'Please wait...' : mode === 'login' ? 'Log In' : 'Create Account'}
              </button>
            </div>
          </form>

          <button
            className="btn-subtle btn-colors-subtle"
            onClick={() => {
              setError(null);
              setMode(mode === 'login' ? 'register' : 'login');
            }}
            style={{ width: '100%' }}
          >
            {mode === 'login' ? "Don't have an account? Register" : 'Already have an account? Log in'}
          </button>
        </div>
      </div>
    </div>
  );
}
