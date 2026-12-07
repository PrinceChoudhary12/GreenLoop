import type { RewardsLeaderboardResponse } from '../types/rewards';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

interface ApiError {
  detail?: unknown;
  message?: unknown;
  error?: { message?: unknown };
}

export const rewardsService = {
  async fetchLeaderboard(
    token: string,
    skip = 0,
    limit = 10,
  ): Promise<RewardsLeaderboardResponse> {
    const params = new URLSearchParams({ skip: String(skip), limit: String(limit) });
    const response = await fetch(`${API_BASE}/api/v1/rewards/leaderboard?${params}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      let errorMessage = 'Failed to fetch the rewards leaderboard.';
      try {
        const data = (await response.json()) as ApiError;
        if (typeof data.error?.message === 'string') errorMessage = data.error.message;
        else if (typeof data.message === 'string') errorMessage = data.message;
        else if (typeof data.detail === 'string') errorMessage = data.detail;
      } catch {
        // Keep the endpoint-specific fallback when the error body is not JSON.
      }
      throw new Error(errorMessage);
    }

    return response.json() as Promise<RewardsLeaderboardResponse>;
  },
};
