import React, { useEffect, useState, useCallback } from 'react';
import {
  Award,
  Zap,
  Trophy,
  ShieldCheck,
  FileText,
  Truck,
  CheckCircle2,
  Clock,
  RefreshCw,
  Flame,
  Medal,
} from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { activityService } from '../../services/activityService';
import { rewardsService } from '../../services/rewardsService';
import type { ActivityLogItem } from '../../types/activity';
import type { RewardsLeaderboardEntry } from '../../types/rewards';
import {
  buildRewardHistory,
  computeActivityStreaks,
  computeStats,
  parseRewardTimestamp,
} from './rewardsStats';
import './RewardsPage.css';

// ── Badge definitions (earned once thresholds are met) ─────────────────────
interface BadgeDef {
  id: string;
  icon: React.ReactNode;
  label: string;
  description: string;
  threshold: number;
  unit: 'points' | 'reports' | 'pickups';
  color: string;
}

const BADGE_DEFS: BadgeDef[] = [
  {
    id: 'first_report',
    icon: <FileText size={22} />,
    label: 'First Reporter',
    description: 'Submitted your first waste report',
    threshold: 1,
    unit: 'reports',
    color: '#4ade80',
  },
  {
    id: 'eco_starter',
    icon: <Zap size={22} />,
    label: 'Eco Starter',
    description: 'Earned 25 eco-points',
    threshold: 25,
    unit: 'points',
    color: '#facc15',
  },
  {
    id: 'active_citizen',
    icon: <ShieldCheck size={22} />,
    label: 'Active Citizen',
    description: 'Submitted 5 waste reports',
    threshold: 5,
    unit: 'reports',
    color: '#60a5fa',
  },
  {
    id: 'first_pickup',
    icon: <Truck size={22} />,
    label: 'Pickup Pioneer',
    description: 'Requested your first waste pickup',
    threshold: 1,
    unit: 'pickups',
    color: '#f472b6',
  },
  {
    id: 'eco_champion',
    icon: <Trophy size={22} />,
    label: 'Eco Champion',
    description: 'Earned 100 eco-points',
    threshold: 100,
    unit: 'points',
    color: '#fb923c',
  },
  {
    id: 'community_hero',
    icon: <CheckCircle2 size={22} />,
    label: 'Community Hero',
    description: 'Submitted 10 waste reports',
    threshold: 10,
    unit: 'reports',
    color: '#a78bfa',
  },
];

// ── Helpers ─────────────────────────────────────────────────────────────────
function tier(points: number): { label: string; next: number; color: string } {
  if (points < 25) return { label: 'Seedling 🌱', next: 25, color: '#4ade80' };
  if (points < 100) return { label: 'Sprout 🌿', next: 100, color: '#22d3ee' };
  if (points < 250) return { label: 'Guardian 🛡️', next: 250, color: '#60a5fa' };
  if (points < 500) return { label: 'Champion 🏆', next: 500, color: '#f59e0b' };
  return { label: 'Legend 🌟', next: Infinity, color: '#c084fc' };
}

