import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rewardsService } from '../services/rewardsService';

describe('rewardsService', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('fetches the leaderboard with bearer auth and pagination', async () => {
    const result = { entries: [], total: 0 };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => result,
    });
    globalThis.fetch = fetchMock;

    await expect(rewardsService.fetchLeaderboard('test-token', 20, 5)).resolves.toEqual(result);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/rewards/leaderboard?skip=20&limit=5');
    expect(options.headers.Authorization).toBe('Bearer test-token');
    expect(options.headers.Accept).toBe('application/json');
  });

  it('surfaces API errors and falls back when the response is not JSON', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ detail: 'Citizen access required' }),
    });
    await expect(rewardsService.fetchLeaderboard('test-token')).rejects.toThrow(
      'Citizen access required',
    );

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => {
        throw new Error('Invalid JSON');
      },
    });
    await expect(rewardsService.fetchLeaderboard('test-token')).rejects.toThrow(
      'Failed to fetch the rewards leaderboard.',
    );
  });
});
