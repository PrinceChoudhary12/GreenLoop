import type { ActivityLogItem } from '../../types/activity';

export interface RewardTransaction {
  id: string;
  activityId: number;
  label: string;
  points: number;
  entityId: number;
  createdAt: string;
}

export function parseRewardTimestamp(value: string): number {
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  return Date.parse(hasTimezone ? value : `${value}Z`);
}

function getPointValue(item: ActivityLogItem, userId: number): number {
  if (
    item.action === 'REPORT_CREATED' &&
    item.entity_type === 'report' &&
    item.actor_id === userId
  ) {
    return 10;
  }
  if (
    item.action === 'PICKUP_REQUESTED' &&
    item.entity_type === 'pickup' &&
    item.actor_id === userId
  ) {
    return 5;
  }
  if (
    item.action === 'PICKUP_COMPLETED' &&
    item.entity_type === 'pickup' &&
    item.target_user_id === userId
  ) {
    return 30;
  }
  return 0;
}

function getUniqueRewardEvents(items: ActivityLogItem[], userId: number): ActivityLogItem[] {
  const seen = new Set<string>();
  return items.filter(item => {
    if (getPointValue(item, userId) === 0) return false;
    const key = `${item.action}:${item.entity_type}:${item.entity_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function computeStats(items: ActivityLogItem[], userId?: number) {
  const reportIds = new Set<number>();
  const pickupIds = new Set<number>();
  let points = 0;

  if (userId === undefined || userId === null) {
    return { points, reports: 0, pickups: 0 };
  }

  for (const item of getUniqueRewardEvents(items, userId)) {
    const value = getPointValue(item, userId);
    points += value;
    if (item.action === 'REPORT_CREATED') {
      reportIds.add(item.entity_id);
    } else if (item.action === 'PICKUP_REQUESTED') {
      pickupIds.add(item.entity_id);
    }
  }

  return {
    points,
    reports: reportIds.size,
    pickups: pickupIds.size,
  };
}

export function buildRewardHistory(items: ActivityLogItem[], userId?: number): RewardTransaction[] {
  if (userId === undefined || userId === null) return [];

  const labels: Record<string, string> = {
    REPORT_CREATED: 'Waste report submitted',
    PICKUP_REQUESTED: 'Pickup requested',
    PICKUP_COMPLETED: 'Pickup completed',
  };

  return getUniqueRewardEvents(items, userId)
    .map(item => ({
      id: `${item.action}:${item.entity_type}:${item.entity_id}`,
      activityId: item.id,
      label: labels[item.action],
      points: getPointValue(item, userId),
      entityId: item.entity_id,
      createdAt: item.created_at,
    }))
    .sort((a, b) => parseRewardTimestamp(b.createdAt) - parseRewardTimestamp(a.createdAt));
}

export function computeActivityStreaks(
  items: ActivityLogItem[],
  userId?: number,
  now: Date = new Date(),
): { current: number; longest: number } {
  if (userId === undefined || userId === null) return { current: 0, longest: 0 };

  const activeDays = [...new Set(
    getUniqueRewardEvents(items, userId)
      .map(item => {
        const timestamp = parseRewardTimestamp(item.created_at);
        return Number.isNaN(timestamp) ? null : new Date(timestamp).toISOString().slice(0, 10);
      })
      .filter((day): day is string => day !== null),
  )].sort();

  if (activeDays.length === 0) return { current: 0, longest: 0 };

  let longest = 1;
  let run = 1;
  for (let index = 1; index < activeDays.length; index += 1) {
    const previous = Date.parse(`${activeDays[index - 1]}T00:00:00Z`);
    const current = Date.parse(`${activeDays[index]}T00:00:00Z`);
    if (current - previous === 24 * 60 * 60 * 1000) {
      run += 1;
      longest = Math.max(longest, run);
    } else {
      run = 1;
    }
  }

  const today = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const lastActiveDay = activeDays[activeDays.length - 1];
  if (lastActiveDay !== today && lastActiveDay !== yesterday) {
    return { current: 0, longest };
  }

  let current = 1;
  for (let index = activeDays.length - 1; index > 0; index -= 1) {
    const previous = Date.parse(`${activeDays[index - 1]}T00:00:00Z`);
    const day = Date.parse(`${activeDays[index]}T00:00:00Z`);
    if (day - previous !== 24 * 60 * 60 * 1000) break;
    current += 1;
  }

  return { current, longest };
}