function formatRewardDate(value: string): string {
  const date = new Date(parseRewardTimestamp(value));
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

// ── Component ────────────────────────────────────────────────────────────────
export const RewardsPage: React.FC = () => {
  const { user, token } = useAuth();
  const isCitizen = user?.role === 'CITIZEN';
  const [activities, setActivities] = useState<ActivityLogItem[]>([]);
  const [loading, setLoading] = useState(Boolean(token && isCitizen));
  const [error, setError] = useState<string | null>(null);
  const [leaderboard, setLeaderboard] = useState<RewardsLeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(Boolean(token && isCitizen));
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);

  const loadActivity = useCallback(async () => {
    if (!token || !isCitizen) {
      return;
    }

    try {
      const pageSize = 100;
      let skip = 0;
      let total = Infinity;
      const allActivities: ActivityLogItem[] = [];

      while (skip < total) {
        const res = await activityService.fetchCitizenActivity(token, skip, pageSize);
        allActivities.push(...res.items);
        total = res.total;

        if (res.items.length === 0) break;
        skip += res.items.length;
      }

      setActivities(allActivities);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load activity data.');
    } finally {
      setLoading(false);
    }
  }, [isCitizen, token]);

  const loadLeaderboard = useCallback(async () => {
    if (!token || !isCitizen) {
      return;
    }

    try {
      const response = await rewardsService.fetchLeaderboard(token);
      setLeaderboard(response.entries);
    } catch (err: unknown) {
      setLeaderboardError(
        err instanceof Error ? err.message : 'Failed to load the community leaderboard.',
      );
    } finally {
      setLeaderboardLoading(false);
    }
  }, [isCitizen, token]);

  const refresh = useCallback(() => {
    setLoading(isCitizen);
    setError(null);
    setLeaderboardLoading(isCitizen);
    setLeaderboardError(null);
    void loadActivity();
    void loadLeaderboard();
  }, [isCitizen, loadActivity, loadLeaderboard]);

  const retryLeaderboard = useCallback(() => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    void loadLeaderboard();
  }, [loadLeaderboard]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      void loadActivity();
      void loadLeaderboard();
    });
    return () => {
      active = false;
    };
  }, [loadActivity, loadLeaderboard]);

  const { points, reports, pickups } = computeStats(activities, user?.id);
  const streaks = computeActivityStreaks(activities, user?.id);
  const rewardHistory = buildRewardHistory(activities, user?.id);
  const currentTier = tier(points);
  const progress = currentTier.next === Infinity ? 100 : Math.min(100, Math.round((points / currentTier.next) * 100));
  const earnedBadges = BADGE_DEFS.filter(b => {
    if (b.unit === 'points') return points >= b.threshold;
    if (b.unit === 'reports') return reports >= b.threshold;
    if (b.unit === 'pickups') return pickups >= b.threshold;
    return false;
  });

  return (
    <div className="rewards-page-container">
      <div className="rewards-hero-card">
        <div className="rewards-icon-badge">
          <Award size={36} />
        </div>
        <h1 className="rewards-page-title">Eco Rewards &amp; Impact Badges</h1>
        <p className="rewards-page-subtitle">
          Earn eco-points by reporting waste and requesting pickups. Points are calculated from your recorded activity history.
        </p>

        {/* Stats grid */}
        {!isCitizen ? (
          <div className="rewards-status-banner" role="status">
            <ShieldCheck size={20} className="banner-icon" />
            <div className="banner-content">
              <strong>Citizen rewards are unavailable for this account</strong>
              <span>Eco-points, streaks, and badges are available to citizen accounts.</span>
            </div>
          </div>
        ) : loading ? (
          <div className="rewards-loading">
            <RefreshCw size={20} className="spin" />
            <span>Loading your rewards…</span>
          </div>
        ) : error ? (
          <div className="rewards-error" role="alert">
            <p>{error}</p>
            <button className="btn btn-ghost btn-sm" onClick={refresh}>Retry</button>
          </div>
        ) : (
          <>
            {/* Tier card */}
            <div className="rewards-tier-card" style={{ borderColor: currentTier.color }}>
              <div className="tier-label">
                {currentTier.label}
              </div>
              <div className="tier-points">
                <span className="points-value">{points}</span>
                <span className="points-unit">eco-points</span>
              </div>
              {currentTier.next !== Infinity && (
                <div className="tier-progress-wrap">
                  <div className="tier-progress-bar">
                    <div
                      className="tier-progress-fill"
                      style={{ width: `${progress}%`, background: currentTier.color }}
                    />
                  </div>
                  <span className="tier-progress-label">
                    {points} / {currentTier.next} to next tier
                  </span>
                </div>
              )}
            </div>

            {/* Quick stats */}
            <div className="rewards-stats-row">
              <div className="rewards-stat">
                <FileText size={18} />
                <span className="stat-val">{reports}</span>
                <span className="stat-lbl">Reports Filed</span>
              </div>
              <div className="rewards-stat">
                <Truck size={18} />
                <span className="stat-val">{pickups}</span>
                <span className="stat-lbl">Pickups Requested</span>
              </div>
              <div className="rewards-stat">
                <Zap size={18} />
                <span className="stat-val">{points}</span>
                <span className="stat-lbl">Total Points</span>
              </div>
            </div>

            <section className="rewards-streak-section" aria-label="Activity streaks">
              <div className="rewards-streak-card">
                <Flame size={20} />
                <div>
                  <strong>{streaks.current} day{streaks.current === 1 ? '' : 's'}</strong>
                  <span>Current streak</span>
                </div>
              </div>
              <div className="rewards-streak-card">
                <Medal size={20} />
                <div>
                  <strong>{streaks.longest} day{streaks.longest === 1 ? '' : 's'}</strong>
                  <span>Longest streak</span>
                </div>
              </div>
            </section>

            <section className="rewards-history-section" aria-labelledby="rewards-history-title">
              <div className="rewards-section-heading">
                <div>
                  <h3 id="rewards-history-title">Points history</h3>
                  <p>Your latest points earned from recorded activity</p>
                </div>
              </div>
              {rewardHistory.length === 0 ? (
                <p className="rewards-empty-state">Your points history will appear here when you earn points.</p>
              ) : (
                <ul className="rewards-history-list">
                  {rewardHistory.slice(0, 10).map(item => (
                    <li key={item.id}>
                      <span className="history-activity-icon"><Zap size={16} /></span>
                      <span className="history-activity-copy">
                        <strong>{item.label}</strong>
                        <small>{formatRewardDate(item.createdAt)}</small>
                      </span>
                      <strong className="history-points">+{item.points}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rewards-leaderboard-section" aria-labelledby="rewards-leaderboard-title">
              <div className="rewards-section-heading">
                <div>
                  <h3 id="rewards-leaderboard-title">Community leaderboard</h3>
                  <p>Top citizens ranked by points earned</p>
                </div>
              </div>
              {leaderboardLoading ? (
                <div className="rewards-inline-loading">
                  <RefreshCw size={16} className="spin" />
                  <span>Loading leaderboard…</span>
                </div>
              ) : leaderboardError ? (
                <div className="rewards-inline-error" role="alert">
                  <span>{leaderboardError}</span>
                  <button className="btn btn-ghost btn-sm" onClick={retryLeaderboard}>Retry</button>
                </div>
              ) : leaderboard.length === 0 ? (
                <p className="rewards-empty-state">The leaderboard will appear when citizens earn points.</p>
              ) : (
                <ol className="rewards-leaderboard-list">
                  {leaderboard.map(entry => (
                    <li key={entry.user_id}>
                      <span className="leaderboard-rank">{entry.rank}</span>
                      <span className="leaderboard-name">{entry.name}</span>
                      <strong>{entry.points} pts</strong>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {/* Point guide */}
            <div className="rewards-point-guide">
              <h3>How to Earn Points</h3>
              <ul>
                <li><span className="pts">+10</span> Submit a waste report</li>
                <li><span className="pts">+5</span> Request a pickup</li>
                <li><span className="pts">+30</span> Pickup completed by collector</li>
              </ul>
            </div>

            {/* Badges */}
            <div className="rewards-badges-section">
              <h3>Your Badges
                <span className="badge-count">{earnedBadges.length}/{BADGE_DEFS.length}</span>
              </h3>
              <div className="rewards-preview-grid">
                {BADGE_DEFS.map(badge => {
                  const earned = earnedBadges.some(b => b.id === badge.id);
                  return (
                    <div
                      key={badge.id}
                      className={`preview-tier-card ${earned ? 'badge-earned' : 'badge-locked'}`}
                      style={earned ? { borderColor: badge.color } : {}}
                      aria-label={earned ? `Earned: ${badge.label}` : `Locked: ${badge.label}`}
                    >
                      <span className="tier-icon" style={earned ? { color: badge.color } : {}}>
                        {badge.icon}
                      </span>
                      <h3>{badge.label}</h3>
                      <p>{badge.description}</p>
                      {!earned && (
                        <span className="badge-lock-label">
                          <Clock size={12} /> Not yet earned
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        <div className="rewards-card-footer">
          <span>Logged in as <strong>{user?.name}</strong> ({user?.role})</span>
          {!loading && isCitizen && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={refresh}
              aria-label="Refresh eco-points and leaderboard"
              disabled={loading || leaderboardLoading}
            >
              <RefreshCw size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
