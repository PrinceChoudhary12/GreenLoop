import { ReportPhoto } from '../../components/media/ReportPhoto';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  BarChart3,
  Calendar,
  CheckCircle2,
  History,
  Inbox,
  Lock,
  PackageCheck,
  PlusCircle,
  Recycle,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { adminService } from '../../services/adminService';
import { pickupService } from '../../services/pickupService';
import { activityService } from '../../services/activityService';
import { recyclingCenterService } from '../../services/recyclingCenterService';
import { PriorityBadge } from '../../components/common/PriorityBadge';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ActivityTimeline } from '../../components/activity/ActivityTimeline';
import type { AdminMetrics, AdminReport, AdminUser, CollectorLookupItem } from '../../types/admin';
import type { ReportStatus } from '../../types/report';
import type { Pickup, PickupStatus } from '../../types/pickup';
import type { ActivityLogItem } from '../../types/activity';
import type { RecyclingCenter, RecyclingCenterCreate } from '../../types/recyclingCenter';
import './AdminDashboard.css';

const CATEGORY_LABELS: Record<string, string> = {
  GENERAL: 'General Waste',
  PLASTIC: 'Plastic',
  PAPER: 'Paper',
  GLASS: 'Glass',
  METAL: 'Metal',
  E_WASTE: 'E-Waste',
  ORGANIC: 'Organic',
  HAZARDOUS: 'Hazardous',
  OTHER: 'Other',
};

const ADMIN_PAGE_SIZE = 50;

function getStatusForBadge(status: string): 'healthy' | 'degraded' | 'unhealthy' {
  if (status === 'RESOLVED' || status === 'COMPLETED') return 'healthy';
  if (status === 'REJECTED' || status === 'CANCELLED') return 'unhealthy';
  return 'degraded';
}

