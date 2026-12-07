import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ProtectedRoute } from '../components/auth/ProtectedRoute';
import { authService, AuthSessionError } from '../services/authService';
import type { User } from '../types/auth';

const mockUser: User = {
  id: 21,
  name: 'Session User',
  email: 'session.user@example.com',
  role: 'CITIZEN',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
};

function renderProtectedProfile() {
  return render(
    <MemoryRouter initialEntries={['/profile']}>
      <AuthProvider>
        <Routes>
          <Route
            path="/profile"
            element={
              <ProtectedRoute>
                <div>Profile content</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>Sign-in page</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('AuthProvider session restoration', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('preserves the token and offers retry after a transient session check failure', async () => {
    localStorage.setItem('greenloop_token', 'saved-session-token');
    const getMeSpy = vi
      .spyOn(authService, 'getMe')
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockResolvedValueOnce(mockUser);

    renderProtectedProfile();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not verify your session. Check your connection and retry.'
    );
    expect(localStorage.getItem('greenloop_token')).toBe('saved-session-token');

    fireEvent.click(screen.getByRole('button', { name: 'Retry session check' }));

    expect(await screen.findByText('Profile content')).toBeInTheDocument();
    expect(getMeSpy).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('greenloop_token')).toBe('saved-session-token');
  });

  it('clears an invalid or expired token and redirects to sign in', async () => {
    localStorage.setItem('greenloop_token', 'expired-session-token');
    vi.spyOn(authService, 'getMe').mockRejectedValueOnce(
      new AuthSessionError('Session could not be verified.', 401)
    );

    renderProtectedProfile();

    expect(await screen.findByText('Sign-in page')).toBeInTheDocument();
    await waitFor(() => {
      expect(localStorage.getItem('greenloop_token')).toBeNull();
    });
  });

  it('honors sign-out in another tab even if a session check resolves later', async () => {
    localStorage.setItem('greenloop_token', 'old-token');
    let resolveCheck!: (user: User) => void;
    vi.spyOn(authService, 'getMe').mockReturnValueOnce(new Promise(resolve => { resolveCheck = resolve; }));
    renderProtectedProfile();

    localStorage.removeItem('greenloop_token');
    fireEvent(window, new StorageEvent('storage', { key: 'greenloop_token', newValue: null }));
    expect(await screen.findByText('Sign-in page')).toBeInTheDocument();
    await act(async () => resolveCheck(mockUser));
    expect(screen.queryByText('Profile content')).not.toBeInTheDocument();
  });

  it('keeps a valid session after a temporary focus check failure and clears it on a later revocation', async () => {
    localStorage.setItem('greenloop_token', 'current-token');
    const getMe = vi.spyOn(authService, 'getMe')
      .mockResolvedValueOnce(mockUser)
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockRejectedValueOnce(new AuthSessionError('Session revoked.', 401));
    renderProtectedProfile();
    expect(await screen.findByText('Profile content')).toBeInTheDocument();

    await act(async () => fireEvent.focus(window));
    expect(getMe).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Profile content')).toBeInTheDocument();
    expect(localStorage.getItem('greenloop_token')).toBe('current-token');

    fireEvent.focus(window);
    expect(await screen.findByText('Sign-in page')).toBeInTheDocument();
    expect(localStorage.getItem('greenloop_token')).toBeNull();
  });
});
