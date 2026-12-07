import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from '../context/useAuth';
import { reportService } from '../services/reportService';
import { Reports } from '../pages/citizen/Reports';
import type { User } from '../types/auth';
import type { WasteReport } from '../types/report';

const user: User = {
  id: 1,
  name: 'Test Citizen',
  email: 'citizen@example.com',
  role: 'CITIZEN',
  is_active: true,
  created_at: new Date().toISOString(),
};

const report = (id: number): WasteReport => ({
  id,
  user_id: user.id,
  category: 'PLASTIC',
  description: `Plastic waste report ${id}`,
  location: `Location ${id}`,
  status: 'SUBMITTED',
  priority: 'MEDIUM',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

function renderReports() {
  return render(
    <MemoryRouter>
      <AuthContext.Provider
        value={{
          user,
          token: 'test-token',
          isAuthenticated: true,
          isLoading: false,
          login: vi.fn(),
          logout: vi.fn(),
          updateUser: vi.fn(),
        }}
      >
        <Reports />
      </AuthContext.Provider>
    </MemoryRouter>
  );
}

describe('Reports page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('paginates reports and can retry a failed page', async () => {
    const firstPage = Array.from({ length: 50 }, (_, index) => report(index + 1));
    const getReports = vi.spyOn(reportService, 'getReports')
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new Error('Page request failed'))
      .mockResolvedValueOnce([report(51)]);

    renderReports();

    expect(await screen.findByText('Location 50')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more reports' }));
    expect(await screen.findByText('Page request failed')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry loading more' }));

    await waitFor(() => {
      expect(getReports).toHaveBeenLastCalledWith('test-token', 50, 50);
      expect(screen.getByText('Location 51')).toBeInTheDocument();
    });
  });

  it('shows an empty state and retries a failed initial request', async () => {
    const getReports = vi.spyOn(reportService, 'getReports')
      .mockRejectedValueOnce(new Error('Network unavailable'))
      .mockResolvedValueOnce([]);

    renderReports();

    expect(await screen.findByText('Network unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('No reports yet')).toBeInTheDocument();
    expect(getReports).toHaveBeenCalledTimes(2);
  });
});
