import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
  registerCollector: vi.fn(),
}));

vi.mock('../context/useAuth', () => ({
  useAuth: () => ({ login: mocks.login }),
}));

vi.mock('../services/authService', () => ({
  authService: {
    register: mocks.register,
    registerCollector: mocks.registerCollector,
  },
}));

import { Register } from '../pages/auth/Register';

function fillRegistrationForm() {
  fireEvent.change(screen.getByLabelText('Full name'), {
    target: { value: 'Test Applicant' },
  });
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: 'applicant@example.com' },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'SecurePassword123!' },
  });
  fireEvent.change(screen.getByLabelText('Confirm password'), {
    target: { value: 'SecurePassword123!' },
  });
}

describe('Register', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps citizen registration immediate', async () => {
    const user = {
      id: 1,
      name: 'Test Applicant',
      email: 'applicant@example.com',
      role: 'CITIZEN' as const,
      is_active: true,
      created_at: '2026-12-03T00:00:00Z',
    };
    mocks.register.mockResolvedValue({ access_token: 'citizen-token', user });

    render(
      <MemoryRouter>
        <Register />
      </MemoryRouter>,
    );
    fillRegistrationForm();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(mocks.login).toHaveBeenCalledWith('citizen-token', user));
    expect(mocks.registerCollector).not.toHaveBeenCalled();
  });

  it('shows pending approval and does not create an authenticated collector session', async () => {
    mocks.registerCollector.mockResolvedValue({
      message: 'Collector registration submitted. Your account is pending administrator approval.',
    });

    render(
      <MemoryRouter>
        <Register />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Waste Collector/ }));
    fillRegistrationForm();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Collector registration submitted. Your account is pending administrator approval.',
    );
    expect(mocks.login).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });
});
