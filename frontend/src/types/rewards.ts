export interface RewardsLeaderboardEntry {
  rank: number;
  user_id: number;
  name: string;
  points: number;
  reports: number;
  pickups: number;
  completed_pickups: number;
}

export interface RewardsLeaderboardResponse {
  entries: RewardsLeaderboardEntry[];
  total: number;
}
