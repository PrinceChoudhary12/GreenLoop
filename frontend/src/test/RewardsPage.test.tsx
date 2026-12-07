import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/useAuth';
import { RewardsPage } from '../pages/rewards/RewardsPage';
import { activityService } from '../services/activityService';
import { rewardsService } from '../services/rewardsService';
import type { User } from '../types/auth';

vi.mock('../services/activityService', () => ({
  activityService: { fetchCitizenActivity: vi.fn() },
}));

vi.mock('../services/rewardsService', () => ({
  rewardsService: { fetchLeaderboard: vi.fn() },
}));

const citizen: User = {
  id: 1,
  name: 'Jane Citizen',
  email: 'jane@greenloop.local',
  role: 'CITIZEN',
  is_active: true,
  created_at: '2026-01-15T10:00:00Z',
};

const collector: User = { ...citizen, id: 2, role: 'COLLECTOR' };
const admin: User = { ...citizen, id: 3, role: 'ADMIN' };

function renderRewardsPage(user: User) {
  return render(
    <AuthContext.Provider
      value={{
        user,
        token: 'test-token',
        isAuthenticated: true,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
      }}
    >
      <RewardsPage />
    </AuthContext.Provider>,
  );
}

describe('RewardsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders points history and community leaderboard data', async () => {
    vi.mocked(activityService.fetchCitizenActivity).mockResolvedValue({
      items: [{
        id: 1,
        actor_id: citizen.id,
        actor_name: citizen.name,
        actor_role: 'CITIZEN',
        action: 'REPORT_CREATED',
        entity_type: 'report',
        entity_id: 12,
        target_user_id: null,
        target_user_name: null,
        details: null,
        created_at: new Date().toISOString(),
      }],
      total: 1,
    });
    vi.mocked(rewardsService.fetchLeaderboard).mockResolvedValue({
      total: 1,
      entries: [{
        rank: 1,
        user_id: 8,
        name: 'Avery Green',
        points: 90,
        reports: 6,
        pickups: 2,
        completed_pickups: 1,
      }],
    });

    renderRewardsPage(citizen);

    expect(await screen.findByText('Waste report submitted')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Community leaderboard' })).toBeInTheDocument();
    expect(screen.getByText('Avery Green')).toBeInTheDocument();
    expect(screen.getByText('90 pts')).toBeInTheDocument();
    expect(rewardsService.fetchLeaderboard).toHaveBeenCalledWith('test-token');
  });

  it('shows a useful empty state when the citizen has no reward activity', async () => {
    vi.mocked(activityService.fetchCitizenActivity).mockResolvedValue({ items: [], total: 0 });
    vi.mocked(rewardsService.fetchLeaderboard).mockResolvedValue({ entries: [], total: 0 });

    renderRewardsPage(citizen);

    expect(await screen.findByText('Your points history will appear here when you earn points.'))
      .toBeInTheDocument();
    expect(screen.getByText('The leaderboard will appear when citizens earn points.'))
      .toBeInTheDocument();
  });

  it('shows personal and leaderboard loading states while their requests are pending', async () => {
    vi.mocked(activityService.fetchCitizenActivity).mockResolvedValue({ items: [], total: 0 });
    vi.mocked(rewardsService.fetchLeaderboard).mockImplementation(
      () => new Promise(() => {}),
    );

    renderRewardsPage(citizen);

    expect(screen.getByText('Loading your rewards…')).toBeInTheDocument();
    expect(await screen.findByText('Loading leaderboard…')).toBeInTheDocument();
  });

  it('explains collector eligibility without calling citizen rewards endpoints', async () => {
    renderRewardsPage(collector);

    expect(await screen.findByText(/Citizen rewards are unavailable/)).toBeInTheDocument();
    await waitFor(() => {
      expect(activityService.fetchCitizenActivity).not.toHaveBeenCalled();
      expect(rewardsService.fetchLeaderboard).not.toHaveBeenCalled();
    });
  });

  it('does not send administrators to citizen-only rewards endpoints', async () => {
    renderRewardsPage(admin);

    expect(await screen.findByText(/Citizen rewards are unavailable/)).toBeInTheDocument();
    await waitFor(() => {
      expect(activityService.fetchCitizenActivity).not.toHaveBeenCalled();
      expect(rewardsService.fetchLeaderboard).not.toHaveBeenCalled();
    });
  });

  it('allows retrying failed personal activity requests', async () => {
    vi.mocked(activityService.fetchCitizenActivity)
      .mockRejectedValueOnce(new Error('Activity service unavailable'))
      .mockResolvedValueOnce({ items: [], total: 0 });
    vi.mocked(rewardsService.fetchLeaderboard).mockResolvedValue({ entries: [], total: 0 });

    renderRewardsPage(citizen);

    expect(await screen.findByText('Activity service unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(activityService.fetchCitizenActivity).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Your points history will appear here when you earn points.'))
        .toBeInTheDocument();
    });
  });

  it('shows leaderboard failures and recovers when retried', async () => {
    vi.mocked(activityService.fetchCitizenActivity).mockResolvedValue({ items: [], total: 0 });
    vi.mocked(rewardsService.fetchLeaderboard)
      .mockRejectedValueOnce(new Error('Leaderboard unavailable'))
      .mockResolvedValueOnce({ entries: [], total: 0 });

    renderRewardsPage(citizen);

    expect(await screen.findByText('Leaderboard unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(rewardsService.fetchLeaderboard).toHaveBeenCalledTimes(2);
      expect(screen.getByText('The leaderboard will appear when citizens earn points.'))
        .toBeInTheDocument();
    });
  });
});
