import * as React from 'react';
import { User } from '../types';
import { useMe } from '../api/hooks';

interface AuthState {
  user: User | null;
  isLoading: boolean;
}

const AuthContext = React.createContext<AuthState>({ user: null, isLoading: true });

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { data: user, isLoading } = useMe();
  return (
    <AuthContext.Provider value={{ user: user ?? null, isLoading }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  return React.useContext(AuthContext);
}
