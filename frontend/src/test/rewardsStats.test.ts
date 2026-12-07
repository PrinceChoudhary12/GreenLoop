import { describe, it, expect } from 'vitest';
import type { ActivityLogItem } from '../types/activity';
import {
  buildRewardHistory,
  computeActivityStreaks,
  computeStats,
} from '../pages/rewards/rewardsStats';

const event = (
  overrides: Partial<ActivityLogItem> = {}
): ActivityLogItem => ({
  id: 1,
  actor_id: 1,
  actor_name: 'Jane Citizen',
  actor_role: 'CITIZEN',
  action: 'REPORT_CREATED',
  entity_type: 'report',
  entity_id: 10,
  target_user_id: null,
  target_user_name: null,
  details: null,
  created_at: '2026-11-29T10:00:00Z',
  ...overrides,
});

describe('computeStats', () => {
  it('awards 10 points for a report created by the citizen', () => {
    expect(computeStats([event()], 1)).toEqual({
      points: 10,
      reports: 1,
      pickups: 0,
    });
  });

  describe('reward history and activity streaks', () => {
    it('builds a newest-first ledger and deduplicates earned events', () => {
      const report = event({ created_at: '2026-11-29T10:00:00Z' });
      const pickup = event({
        id: 2,
        action: 'PICKUP_REQUESTED',
        entity_type: 'pickup',
        entity_id: 20,
        created_at: '2026-11-30T10:00:00Z',
      });

      expect(buildRewardHistory([report, pickup, report], 1)).toEqual([
        {
          id: 'PICKUP_REQUESTED:pickup:20',
          activityId: 2,
          label: 'Pickup requested',
          points: 5,
          entityId: 20,
          createdAt: '2026-11-30T10:00:00Z',
        },
        {
          id: 'REPORT_CREATED:report:10',
          activityId: 1,
          label: 'Waste report submitted',
          points: 10,
          entityId: 10,
          createdAt: '2026-11-29T10:00:00Z',
        },
      ]);
    });

    it('calculates current and longest streaks across distinct UTC days', () => {
      const dailyActivities = [
        event({ id: 1, created_at: '2026-11-28T10:00:00Z' }),
        event({ id: 2, entity_id: 11, created_at: '2026-11-29T10:00:00Z' }),
        event({ id: 3, entity_id: 12, created_at: '2026-11-29T12:00:00Z' }),
        event({ id: 4, entity_id: 13, created_at: '2026-11-30T10:00:00Z' }),
      ];

      expect(computeActivityStreaks(dailyActivities, 1, new Date('2026-11-30T16:00:00Z'))).toEqual({
        current: 3,
        longest: 3,
      });
      expect(computeActivityStreaks(dailyActivities, 1, new Date('2026-12-02T00:00:00Z'))).toEqual({
        current: 0,
        longest: 3,
      });
    });

    it('treats timezone-less activity timestamps as UTC across midnight and breaks gaps', () => {
      const activities = [
        event({ id: 1, created_at: '2026-11-26T12:00:00Z' }),
        event({ id: 2, entity_id: 11, created_at: '2026-11-28T23:50:00Z' }),
        event({ id: 3, entity_id: 12, created_at: '2026-11-29T00:10:00' }),
      ];

      expect(computeActivityStreaks(activities, 1, new Date('2026-11-29T00:15:00Z'))).toEqual({
        current: 2,
        longest: 2,
      });
      expect(computeActivityStreaks(activities, 1, new Date('2026-11-30T00:00:00Z'))).toEqual({
        current: 2,
        longest: 2,
      });
    });

    it('keeps yesterday active at the UTC day boundary and expires older streaks', () => {
      const yesterdayActivity = event({ created_at: '2026-11-28T23:59:00Z' });

      expect(computeActivityStreaks([yesterdayActivity], 1, new Date('2026-11-29T00:01:00Z'))).toEqual({
        current: 1,
        longest: 1,
      });
      expect(computeActivityStreaks([yesterdayActivity], 1, new Date('2026-11-30T00:00:00Z'))).toEqual({
        current: 0,
        longest: 1,
      });
    });
  });

  it('awards 5 points for a pickup requested by the citizen', () => {
    expect(computeStats([
      event({
        action: 'PICKUP_REQUESTED',
        entity_type: 'pickup',
        entity_id: 20,
      }),
    ], 1)).toEqual({
      points: 5,
      reports: 0,
      pickups: 1,
    });
  });

  it('awards 30 points when a collector completes the citizen pickup', () => {
    expect(computeStats([
      event({
        actor_id: 2,
        action: 'PICKUP_COMPLETED',
        entity_type: 'pickup',
        entity_id: 20,
        target_user_id: 1,
      }),
    ], 1)).toEqual({
      points: 30,
      reports: 0,
      pickups: 0,
    });
  });

  it('does not award points for another citizen’s report or pickup', () => {
    expect(computeStats([
      event({ actor_id: 2 }),
      event({
        id: 2,
        actor_id: 2,
        action: 'PICKUP_REQUESTED',
        entity_type: 'pickup',
        entity_id: 20,
      }),
      event({
        id: 3,
        actor_id: 2,
        action: 'PICKUP_COMPLETED',
        entity_type: 'pickup',
        entity_id: 21,
        target_user_id: 2,
      }),
    ], 1)).toEqual({
      points: 0,
      reports: 0,
      pickups: 0,
    });
  });

  it('does not award points twice for duplicate eligible events', () => {
    const report = event();
    const pickup = event({
      id: 2,
      action: 'PICKUP_REQUESTED',
      entity_type: 'pickup',
      entity_id: 20,
    });

    expect(computeStats([report, report, pickup, pickup], 1)).toEqual({
      points: 15,
      reports: 1,
      pickups: 1,
    });
  });

  it('does not award points for unrelated activity actions', () => {
    expect(computeStats([
      event({ action: 'PICKUP_ACCEPTED', entity_type: 'pickup' }),
      event({
        id: 2,
        action: 'PICKUP_IN_PROGRESS',
        entity_type: 'pickup',
      }),
      event({
        id: 3,
        action: 'REPORT_STATUS_UPDATED',
        entity_type: 'report',
      }),
    ], 1)).toEqual({
      points: 0,
      reports: 0,
      pickups: 0,
    });
  });

  it('returns zero stats when no user ID is available', () => {
    expect(computeStats([event()], undefined)).toEqual({
      points: 0,
      reports: 0,
      pickups: 0,
    });
  });
});