export const AdminDashboard: React.FC = () => {
  const { token, user: currentUser } = useAuth();
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [collectors, setCollectors] = useState<CollectorLookupItem[]>([]);
  const [pickups, setPickups] = useState<Pickup[]>([]);
  const [activities, setActivities] = useState<ActivityLogItem[]>([]);

  const [activeTab, setActiveTab] = useState<'users' | 'reports' | 'pickups' | 'audit' | 'centers'>('users');
  const [loading, setLoading] = useState(true);
  const [loadingMoreTab, setLoadingMoreTab] = useState<string | null>(null);
  const [hasMoreUsers, setHasMoreUsers] = useState(false);
  const [hasMoreReports, setHasMoreReports] = useState(false);
  const [hasMorePickups, setHasMorePickups] = useState(false);
  const [hasMoreActivities, setHasMoreActivities] = useState(false);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // User filters
  const [userRoleFilter, setUserRoleFilter] = useState<string>('');
  const [userActiveFilter, setUserActiveFilter] = useState<string>('');
  const [userSearchQuery, setUserSearchQuery] = useState<string>('');

  // Report filters
  const [reportStatusFilter, setReportStatusFilter] = useState<string>('');
  const [reportCategoryFilter, setReportCategoryFilter] = useState<string>('');
  const [reportPriorityFilter, setReportPriorityFilter] = useState<string>('');
  const [reportSearchQuery, setReportSearchQuery] = useState<string>('');

  // Pickup filters
  const [pickupStatusFilter, setPickupStatusFilter] = useState<string>('');
  const [pickupSearchQuery, setPickupSearchQuery] = useState<string>('');

  // Audit Log filters
  const [auditActionFilter, setAuditActionFilter] = useState<string>('');
  const [auditEntityTypeFilter, setAuditEntityTypeFilter] = useState<string>('');

  // Assignment state modal / selection
  const [selectedReportForAssign, setSelectedReportForAssign] = useState<AdminReport | null>(null);
  const [selectedCollectorId, setSelectedCollectorId] = useState<number | ''>('');

  // Pickup Schedule / Assign Modal state
  const [selectedPickupForSchedule, setSelectedPickupForSchedule] = useState<Pickup | null>(null);
  const [scheduleDate, setScheduleDate] = useState<string>('');
  const [scheduleTimeSlot, setScheduleTimeSlot] = useState<string>('Morning (09:00 - 12:00)');
  const [scheduleCollectorId, setScheduleCollectorId] = useState<number | ''>('');
  const [scheduleNotes, setScheduleNotes] = useState<string>('');

  // Recycling Centers state
  const [centers, setCenters] = useState<RecyclingCenter[]>([]);
  const [centersLoading, setCentersLoading] = useState(false);
  const [centersError, setCentersError] = useState<string | null>(null);
  const [centerSearch, setCenterSearch] = useState('');
  const [centerShowModal, setCenterShowModal] = useState(false);
  const [centerEditTarget, setCenterEditTarget] = useState<RecyclingCenter | null>(null);
  const [centerForm, setCenterForm] = useState<RecyclingCenterCreate>({
    name: '', address: '', is_active: true,
  });
  const [centerSaving, setCenterSaving] = useState(false);
  const dataRequestRef = useRef(0);

  const loadCenters = useCallback(async () => {
    if (!token) return;
    setCentersLoading(true);
    setCentersError(null);
    try {
      const data = await recyclingCenterService.listCenters(token, { is_active: undefined, limit: 100 });
      setCenters(data);
    } catch (err: unknown) {
      setCentersError(err instanceof Error ? err.message : 'Failed to load recycling centers.');
    } finally {
      setCentersLoading(false);
    }
  }, [token]);

  const openCreateCenter = () => {
    setCenterEditTarget(null);
    setCenterForm({ name: '', address: '', is_active: true });
    setCenterShowModal(true);
  };

  const openEditCenter = (c: RecyclingCenter) => {
    setCenterEditTarget(c);
    setCenterForm({
      name: c.name,
      description: c.description || '',
      address: c.address,
      latitude: c.latitude ?? undefined,
      longitude: c.longitude ?? undefined,
      phone: c.phone || '',
      email: c.email || '',
      website: c.website || '',
      accepted_categories: c.accepted_categories || '',
      opening_hours: c.opening_hours || '',
      is_active: c.is_active,
    });
    setCenterShowModal(true);
  };

  const handleCenterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setCenterSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      if (centerEditTarget) {
        await recyclingCenterService.updateCenter(token, centerEditTarget.id, centerForm);
        setSuccessMessage(`Center "${centerForm.name}" updated successfully.`);
      } else {
        await recyclingCenterService.createCenter(token, centerForm);
        setSuccessMessage(`Center "${centerForm.name}" created successfully.`);
      }
      setCenterShowModal(false);
      await loadCenters();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save recycling center.');
    } finally {
      setCenterSaving(false);
    }
  };

  const handleDeactivateCenter = async (c: RecyclingCenter) => {
    if (!token) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await recyclingCenterService.deleteCenter(token, c.id);
      setSuccessMessage(`Center "${c.name}" deactivated.`);
      await loadCenters();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to deactivate center.');
    }
  };

  const loadAllData = useCallback(async () => {
    const requestId = ++dataRequestRef.current;
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMessage(null);
    try {
      const activeParam =
        userActiveFilter === 'ACTIVE'
          ? true
          : userActiveFilter === 'DEACTIVATED'
          ? false
          : undefined;

      const [m, u, r, c, p, a] = await Promise.all([
        adminService.getMetrics(token),
        adminService.getUsers(token, {
          role: userRoleFilter || undefined,
          is_active: activeParam,
          search: userSearchQuery.trim() || undefined,
          skip: 0,
          limit: ADMIN_PAGE_SIZE,
        }),
        adminService.getReports(token, {
          status: reportStatusFilter || undefined,
          category: reportCategoryFilter || undefined,
          priority: reportPriorityFilter || undefined,
          search: reportSearchQuery.trim() || undefined,
          skip: 0,
          limit: ADMIN_PAGE_SIZE,
        }),
        adminService.getCollectors(token),
        pickupService.getAdminPickups(token, {
          status: (pickupStatusFilter as PickupStatus) || undefined,
          search: pickupSearchQuery.trim() || undefined,
          skip: 0,
          limit: ADMIN_PAGE_SIZE,
        }),
        activityService.fetchAdminActivity(token, {
          action: auditActionFilter || undefined,
          entity_type: auditEntityTypeFilter || undefined,
          skip: 0,
          limit: ADMIN_PAGE_SIZE,
        }),
      ]);
      if (requestId === dataRequestRef.current) {
        setMetrics(m);
        setUsers(u);
        setReports(r);
        setCollectors(c);
        setPickups(p);
        setActivities(a.items);
        setHasMoreUsers(u.length === ADMIN_PAGE_SIZE);
        setHasMoreReports(r.length === ADMIN_PAGE_SIZE);
        setHasMorePickups(p.length === ADMIN_PAGE_SIZE);
        setHasMoreActivities(a.items.length === ADMIN_PAGE_SIZE);
      }
    } catch (err: unknown) {
      if (requestId === dataRequestRef.current) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load administrator data.');
      }
    } finally {
      if (requestId === dataRequestRef.current) setLoading(false);
    }
  }, [
    token,
    userRoleFilter,
    userActiveFilter,
    userSearchQuery,
    reportStatusFilter,
    reportCategoryFilter,
    reportPriorityFilter,
    reportSearchQuery,
    pickupStatusFilter,
    pickupSearchQuery,
    auditActionFilter,
    auditEntityTypeFilter,
  ]);

  const loadMoreUsers = async () => {
    if (!token || loadingMoreTab || !hasMoreUsers) return;
    const requestId = dataRequestRef.current;
    setLoadingMoreTab('users');
    try {
      const page = await adminService.getUsers(token, {
        role: userRoleFilter || undefined,
        is_active: userActiveFilter === 'ACTIVE' ? true : userActiveFilter === 'DEACTIVATED' ? false : undefined,
        search: userSearchQuery.trim() || undefined,
        skip: users.length,
        limit: ADMIN_PAGE_SIZE,
      });
      if (requestId === dataRequestRef.current) {
        setUsers(current => [...current, ...page]);
        setHasMoreUsers(page.length === ADMIN_PAGE_SIZE);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load more users.');
    } finally {
      setLoadingMoreTab(null);
    }
  };

  const loadMoreReports = async () => {
    if (!token || loadingMoreTab || !hasMoreReports) return;
    const requestId = dataRequestRef.current;
    setLoadingMoreTab('reports');
    try {
      const page = await adminService.getReports(token, {
        status: reportStatusFilter || undefined,
        category: reportCategoryFilter || undefined,
        priority: reportPriorityFilter || undefined,
        search: reportSearchQuery.trim() || undefined,
        skip: reports.length,
        limit: ADMIN_PAGE_SIZE,
      });
      if (requestId === dataRequestRef.current) {
        setReports(current => [...current, ...page]);
        setHasMoreReports(page.length === ADMIN_PAGE_SIZE);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load more reports.');
    } finally {
      setLoadingMoreTab(null);
    }
  };

  const loadMorePickups = async () => {
    if (!token || loadingMoreTab || !hasMorePickups) return;
    const requestId = dataRequestRef.current;
    setLoadingMoreTab('pickups');
    try {
      const page = await pickupService.getAdminPickups(token, {
        status: (pickupStatusFilter as PickupStatus) || undefined,
        search: pickupSearchQuery.trim() || undefined,
        skip: pickups.length,
        limit: ADMIN_PAGE_SIZE,
      });
      if (requestId === dataRequestRef.current) {
        setPickups(current => [...current, ...page]);
        setHasMorePickups(page.length === ADMIN_PAGE_SIZE);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load more pickups.');
    } finally {
      setLoadingMoreTab(null);
    }
  };

  const loadMoreActivities = async () => {
    if (!token || loadingMoreTab || !hasMoreActivities) return;
    const requestId = dataRequestRef.current;
    setLoadingMoreTab('audit');
    try {
      const page = await activityService.fetchAdminActivity(token, {
        action: auditActionFilter || undefined,
        entity_type: auditEntityTypeFilter || undefined,
        skip: activities.length,
        limit: ADMIN_PAGE_SIZE,
      });
      if (requestId === dataRequestRef.current) {
        setActivities(current => [...current, ...page.items]);
        setHasMoreActivities(page.items.length === ADMIN_PAGE_SIZE);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load more audit records.');
    } finally {
      setLoadingMoreTab(null);
    }
  };

  // Load centers when tab becomes active
  useEffect(() => {
    if (activeTab === 'centers') loadCenters();
  }, [activeTab, loadCenters]);

  useEffect(() => {
    void loadAllData();
    return () => {
      dataRequestRef.current += 1;
    };
  }, [loadAllData]);

  const handleToggleUserStatus = async (targetUser: AdminUser) => {
    if (!token) return;
    const nextStatus = !targetUser.is_active;
    setActionInProgress(`user-${targetUser.id}`);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await adminService.updateUserStatus(token, targetUser.id, nextStatus);
      setSuccessMessage(
        `User ${targetUser.name} (${targetUser.email}) is now ${nextStatus ? 'Activated' : 'Deactivated'}.`
      );
      await loadAllData();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update user status.');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleAssignCollector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedReportForAssign || !selectedCollectorId) return;
    setActionInProgress(`assign-${selectedReportForAssign.id}`);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const updated = await adminService.assignReport(
        token,
        selectedReportForAssign.id,
        Number(selectedCollectorId)
      );
      setSuccessMessage(`Report #${updated.id} successfully assigned to ${updated.collector_name}.`);
      setSelectedReportForAssign(null);
      setSelectedCollectorId('');
      await loadAllData();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to assign collector.');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleStatusOverride = async (reportId: number, targetStatus: ReportStatus) => {
    if (!token) return;
    setActionInProgress(`status-${reportId}`);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const updated = await adminService.updateReportStatus(token, reportId, targetStatus);
      setSuccessMessage(`Report #${updated.id} status updated to ${targetStatus.replace('_', ' ')}.`);
      await loadAllData();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to override report status.');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleSchedulePickupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedPickupForSchedule || !scheduleDate) return;
    setActionInProgress(`schedule-${selectedPickupForSchedule.id}`);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const updated = await pickupService.schedulePickup(token, selectedPickupForSchedule.id, {
        scheduled_date: scheduleDate,
        time_slot: scheduleTimeSlot,
        collector_id: scheduleCollectorId ? Number(scheduleCollectorId) : undefined,
        notes: scheduleNotes.trim() || undefined,
      });
      setSuccessMessage(
        `Pickup #${updated.id} scheduled for ${scheduleDate} (${scheduleTimeSlot})${
          updated.collector ? ` and assigned to ${updated.collector.name}` : ''
        }.`
      );
      setSelectedPickupForSchedule(null);
      setScheduleDate('');
      setScheduleCollectorId('');
      setScheduleNotes('');
      await loadAllData();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to schedule pickup.');
    } finally {
      setActionInProgress(null);
    }
  };

  return (
    <div className="admin-dashboard">
      {/* Executive Header */}
      <section className="admin-header">
        <div className="admin-greeting">
          <div className="admin-eyebrow">
            <span className="role-pill-admin">
              <ShieldCheck size={14} aria-hidden="true" /> Administrative Portal
            </span>
            <span className="admin-badge">System Root Access</span>
          </div>
          <h1 className="admin-title">System Administration</h1>
          <p className="admin-subtitle">
            Welcome, {currentUser?.name}. Monitor platform health, manage user accounts, and coordinate citywide collection operations.
          </p>
        </div>
        <div className="admin-header-actions">
          <Link
            to="/admin/analytics"
            className="btn btn-primary btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            aria-label="View Analytics Dashboard"
          >
            <BarChart3 size={14} aria-hidden="true" />
            Analytics Dashboard
          </Link>
          <button
            className="btn btn-secondary btn-sm refresh-btn"
            onClick={loadAllData}
            disabled={loading}
            aria-label="Refresh administrator metrics"
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
            Refresh
          </button>
        </div>
      </section>

      {/* KPI Ribbons */}
      <section className="admin-metrics-grid" aria-label="Systemwide metrics">
        <div className="metric-card">
          <div className="metric-icon-wrap icon-users">
            <Users size={22} aria-hidden="true" />
          </div>
          <div className="metric-body">
            <span className="metric-value">{metrics?.total_users ?? '—'}</span>
            <span className="metric-label">Total Users ({metrics?.total_citizens ?? 0} Citizens, {metrics?.total_collectors ?? 0} Collectors)</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon-wrap icon-active-users">
            <UserCheck size={22} aria-hidden="true" />
          </div>
          <div className="metric-body">
            <span className="metric-value">{metrics?.active_users ?? '—'}</span>
            <span className="metric-label">Active Users ({metrics?.deactivated_users ?? 0} Inactive)</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon-wrap icon-reports">
            <Inbox size={22} aria-hidden="true" />
          </div>
          <div className="metric-body">
            <span className="metric-value">{metrics?.total_reports ?? '—'}</span>
            <span className="metric-label">Total Reports ({metrics?.submitted_reports ?? 0} Pending)</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon-wrap icon-resolved">
            <Truck size={22} aria-hidden="true" />
          </div>
          <div className="metric-body">
            <span className="metric-value">{metrics?.total_pickups ?? '—'}</span>
            <span className="metric-label">Total Pickups ({metrics?.active_pickups ?? 0} Active)</span>
          </div>
        </div>
      </section>

      {/* Alerts */}
      {errorMessage && (
        <div className="admin-alert alert-error" role="alert">
          <AlertCircle size={18} />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div className="admin-alert alert-success" role="status">
          <CheckCircle2 size={18} />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Tabbed Workspace */}
      <section className="admin-workspace">
        <div className="admin-workspace-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={activeTab === 'users'}
            className={`admin-tab-btn ${activeTab === 'users' ? 'active' : ''}`}
            onClick={() => setActiveTab('users')}
          >
            <Users size={16} />
            User Directory
            <span className="tab-counter">{users.length}</span>
          </button>
          <button
            role="tab"
            aria-selected={activeTab === 'reports'}
            className={`admin-tab-btn ${activeTab === 'reports' ? 'active' : ''}`}
            onClick={() => setActiveTab('reports')}
          >
            <PackageCheck size={16} />
            Platform Waste Reports
            <span className="tab-counter">{reports.length}</span>
          </button>
          <button
            role="tab"
            aria-selected={activeTab === 'pickups'}
            className={`admin-tab-btn ${activeTab === 'pickups' ? 'active' : ''}`}
            onClick={() => setActiveTab('pickups')}
          >
            <Truck size={16} />
            Pickup Logistics
            <span className="tab-counter">{pickups.length}</span>
          </button>
          <button
            role="tab"
            id="admin-tab-audit"
            aria-selected={activeTab === 'audit'}
            className={`admin-tab-btn ${activeTab === 'audit' ? 'active' : ''}`}
            onClick={() => setActiveTab('audit')}
          >
            <History size={16} />
            System Audit Logs
            <span className="tab-counter">{activities.length}</span>
          </button>
          <button
            role="tab"
            id="admin-tab-centers"
            aria-selected={activeTab === 'centers'}
            className={`admin-tab-btn ${activeTab === 'centers' ? 'active' : ''}`}
            onClick={() => setActiveTab('centers')}
          >
            <Recycle size={16} />
            Recycling Centers
            <span className="tab-counter">{centers.length}</span>
          </button>
        </div>

        {/* Tab 1: User Directory */}
        {activeTab === 'users' && (
          <div className="tab-pane" role="tabpanel">
            <div className="filter-toolbar">
              <div className="search-box">
                <Search size={16} className="search-icon" />
                <input
                  type="text"
                  placeholder="Search user name or email..."
                  value={userSearchQuery}
                  onChange={e => setUserSearchQuery(e.target.value)}
                  className="filter-input"
                />
              </div>

              <div className="filter-group">
                <select
                  aria-label="User role"
                  value={userRoleFilter}
                  onChange={e => setUserRoleFilter(e.target.value)}
                  className="filter-select"
                >
                  <option value="">All Roles</option>
                  <option value="CITIZEN">Citizens</option>
                  <option value="COLLECTOR">Collectors</option>
                  <option value="ADMIN">Administrators</option>
                </select>

                <select
                  aria-label="User account status"
                  value={userActiveFilter}
                  onChange={e => setUserActiveFilter(e.target.value)}
                  className="filter-select"
                >
                  <option value="">All Statuses</option>
                  <option value="ACTIVE">Active Only</option>
                  <option value="DEACTIVATED">Deactivated Only</option>
                </select>
              </div>
            </div>

            {users.length === 0 ? (
              <div className="admin-empty-state">
                <Users size={48} className="empty-icon" />
                <h3>No users found</h3>
                <p>Try adjusting your search query or filter options.</p>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table" aria-label="Platform Users">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>User</th>
                      <th>Role</th>
                      <th>Activity</th>
                      <th>Status</th>
                      <th>Joined</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map(u => (
                      <tr key={u.id} className={!u.is_active ? 'row-deactivated' : ''}>
                        <td className="cell-id">#{u.id}</td>
                        <td>
                          <div className="user-info-cell">
                            <span className="user-name">{u.name}</span>
                            <span className="user-email">{u.email}</span>
                          </div>
                        </td>
                        <td>
                          <span className={`role-badge role-badge-${u.role.toLowerCase()}`}>
                            {u.role}
                          </span>
                        </td>
                        <td className="cell-activity">
                          {u.role === 'CITIZEN' && (
                            <span>{u.reports_count} reports submitted</span>
                          )}
                          {u.role === 'COLLECTOR' && (
                            <span>{u.assigned_reports_count} tasks assigned</span>
                          )}
                          {u.role === 'ADMIN' && <span className="text-muted">Root Admin</span>}
                        </td>
                        <td>
                          <span
                            className={`status-pill ${
                              u.is_active ? 'pill-active' : 'pill-inactive'
                            }`}
                          >
                            {u.is_active ? 'Active' : 'Deactivated'}
                          </span>
                        </td>
                        <td className="cell-date">
                          {new Date(u.created_at).toLocaleDateString()}
                        </td>
                        <td>
                          {u.id === currentUser?.id ? (
                            <span className="self-tag">
                              <Lock size={12} /> You
                            </span>
                          ) : (
                            <button
                              className={`btn btn-sm ${
                                u.is_active ? 'btn-ghost text-danger' : 'btn-secondary'
                              }`}
                              disabled={actionInProgress === `user-${u.id}`}
                              onClick={() => handleToggleUserStatus(u)}
                              aria-label={`${
                                u.is_active ? 'Deactivate' : 'Activate'
                              } user ${u.name}`}
                            >
                              {u.is_active ? (
                                <>
                                  <UserX size={14} /> Deactivate
                                </>
                              ) : (
                                <>
                                  <UserCheck size={14} /> Activate
                                </>
                              )}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasMoreUsers && (
              <button
                className="btn btn-ghost"
                onClick={loadMoreUsers}
                disabled={loadingMoreTab !== null}
              >
                {loadingMoreTab === 'users' ? 'Loading...' : 'Load more users'}
              </button>
            )}
          </div>
        )}

        {/* Tab 2: Platform Waste Reports */}
        {activeTab === 'reports' && (
          <div className="tab-pane" role="tabpanel">
            <div className="filter-toolbar">
              <div className="search-box">
                <Search size={16} className="search-icon" />
                <input
                  type="text"
                  placeholder="Search description or location..."
                  value={reportSearchQuery}
                  onChange={e => setReportSearchQuery(e.target.value)}
                  className="filter-input"
                />
              </div>

              <div className="filter-group">
                <select
                  aria-label="Report status"
                  value={reportStatusFilter}
                  onChange={e => setReportStatusFilter(e.target.value)}
                  className="filter-select"
                >
                  <option value="">All Statuses</option>
                  <option value="SUBMITTED">Submitted</option>
                  <option value="UNDER_REVIEW">Under Review</option>
                  <option value="ACCEPTED">Accepted</option>
                  <option value="RESOLVED">Resolved</option>
                  <option value="REJECTED">Rejected</option>
                </select>

                <select
                  aria-label="Waste category"
                  value={reportCategoryFilter}
                  onChange={e => setReportCategoryFilter(e.target.value)}
                  className="filter-select"
                >
                  <option value="">All Categories</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Report priority"
                  value={reportPriorityFilter}
                  onChange={e => setReportPriorityFilter(e.target.value)}
                  className="filter-select"
                >
                  <option value="">All Priorities</option>
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                </select>
              </div>
            </div>

            {reports.length === 0 ? (
              <div className="admin-empty-state">
                <PackageCheck size={48} className="empty-icon" />
                <h3>No waste reports found</h3>
                <p>Try adjusting your search query or filter options.</p>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table" aria-label="Platform Waste Reports">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Category & Priority</th>
                      <th>Location</th>
                      <th>Reporter</th>
                      <th>Assigned Collector</th>
                      <th>Status</th>
                      <th>Date</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map(r => (
                      <tr key={r.id}>
                        <td className="cell-id">#{r.id}</td>
                        <td>
                          <div className="cat-prio-cell">
                            <span className="category-tag">
                              {CATEGORY_LABELS[r.category] || r.category}
                            </span>
                            <PriorityBadge priority={r.priority} />
                          </div>
                        </td>
                        <td>
                          <div className="location-cell">
                            <span className="loc-title">{r.location}</span>
                            <span className="loc-desc">{r.description}</span>
                            {r.image_path && (
                              <ReportPhoto reportId={r.id} token={token} className="img-link" />
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="user-info-cell">
                            <span className="user-name">{r.user_name || 'Citizen'}</span>
                            <span className="user-email">#{r.user_id}</span>
                          </div>
                        </td>
                        <td>
                          {r.collector_name ? (
                            <div className="collector-assigned-cell">
                              <Truck size={14} className="collector-icon" />
                              <div>
                                <span className="collector-name">{r.collector_name}</span>
                                <span className="collector-id">ID: #{r.collector_id}</span>
                              </div>
                            </div>
                          ) : (
                            <span className="unassigned-pill">Unassigned</span>
                          )}
                        </td>
                        <td>
                          <StatusBadge
                            status={getStatusForBadge(r.status)}
                            label={r.status.replace('_', ' ')}
                          />
                        </td>
                        <td className="cell-date">
                          {new Date(r.created_at).toLocaleDateString()}
                        </td>
                        <td>
                          <div className="report-actions-cell">
                            {r.status !== 'RESOLVED' && r.status !== 'REJECTED' && (
                              <button
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setSelectedReportForAssign(r);
                                  setSelectedCollectorId(r.collector_id || '');
                                }}
                                aria-label={`Assign collector to report #${r.id}`}
                              >
                                <UserPlus size={14} /> Assign
                              </button>
                            )}

                            {r.status !== 'RESOLVED' && (
                              <button
                                className="btn btn-ghost btn-sm text-success"
                                disabled={actionInProgress === `status-${r.id}`}
                                onClick={() => handleStatusOverride(r.id, 'RESOLVED')}
                                aria-label={`Resolve report #${r.id}`}
                              >
                                Resolve
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasMoreReports && (
              <button
                className="btn btn-ghost"
                onClick={loadMoreReports}
                disabled={loadingMoreTab !== null}
              >
                {loadingMoreTab === 'reports' ? 'Loading...' : 'Load more reports'}
              </button>
            )}
          </div>
        )}

        {/* Tab 3: Pickup Logistics */}
        {activeTab === 'pickups' && (
          <div className="tab-pane" role="tabpanel">
            <div className="filter-toolbar">
              <div className="search-box">
                <Search size={16} className="search-icon" />
                <input
                  type="text"
                  placeholder="Search report location, notes, or citizen phone..."
                  value={pickupSearchQuery}
                  onChange={e => setPickupSearchQuery(e.target.value)}
                  className="filter-input"
                />
              </div>

              <div className="filter-group">
                <select
                  aria-label="Pickup status"
                  value={pickupStatusFilter}
                  onChange={e => setPickupStatusFilter(e.target.value)}
                  className="filter-select"
                >
                  <option value="">All Pickup Statuses</option>
                  <option value="REQUESTED">Requested</option>
                  <option value="SCHEDULED">Scheduled</option>
                  <option value="ASSIGNED">Assigned</option>
                  <option value="ACCEPTED">Accepted</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </div>
            </div>

            {pickups.length === 0 ? (
              <div className="admin-empty-state">
                <Truck size={48} className="empty-icon" />
                <h3>No pickups found</h3>
                <p>No waste pickup requests match your filter criteria.</p>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table" aria-label="Platform Pickups">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Linked Report</th>
                      <th>Citizen</th>
                      <th>Assigned Collector</th>
                      <th>Schedule Window</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pickups.map(p => (
                      <tr key={p.id}>
                        <td>
                          <span className="user-id-badge">#{p.id}</span>
                        </td>
                        <td>
                          <div className="report-desc-cell">
                            <span className="report-cat-tag">
                              Report #{p.report_id} {p.report?.category && `• ${p.report.category}`}
                            </span>
                            <span className="report-loc">{p.report?.location || 'Location in report'}</span>
                          </div>
                        </td>
                        <td>
                          <div className="user-cell">
                            <span className="user-name">{p.user?.name || `User #${p.user_id}`}</span>
                            <span className="user-email">{p.contact_phone || p.user?.email}</span>
                          </div>
                        </td>
                        <td>
                          {p.collector ? (
                            <div className="collector-assigned-tag">
                              <UserCheck size={14} />
                              <span>{p.collector.name}</span>
                            </div>
                          ) : (
                            <span className="collector-unassigned-tag">Unassigned</span>
                          )}
                        </td>
                        <td>
                          <div className="schedule-cell">
                            <span className="schedule-date">
                              {p.scheduled_date ? new Date(p.scheduled_date).toLocaleDateString() : 'Unscheduled'}
                            </span>
                            <span className="schedule-slot">{p.time_slot || 'Pending slot'}</span>
                          </div>
                        </td>
                        <td>
                          <StatusBadge
                            status={getStatusForBadge(p.status)}
                            label={p.status.replace('_', ' ')}
                          />
                        </td>
                        <td>
                          <div className="report-actions-cell">
                            {p.status !== 'COMPLETED' && p.status !== 'CANCELLED' && p.status !== 'IN_PROGRESS' && (
                              <button
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setSelectedPickupForSchedule(p);
                                  setScheduleDate(
                                    p.scheduled_date
                                      ? new Date(p.scheduled_date).toISOString().split('T')[0]
                                      : ''
                                  );
                                  setScheduleTimeSlot(p.time_slot || 'Morning (09:00 - 12:00)');
                                  setScheduleCollectorId(p.collector_id || '');
                                  setScheduleNotes(p.notes || '');
                                }}
                              >
                                <Calendar size={14} /> Schedule & Assign
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasMorePickups && (
              <button
                className="btn btn-ghost"
                onClick={loadMorePickups}
                disabled={loadingMoreTab !== null}
              >
                {loadingMoreTab === 'pickups' ? 'Loading...' : 'Load more pickups'}
              </button>
            )}
          </div>
        )}

        {/* Tab 4: System Audit Logs */}
        {activeTab === 'audit' && (
          <div className="tab-pane" role="tabpanel">
            <div className="filter-toolbar">
              <select
                value={auditActionFilter}
                onChange={e => setAuditActionFilter(e.target.value)}
                className="filter-select"
                aria-label="Filter by action type"
              >
                <option value="">All Actions</option>
                <option value="REPORT_CREATED">Report Created</option>
                <option value="REPORT_CLAIMED">Report Claimed</option>
                <option value="REPORT_STATUS_UPDATED">Report Status Updated</option>
                <option value="PICKUP_REQUESTED">Pickup Requested</option>
                <option value="PICKUP_SCHEDULED">Pickup Scheduled</option>
                <option value="PICKUP_ASSIGNED">Pickup Assigned</option>
                <option value="PICKUP_ACCEPTED">Pickup Accepted</option>
                <option value="PICKUP_IN_PROGRESS">Pickup In Progress</option>
                <option value="PICKUP_COMPLETED">Pickup Completed</option>
                <option value="PICKUP_CANCELLED">Pickup Cancelled</option>
                <option value="USER_ACTIVATED">User Activated</option>
                <option value="USER_DEACTIVATED">User Deactivated</option>
              </select>

              <select
                value={auditEntityTypeFilter}
                onChange={e => setAuditEntityTypeFilter(e.target.value)}
                className="filter-select"
                aria-label="Filter by entity type"
              >
                <option value="">All Entity Types</option>
                <option value="report">Waste Reports</option>
                <option value="pickup">Pickups</option>
                <option value="user">Users</option>
              </select>

              {(auditActionFilter || auditEntityTypeFilter) && (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setAuditActionFilter('');
                    setAuditEntityTypeFilter('');
                  }}
                >
                  Clear Filters
                </button>
              )}
            </div>

            <ActivityTimeline
              activities={activities}
              loading={loading}
              emptyMessage="No system audit logs found matching the filter criteria."
              showActor={true}
            />
            {hasMoreActivities && (
              <button
                className="btn btn-ghost"
                onClick={loadMoreActivities}
                disabled={loadingMoreTab !== null}
              >
                {loadingMoreTab === 'audit' ? 'Loading...' : 'Load more audit records'}
              </button>
            )}
          </div>
        )}

        {/* Tab 5: Recycling Centers */}
        {activeTab === 'centers' && (
          <div className="tab-pane" role="tabpanel" aria-labelledby="admin-tab-centers">
            <div className="filter-toolbar" style={{ marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div className="filter-group">
                <input
                  type="text"
                  placeholder="Search by name or address…"
                  value={centerSearch}
                  onChange={e => setCenterSearch(e.target.value)}
                  className="filter-input"
                  id="admin-center-search"
                />
              </div>
              <button
                id="admin-create-center-btn"
                className="btn btn-primary btn-sm"
                onClick={openCreateCenter}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              >
                <PlusCircle size={15} />
                Add Center
              </button>
            </div>

            {centersLoading ? (
              <div className="tab-empty-state" aria-busy="true">Loading centers…</div>
            ) : centersError ? (
              <div className="admin-alert alert-error" role="alert">
                <AlertCircle size={18} />
                <span>{centersError}</span>
                <button className="btn btn-ghost btn-sm" onClick={loadCenters}><RefreshCw size={14} /></button>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Address</th>
                      <th>Accepts</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {centers
                      .filter(c =>
                        !centerSearch ||
                        c.name.toLowerCase().includes(centerSearch.toLowerCase()) ||
                        c.address.toLowerCase().includes(centerSearch.toLowerCase())
                      )
                      .map(c => (
                        <tr key={c.id}>
                          <td><strong>{c.name}</strong></td>
                          <td style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>{c.address}</td>
                          <td style={{ fontSize: '0.75rem' }}>{c.accepted_categories || '—'}</td>
                          <td>
                            <span className={`status-pill ${c.is_active ? 'pill-resolved' : 'pill-cancelled'}`}>
                              {c.is_active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button
                                className="btn btn-ghost btn-sm"
                                onClick={() => openEditCenter(c)}
                                title="Edit center"
                              >Edit</button>
                              {c.is_active && (
                                <button
                                  className="btn btn-danger btn-sm"
                                  onClick={() => handleDeactivateCenter(c)}
                                  title="Deactivate center"
                                >Deactivate</button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    }
                    {centers.length === 0 && (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: '2rem', color: 'var(--color-text-muted)' }}>
                          No recycling centers added yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Report Assignment Modal Dialog */}
      {selectedReportForAssign && (
        <div className="admin-modal-overlay" role="dialog" aria-modal="true">
          <div className="admin-modal-card">
            <div className="modal-header">
              <h2>Assign Collector to Report #{selectedReportForAssign.id}</h2>
              <button
                className="modal-close-btn"
                onClick={() => setSelectedReportForAssign(null)}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <div className="modal-body">
              <p className="modal-detail">
                <strong>Location:</strong> {selectedReportForAssign.location}
              </p>
              <p className="modal-detail">
                <strong>Category:</strong> {CATEGORY_LABELS[selectedReportForAssign.category] || selectedReportForAssign.category}
              </p>
              <p className="modal-detail">
                <strong>Description:</strong> {selectedReportForAssign.description}
              </p>

              <form onSubmit={handleAssignCollector} className="assign-form">
                <label htmlFor="collector-select" className="form-label">
                  Select Active Collector
                </label>
                <select
                  id="collector-select"
                  value={selectedCollectorId}
                  onChange={e => setSelectedCollectorId(Number(e.target.value))}
                  required
                  className="form-select"
                >
                  <option value="">-- Choose a collector --</option>
                  {collectors.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.email}) — {c.active_tasks_count} active tasks
                    </option>
                  ))}
                </select>

                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-md"
                    onClick={() => setSelectedReportForAssign(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-md"
                    disabled={!selectedCollectorId || actionInProgress === `assign-${selectedReportForAssign.id}`}
                  >
                    {actionInProgress === `assign-${selectedReportForAssign.id}` ? 'Assigning...' : 'Confirm Assignment'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Pickup Schedule & Assign Modal Dialog */}
      {selectedPickupForSchedule && (
        <div className="admin-modal-overlay" role="dialog" aria-modal="true">
          <div className="admin-modal-card">
            <div className="modal-header">
              <h2>Schedule Pickup #{selectedPickupForSchedule.id}</h2>
              <button
                className="modal-close-btn"
                onClick={() => setSelectedPickupForSchedule(null)}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <div className="modal-body">
              <p className="modal-detail">
                <strong>Linked Report:</strong> #{selectedPickupForSchedule.report_id}
                {selectedPickupForSchedule.report?.location && ` (${selectedPickupForSchedule.report.location})`}
              </p>
              <p className="modal-detail">
                <strong>Citizen Phone:</strong> {selectedPickupForSchedule.contact_phone || 'None provided'}
              </p>

              <form onSubmit={handleSchedulePickupSubmit} className="assign-form">
                <div className="form-group">
                  <label htmlFor="adminScheduleDate" className="form-label">
                    Scheduled Date *
                  </label>
                  <input
                    id="adminScheduleDate"
                    type="date"
                    value={scheduleDate}
                    onChange={e => setScheduleDate(e.target.value)}
                    required
                    className="filter-input"
                    style={{ width: '100%' }}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="adminTimeSlot" className="form-label">
                    Time Window *
                  </label>
                  <select
                    id="adminTimeSlot"
                    value={scheduleTimeSlot}
                    onChange={e => setScheduleTimeSlot(e.target.value)}
                    required
                    className="form-select"
                  >
                    <option value="Morning (09:00 - 12:00)">Morning (09:00 - 12:00)</option>
                    <option value="Afternoon (12:00 - 16:00)">Afternoon (12:00 - 16:00)</option>
                    <option value="Evening (16:00 - 19:00)">Evening (16:00 - 19:00)</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="adminPickupCollector" className="form-label">
                    Assign Collector (Optional)
                  </label>
                  <select
                    id="adminPickupCollector"
                    value={scheduleCollectorId}
                    onChange={e => setScheduleCollectorId(e.target.value ? Number(e.target.value) : '')}
                    className="form-select"
                  >
                    <option value="">-- No collector assigned (Schedule only) --</option>
                    {collectors.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.email}) — {c.active_tasks_count} active tasks
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="adminPickupNotes" className="form-label">
                    Administrative Notes
                  </label>
                  <textarea
                    id="adminPickupNotes"
                    rows={2}
                    value={scheduleNotes}
                    onChange={e => setScheduleNotes(e.target.value)}
                    placeholder="e.g. Dispatched for secondary sorting route"
                    className="filter-input"
                    style={{ width: '100%', resize: 'vertical' }}
                  />
                </div>

                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-md"
                    onClick={() => setSelectedPickupForSchedule(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-md"
                    disabled={!scheduleDate || actionInProgress === `schedule-${selectedPickupForSchedule.id}`}
                  >
                    {actionInProgress === `schedule-${selectedPickupForSchedule.id}`
                      ? 'Saving...'
                      : 'Confirm Schedule'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Recycling Center Create / Edit Modal */}
      {centerShowModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Recycling center form">
          <div className="modal-panel" style={{ maxWidth: 560 }}>
            <div className="modal-header">
              <h3 className="modal-title">
                {centerEditTarget ? 'Edit Recycling Center' : 'Add Recycling Center'}
              </h3>
              <button className="modal-close-btn" onClick={() => setCenterShowModal(false)} aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <form className="modal-form" onSubmit={handleCenterSubmit}>
              <div className="form-field">
                <label htmlFor="center-name">Name *</label>
                <input
                  id="center-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={200}
                  value={centerForm.name}
                  onChange={e => setCenterForm(f => ({ ...f, name: e.target.value }))}
                  className="filter-input"
                  placeholder="e.g. GreenCity Recycling Hub"
                />
              </div>
              <div className="form-field">
                <label htmlFor="center-address">Address *</label>
                <input
                  id="center-address"
                  type="text"
                  required
                  minLength={5}
                  maxLength={500}
                  value={centerForm.address}
                  onChange={e => setCenterForm(f => ({ ...f, address: e.target.value }))}
                  className="filter-input"
                  placeholder="e.g. 123 Green Street, Eco City"
                />
              </div>
              <div className="form-field">
                <label htmlFor="center-desc">Description</label>
                <textarea
                  id="center-desc"
                  rows={2}
                  maxLength={2000}
                  value={centerForm.description || ''}
                  onChange={e => setCenterForm(f => ({ ...f, description: e.target.value }))}
                  className="filter-input"
                  style={{ width: '100%', resize: 'vertical' }}
                  placeholder="Brief description of the center"
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-field">
                  <label htmlFor="center-lat">Latitude</label>
                  <input
                    id="center-lat"
                    type="number"
                    step="any"
                    min={-90}
                    max={90}
                    value={centerForm.latitude ?? ''}
                    onChange={e => setCenterForm(f => ({ ...f, latitude: e.target.value ? parseFloat(e.target.value) : undefined }))}
                    className="filter-input"
                    placeholder="e.g. 37.7749"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="center-lon">Longitude</label>
                  <input
                    id="center-lon"
                    type="number"
                    step="any"
                    min={-180}
                    max={180}
                    value={centerForm.longitude ?? ''}
                    onChange={e => setCenterForm(f => ({ ...f, longitude: e.target.value ? parseFloat(e.target.value) : undefined }))}
                    className="filter-input"
                    placeholder="e.g. -122.4194"
                  />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-field">
                  <label htmlFor="center-phone">Phone</label>
                  <input
                    id="center-phone"
                    type="tel"
                    maxLength={30}
                    value={centerForm.phone || ''}
                    onChange={e => setCenterForm(f => ({ ...f, phone: e.target.value }))}
                    className="filter-input"
                    placeholder="+1 555 000 0000"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="center-email">Email</label>
                  <input
                    id="center-email"
                    type="email"
                    maxLength={254}
                    value={centerForm.email || ''}
                    onChange={e => setCenterForm(f => ({ ...f, email: e.target.value }))}
                    className="filter-input"
                    placeholder="info@center.org"
                  />
                </div>
              </div>
              <div className="form-field">
                <label htmlFor="center-website">Website</label>
                <input
                  id="center-website"
                  type="url"
                  maxLength={500}
                  value={centerForm.website || ''}
                  onChange={e => setCenterForm(f => ({ ...f, website: e.target.value }))}
                  className="filter-input"
                  placeholder="https://example.com"
                />
              </div>
              <div className="form-field">
                <label htmlFor="center-cats">Accepted Categories (comma-separated)</label>
                <input
                  id="center-cats"
                  type="text"
                  maxLength={500}
                  value={centerForm.accepted_categories || ''}
                  onChange={e => setCenterForm(f => ({ ...f, accepted_categories: e.target.value }))}
                  className="filter-input"
                  placeholder="PLASTIC,GLASS,METAL,PAPER"
                />
              </div>
              <div className="form-field">
                <label htmlFor="center-hours">Opening Hours</label>
                <input
                  id="center-hours"
                  type="text"
                  maxLength={500}
                  value={centerForm.opening_hours || ''}
                  onChange={e => setCenterForm(f => ({ ...f, opening_hours: e.target.value }))}
                  className="filter-input"
                  placeholder="Mon–Fri 08:00–18:00, Sat 09:00–14:00"
                />
              </div>
              <div className="form-field">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={centerForm.is_active ?? true}
                    onChange={e => setCenterForm(f => ({ ...f, is_active: e.target.checked }))}
                  />
                  Active (visible to citizens)
                </label>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-ghost btn-md" onClick={() => setCenterShowModal(false)}>Cancel</button>
                <button
                  type="submit"
                  className="btn btn-primary btn-md"
                  disabled={centerSaving}
                >
                  {centerSaving ? 'Saving…' : centerEditTarget ? 'Update Center' : 'Create Center'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
