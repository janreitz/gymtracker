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

  const field = (label: string, type: string, value: string, onChange: (value: string) => void, autoComplete: string) => (
    <label className="stack">
      {label}
      <input className="line-input" type={type} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} disabled={isLoading} required />
    </label>
  );

  return (
    <div className="screen">
      <main className="auth">
        <h1>{mode === 'login' ? 'Training' : 'New account'}</h1>
        {error && <p className="error-text">{error}</p>}
        <form className="stack" onSubmit={handleSubmit}>
          {mode === 'register' && field('Name', 'text', display_name, setDisplayName, 'name')}
          {field('Email', 'email', email, setEmail, 'email')}
          {field('Password', 'password', password, setPassword, mode === 'login' ? 'current-password' : 'new-password')}
          <button type="submit" className="btn btn-ink btn-start" disabled={isLoading}>
            {mode === 'login' ? 'Log in' : 'Create account'}
          </button>
        </form>
        <button
          type="button"
          className="text-button is-centred"
          onClick={() => {
            setError(null);
            setMode(mode === 'login' ? 'register' : 'login');
          }}
        >
          {mode === 'login' ? 'Create an account' : 'I already have an account'}
        </button>
      </main>
    </div>
  );
}
