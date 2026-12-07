import { ReportPhoto } from '../../components/media/ReportPhoto';
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Calendar, MapPin, Tag, Flag, Truck } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { reportService } from '../../services/reportService';
import { StatusBadge } from '../../components/common/StatusBadge';
import { PriorityBadge } from '../../components/common/PriorityBadge';
import { RequestPickupModal } from './RequestPickupModal';
import type { WasteReport } from '../../types/report';
import type { Pickup } from '../../types/pickup';
import './ReportDetail.css';

const CATEGORY_LABELS: Record<string, string> = {
  GENERAL: 'General Waste', PLASTIC: 'Plastic', PAPER: 'Paper', GLASS: 'Glass',
  METAL: 'Metal', E_WASTE: 'Electronic Waste', ORGANIC: 'Organic', HAZARDOUS: 'Hazardous', OTHER: 'Other',
};


function statusForBadge(status: string): 'healthy' | 'degraded' | 'unhealthy' {
  if (status === 'RESOLVED') return 'healthy';
  if (status === 'REJECTED') return 'unhealthy';
  return 'degraded';
}

export const ReportDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { token } = useAuth();
  const navigate = useNavigate();
  const [report, setReport] = useState<WasteReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [pickupModalReportId, setPickupModalReportId] = useState<number | null>(null);
  const [pickupSuccess, setPickupSuccess] = useState<{ reportId: number; pickupId: number } | null>(null);

  useEffect(() => {
    if (!token || !id) return;
    let isMounted = true;

    async function fetchReport() {
      const numId = Number(id);
      setLoading(true);
      setError(null);
      setReport(null);
      if (!Number.isSafeInteger(numId) || numId <= 0) {
        if (isMounted) {
          setError('Invalid report ID.');
          setLoading(false);
        }
        return;
      }
      try {
        setLoading(true);
        const data = await reportService.getReport(token!, numId);
        if (isMounted) {
          setReport(data);
          setError(null);
        }
      } catch (err) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : 'Failed to load report.');
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    fetchReport();

    return () => {
      isMounted = false;
    };
  }, [token, id, retryCount]);

  const handlePickupSuccess = (pickup: Pickup) => {
    if (!report) return;
    setPickupModalReportId(null);
    setPickupSuccess({ reportId: report.id, pickupId: pickup.id });
  };

  const isEligibleForPickup = report && ['SUBMITTED', 'UNDER_REVIEW', 'ACCEPTED'].includes(report.status);
  const canRetry = Boolean(id && Number.isSafeInteger(Number(id)) && Number(id) > 0);
  const pickupSuccessMsg = report && pickupSuccess?.reportId === report.id
    ? `Pickup request #${pickupSuccess.pickupId} has been submitted! You can track it in My Pickups.`
    : null;

  if (loading) {
    return (
      <div className="loading-state" aria-live="polite">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading report...</p>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="detail-error">
        <div className="error-state" role="alert"><p>{error || 'Report not found.'}</p></div>
        {canRetry && (
          <button
            className="btn btn-outline btn-md back-link"
            onClick={() => setRetryCount(attempt => attempt + 1)}
          >
            Retry
          </button>
        )}
        <Link to="/reports" className="btn btn-outline btn-md back-link">← Back to Reports</Link>
      </div>
    );
  }

  return (
    <div className="report-detail-page">
      <div className="detail-header">
        <button className="btn btn-ghost btn-sm back-btn" onClick={() => navigate('/reports')} aria-label="Back to reports">
          <ArrowLeft size={16} aria-hidden="true" />
          Back to Reports
        </button>
        <div className="detail-badges">
          <PriorityBadge priority={report.priority} />
          <StatusBadge status={statusForBadge(report.status)} label={report.status.replace('_', ' ')} />
        </div>
      </div>

      {pickupSuccessMsg && (
        <div className="pickup-success-banner" role="status">
          <Truck size={18} />
          <span>{pickupSuccessMsg}</span>
          <Link to="/pickups" className="banner-link">View Pickups →</Link>
        </div>
      )}

      <div className="detail-card">
        <div className="detail-title-row">
          <div>
            <h1 className="detail-title">{CATEGORY_LABELS[report.category]}</h1>
            <span className="detail-id">Report #{report.id}</span>
          </div>

          {isEligibleForPickup && !pickupSuccessMsg && (
            <button
              className="btn btn-primary btn-request-pickup"
              onClick={() => setPickupModalReportId(report.id)}
            >
              <Truck size={16} />
              Request Pickup
            </button>
          )}
        </div>

        <div className="detail-meta-grid">
          <div className="detail-meta-item">
            <Tag size={14} aria-hidden="true" />
            <span className="meta-label">Category</span>
            <span className="meta-value">{CATEGORY_LABELS[report.category]}</span>
          </div>
          <div className="detail-meta-item">
            <MapPin size={14} aria-hidden="true" />
            <span className="meta-label">Location</span>
            <span className="meta-value">{report.location}</span>
          </div>
          <div className="detail-meta-item">
            <Flag size={14} aria-hidden="true" />
            <span className="meta-label">Priority</span>
            <span className="meta-value">{report.priority}</span>
          </div>
          <div className="detail-meta-item">
            <Calendar size={14} aria-hidden="true" />
            <span className="meta-label">Submitted</span>
            <span className="meta-value">{new Date(report.created_at).toLocaleString()}</span>
          </div>
        </div>

        {report.description && (
          <div className="detail-section">
            <h2 className="detail-section-title">Description</h2>
            <p className="detail-description">{report.description}</p>
          </div>
        )}

        {report.image_path && (
          <div className="detail-section">
            <h2 className="detail-section-title">Photo</h2>
            <ReportPhoto reportId={report.id} token={token} className="detail-image" inline />
          </div>
        )}
      </div>

      {pickupModalReportId === report.id && (
        <RequestPickupModal
          reportId={report.id}
          reportLocation={report.location}
          onSuccess={handlePickupSuccess}
          onClose={() => setPickupModalReportId(null)}
        />
      )}
    </div>
  );
};
