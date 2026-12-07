import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProfilePage } from '../pages/profile/ProfilePage';
import { AuthContext } from '../context/useAuth';
import { AuthProvider } from '../context/AuthContext';
import { ProtectedRoute } from '../components/auth/ProtectedRoute';
import { ThemeProvider } from '../context/ThemeContext';
import { authService } from '../services/authService';
import type { User } from '../types/auth';

vi.mock('../services/authService', () => ({
  authService: {
    updateProfile: vi.fn(),
    changePassword: vi.fn(),
    getMe: vi.fn(),
  },
}));

const mockUser: User = {
  id: 10,
  name: 'Alex Eco',
  email: 'alex@greenloop.local',
  role: 'CITIZEN',
  is_active: true,
  created_at: '2026-02-01T12:00:00Z',
};

describe('Platform UI 2.0 — Phase 3 Profile & Security Page', () => {
  const updateUserMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  function renderProfilePage(profileUser: User = mockUser) {
    return render(
      <MemoryRouter initialEntries={['/profile']}>
        <ThemeProvider>
          <AuthContext.Provider
            value={{
              user: profileUser,
              token: 'test-token',
              isAuthenticated: true,
              isLoading: false,
              login: vi.fn(),
              logout: vi.fn(),
              updateUser: updateUserMock,
            }}
          >
            <ProfilePage />
          </AuthContext.Provider>
        </ThemeProvider>
      </MemoryRouter>
    );
  }

  it('renders profile details correctly for authenticated user', () => {
    renderProfilePage();

    expect(screen.getAllByText('Alex Eco').length).toBeGreaterThan(0);
    expect(screen.getAllByText('alex@greenloop.local').length).toBeGreaterThan(0);
    expect(screen.getAllByText('CITIZEN').length).toBeGreaterThan(0);
    expect(screen.getByText('Active', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText('Verified & Active')).not.toBeInTheDocument();
  });

  it.each(['COLLECTOR', 'ADMIN'] as const)('renders the same self-profile for %s accounts', role => {
    renderProfilePage({ ...mockUser, role });
    expect(screen.getAllByText(role).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Alex Eco').length).toBeGreaterThan(0);
  });

  it('changes the password, clears the revoked token and redirects to sign in', async () => {
    vi.mocked(authService.changePassword).mockResolvedValueOnce();
    vi.mocked(authService.getMe).mockResolvedValueOnce(mockUser);
    localStorage.setItem('greenloop_token', 'test-token');

    const { container } = render(
      <MemoryRouter initialEntries={['/profile']}>
        <ThemeProvider>
          <AuthProvider>
            <Routes>
              <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
              <Route path="/login" element={<h1>Sign-in page</h1>} />
            </Routes>
          </AuthProvider>
        </ThemeProvider>
      </MemoryRouter>
    );

    // Click Change Password trigger button using ID
    await screen.findByRole('button', { name: 'Change Password' });
    const triggerBtn = container.querySelector('#profile-change-password-btn');
    expect(triggerBtn).not.toBeNull();
    fireEvent.click(triggerBtn!);

    expect(screen.getByRole('heading', { name: 'Change Password' })).toBeInTheDocument();

    const currentPwInput = screen.getByLabelText('Current Password');
    const newPwInput = screen.getByLabelText('New Password');
    const confirmPwInput = screen.getByLabelText('Confirm New Password');

    fireEvent.change(currentPwInput, { target: { value: 'OldSecret123' } });
    fireEvent.change(newPwInput, { target: { value: 'NewSecret123' } });
    fireEvent.change(confirmPwInput, { target: { value: 'NewSecret123' } });

    // Submit modal form
    const submitBtn = container.querySelector('button[type="submit"]');
    expect(submitBtn).not.toBeNull();
    fireEvent.click(submitBtn!);

    await waitFor(() => {
      expect(authService.changePassword).toHaveBeenCalledWith('test-token', {
        current_password: 'OldSecret123',
        new_password: 'NewSecret123',
        new_password_confirm: 'NewSecret123',
      });
    });
    expect(await screen.findByRole('heading', { name: 'Sign-in page' })).toBeInTheDocument();
    expect(localStorage.getItem('greenloop_token')).toBeNull();
  });

  it('handles profile name editing and calls updateUser', async () => {
    const updatedUser: User = { ...mockUser, name: 'Alex Green Eco' };
    vi.mocked(authService.updateProfile).mockResolvedValueOnce(updatedUser);

    renderProfilePage();

    const editBtn = screen.getByRole('button', { name: 'Edit' });
    fireEvent.click(editBtn);

    const nameInput = screen.getByDisplayValue('Alex Eco');
    fireEvent.change(nameInput, { target: { value: 'Alex Green Eco' } });

    const saveBtn = screen.getByRole('button', { name: 'Save' });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(authService.updateProfile).toHaveBeenCalledWith('test-token', {
        name: 'Alex Green Eco',
      });
      expect(updateUserMock).toHaveBeenCalledWith(updatedUser);
    });
  });

  it('rejects a name that becomes too short after trimming', async () => {
    renderProfilePage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByDisplayValue('Alex Eco'), { target: { value: ' a ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Name must be at least 2 characters.')).toBeInTheDocument();
    expect(authService.updateProfile).not.toHaveBeenCalled();
  });

  it('shows password-change API errors without closing the modal', async () => {
    vi.mocked(authService.changePassword).mockRejectedValueOnce(
      new Error('Incorrect current password.')
    );
    renderProfilePage();
    fireEvent.click(screen.getByRole('button', { name: 'Change Password' }));
    fireEvent.change(screen.getByLabelText('Current Password'), {
      target: { value: 'IncorrectPassword123!' },
    });
    fireEvent.change(screen.getByLabelText('New Password'), {
      target: { value: 'NewPassword456!' },
    });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), {
      target: { value: 'NewPassword456!' },
    });
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Change Password' })
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect current password.');
    expect(screen.getByRole('heading', { name: 'Change Password' })).toBeInTheDocument();
  });
});
