import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthState, User } from '../types/auth';
import { authService, AuthSessionError } from '../services/authService';
import { AuthContext } from './useAuth';

const TOKEN_KEY = 'greenloop_token';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<AuthState>(() => {
    const savedToken = typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;
    return {
      user: null,
      token: savedToken,
      isAuthenticated: false,
      isLoading: Boolean(savedToken),
    };
  });
  const [sessionError, setSessionError] = useState<string | null>(null);
  const restoreRequestRef = useRef(0);

  const restoreSession = useCallback((savedToken: string, background = false) => {
    const requestId = ++restoreRequestRef.current;
    const isCurrent = () =>
      requestId === restoreRequestRef.current && localStorage.getItem(TOKEN_KEY) === savedToken;

    authService
      .getMe(savedToken)
      .then(user => {
        if (isCurrent()) {
          setSessionError(null);
          setState({ user, token: savedToken, isAuthenticated: true, isLoading: false });
        }
      })
      .catch((error: unknown) => {
        if (!isCurrent()) return;
        const invalidSession =
          error instanceof AuthSessionError && [401, 403].includes(error.status);
        if (background && !invalidSession) return;
        if (invalidSession) localStorage.removeItem(TOKEN_KEY);
        setState({
          user: null,
          token: invalidSession ? null : savedToken,
          isAuthenticated: false,
          isLoading: false,
        });
        if (!invalidSession) {
          setSessionError('Could not verify your session. Check your connection and retry.');
        }
      });
  }, []);

  useEffect(() => {
    const savedToken = localStorage.getItem(TOKEN_KEY);
    if (savedToken) restoreSession(savedToken);

    const syncSession = (event: StorageEvent) => {
      if (event.key !== TOKEN_KEY && event.key !== null) return;
      if (event.storageArea && event.storageArea !== localStorage) return;
      const sharedToken = localStorage.getItem(TOKEN_KEY);
      restoreRequestRef.current += 1;
      setSessionError(null);
      setState({ user: null, token: sharedToken, isAuthenticated: false, isLoading: Boolean(sharedToken) });
      if (sharedToken) restoreSession(sharedToken);
    };
    window.addEventListener('storage', syncSession);
    return () => {
      restoreRequestRef.current += 1;
      window.removeEventListener('storage', syncSession);
    };
  }, [restoreSession]);

  const activeToken = state.isAuthenticated ? state.token : null;
  useEffect(() => {
    if (!activeToken) return;
    const verifyOnFocus = () => {
      if (localStorage.getItem(TOKEN_KEY) === activeToken) restoreSession(activeToken, true);
    };
    window.addEventListener('focus', verifyOnFocus);
    return () => window.removeEventListener('focus', verifyOnFocus);
  }, [activeToken, restoreSession]);

  const login = useCallback((token: string, user: User) => {
    restoreRequestRef.current += 1;
    localStorage.setItem(TOKEN_KEY, token);
    setSessionError(null);
    setState({ user, token, isAuthenticated: true, isLoading: false });
  }, []);

  const logout = useCallback((expectedToken?: string) => {
    if (expectedToken !== undefined && localStorage.getItem(TOKEN_KEY) !== expectedToken) return;
    restoreRequestRef.current += 1;
    localStorage.removeItem(TOKEN_KEY);
    setSessionError(null);
    setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  }, []);

  const retrySession = useCallback(() => {
    const savedToken = localStorage.getItem(TOKEN_KEY);
    if (savedToken) {
      setSessionError(null);
      setState({ user: null, token: savedToken, isAuthenticated: false, isLoading: true });
      restoreSession(savedToken);
    }
  }, [restoreSession]);

  /** Patch only the user field so all profile-displaying components re-render immediately. */
  const updateUser = useCallback((updatedUser: User) => {
    setState(prev => ({ ...prev, user: updatedUser }));
  }, []);

  return (
    <AuthContext.Provider
      value={{ ...state, sessionError, retrySession, login, logout, updateUser }}
    >
      {children}
    </AuthContext.Provider>
  );
};
