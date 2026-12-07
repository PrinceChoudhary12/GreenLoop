import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthContext } from '../context/useAuth';
import { reportService } from '../services/reportService';
import { ReportDetail } from '../pages/citizen/ReportDetail';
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

const report: WasteReport = {
  id: 12,
  user_id: user.id,
  category: 'PLASTIC',
  description: 'Plastic waste outside the community hall.',
  location: 'Community Hall',
  status: 'SUBMITTED',
  priority: 'MEDIUM',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

describe('Report detail page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('retries a failed detail request and displays the report after recovery', async () => {
    const getReport = vi.spyOn(reportService, 'getReport')
      .mockRejectedValueOnce(new Error('Report service unavailable'))
      .mockResolvedValueOnce(report);

    render(
      <MemoryRouter initialEntries={['/reports/12']}>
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
          <Routes>
            <Route path="/reports/:id" element={<ReportDetail />} />
          </Routes>
        </AuthContext.Provider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Report service unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Plastic waste outside the community hall.')).toBeInTheDocument();
    expect(getReport).toHaveBeenLastCalledWith('test-token', 12);
  });
});
