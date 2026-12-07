import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { reportService } from '../../services/reportService';
import { StatusBadge } from '../../components/common/StatusBadge';
import { PriorityBadge } from '../../components/common/PriorityBadge';
import type { WasteReport } from '../../types/report';
import './Reports.css';

const PAGE_SIZE = 50;

const CATEGORY_LABELS: Record<string, string> = {
  GENERAL: 'General Waste', PLASTIC: 'Plastic', PAPER: 'Paper', GLASS: 'Glass',
  METAL: 'Metal', E_WASTE: 'E-Waste', ORGANIC: 'Organic', HAZARDOUS: 'Hazardous', OTHER: 'Other',
};

function statusForBadge(status: string): 'healthy' | 'degraded' | 'unhealthy' {
  if (status === 'RESOLVED') return 'healthy';
  if (status === 'REJECTED') return 'unhealthy';
  return 'degraded';
}

export const Reports: React.FC = () => {
  const { token } = useAuth();
  const [reports, setReports] = useState<WasteReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const latestRequest = useRef(0);

  const loadReports = useCallback(async (skip = 0, append = false) => {
    const requestId = ++latestRequest.current;
    if (!token) {
      setReports([]);
      setLoading(false);
      setHasMore(false);
      return;
    }

    if (append) {
      setLoadingMore(true);
      setLoadMoreError(null);
    } else {
      setLoading(true);
      setError(null);
      setLoadMoreError(null);
    }

    try {
      const page = await reportService.getReports(token, skip, PAGE_SIZE);
      if (requestId === latestRequest.current) {
        setReports(currentReports => append ? [...currentReports, ...page] : page);
        setHasMore(page.length === PAGE_SIZE);
      }
    } catch (err: unknown) {
      if (requestId === latestRequest.current) {
        const message = err instanceof Error ? err.message : 'Failed to load reports.';
        if (append) {
          setLoadMoreError(message);
        } else {
          setError(message);
        }
      }
    } finally {
      if (requestId === latestRequest.current) {
        if (append) {
          setLoadingMore(false);
        } else {
          setLoading(false);
        }
      }
    }
  }, [token]);

  useEffect(() => {
    let isMounted = true;
    if (!token) return;

    const requestId = ++latestRequest.current;
    reportService.getReports(token, 0, PAGE_SIZE)
      .then(page => {
        if (isMounted && requestId === latestRequest.current) {
          setReports(page);
          setHasMore(page.length === PAGE_SIZE);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (isMounted && requestId === latestRequest.current) {
          setError(err instanceof Error ? err.message : 'Failed to load reports.');
        }
      })
      .finally(() => {
        if (isMounted && requestId === latestRequest.current) {
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
      latestRequest.current += 1;
    };
  }, [token]);

  return (
    <div className="reports-page">
      <div className="reports-header">
        <div>
          <h1 className="page-title">My Reports</h1>
          <p className="page-subtitle">All waste reports you have submitted to GreenLoop.</p>
        </div>
        <div className="reports-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => void loadReports()} disabled={loading || loadingMore} aria-label="Refresh reports">
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
          </button>
          <Link to="/report-waste" className="btn btn-primary btn-md reports-cta">
            <Plus size={16} aria-hidden="true" />
            New Report
          </Link>
        </div>
      </div>

      {loading && (
        <div className="loading-state" aria-live="polite">
          <div className="loading-spinner" aria-hidden="true" />
          <p>Loading reports...</p>
        </div>
      )}

      {!loading && error && (
        <div className="error-state" role="alert">
          <p>{error}</p>
          <button className="btn btn-ghost btn-sm" onClick={() => void loadReports()}>Retry</button>
        </div>
      )}

      {!loading && !error && reports.length === 0 && (
        <div className="empty-state">
          <div className="empty-icon">🗂️</div>
          <h2>No reports yet</h2>
          <p>Start contributing to a cleaner community by submitting your first waste report.</p>
          <Link to="/report-waste" className="btn btn-primary btn-md">Report Waste</Link>
        </div>
      )}

      {!loading && !error && reports.length > 0 && (
        <div className="reports-table-wrap">
          <table className="reports-table" aria-label="My waste reports">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Category</th>
                <th scope="col">Location</th>
                <th scope="col">Priority</th>
                <th scope="col">Status</th>
                <th scope="col">Date</th>
                <th scope="col"><span className="sr-only">View</span></th>
              </tr>
            </thead>
            <tbody>
              {reports.map(r => (
                <tr key={r.id} className="report-row">
                  <td className="report-id">{r.id}</td>
                  <td className="report-cat">{CATEGORY_LABELS[r.category]}</td>
                  <td className="report-loc">{r.location}</td>
                  <td><PriorityBadge priority={r.priority} /></td>
                  <td><StatusBadge status={statusForBadge(r.status)} label={r.status.replace('_', ' ')} /></td>
                  <td className="report-date">{new Date(r.created_at).toLocaleDateString()}</td>
                  <td>
                    <Link to={`/reports/${r.id}`} className="view-link" aria-label={`View report #${r.id}`}>View →</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loadMoreError && (
            <div className="error-state" role="alert">
              <p>{loadMoreError}</p>
            </div>
          )}
          {hasMore && (
            <div className="reports-pagination">
              <button
                className="btn btn-ghost btn-md"
                onClick={() => void loadReports(reports.length, true)}
                disabled={loadingMore}
              >
                {loadingMore ? 'Loading...' : loadMoreError ? 'Retry loading more' : 'Load more reports'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
