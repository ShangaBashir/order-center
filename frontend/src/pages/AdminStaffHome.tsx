import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  DatabaseBackup,
  FileText,
  Globe,
  LayoutDashboard,
  PlusCircle,
  RefreshCw,
  Search,
  Shield,
  ShoppingBag,
  Users,
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { useAuth } from '../context/AuthContext';
import {
  ADMIN_STAFF_PERMISSION_CATEGORIES,
  hasUserPermission,
} from '../constants/adminStaffPermissions';
import { AdminTaskStatus, staffApi, StaffTask } from '../api/staffApi';
import { formatDateTime } from '../utils/formatters';

interface AdminStaffHomeProps {
  mode?: 'workspace' | 'tasks';
}

export const AdminStaffHome: React.FC<AdminStaffHomeProps> = ({ mode = 'workspace' }) => {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<StaffTask[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const canViewTasks = hasUserPermission(user, ['tasks.view', 'tasks.manage']);

  const loadTasks = useCallback(async () => {
    if (!canViewTasks) return;
    setLoadingTasks(true);
    try {
      const res = await staffApi.listMyTasks();
      setTasks(Array.isArray(res.tasks) ? res.tasks : []);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load internal administrative tasks.');
    } finally {
      setLoadingTasks(false);
    }
  }, [canViewTasks]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const handleStatusChange = async (taskId: string, status: AdminTaskStatus) => {
    setUpdatingId(taskId);
    setError('');
    try {
      const res = await staffApi.updateMyTaskStatus(taskId, status);
      setNotice(res.message);
      setTimeout(() => setNotice((prev) => (prev === res.message ? '' : prev)), 3500);
      await loadTasks();
    } catch (err: any) {
      setError(err?.message || 'Failed to update task status.');
    } finally {
      setUpdatingId(null);
    }
  };

  const quickLinks = [
    { path: '/admin', label: 'Dashboard', icon: LayoutDashboard, perms: ['dashboard.view'] },
    { path: '/admin/customers', label: 'Customers', icon: Users, perms: ['customers.view', 'customers.create', 'customers.edit'] },
    { path: '/admin/orders', label: 'Orders', icon: ShoppingBag, perms: ['orders.view', 'orders.create', 'orders.edit', 'orders.status'] },
    { path: '/admin/add-order', label: 'Add Order', icon: PlusCircle, perms: ['orders.create'] },
    { path: '/admin/tracking', label: 'Tracking', icon: Search, perms: ['tracking.view', 'tracking.update'] },
    { path: '/admin/invoices', label: 'Invoices', icon: FileText, perms: ['invoices.view', 'invoices.create', 'invoices.edit', 'invoices.export', 'payments.view', 'payments.record', 'payments.refund'] },
    { path: '/admin/website', label: 'Website CMS', icon: Globe, perms: ['website.view', 'website.edit'] },
    { path: '/admin/data', label: 'Data & backup', icon: DatabaseBackup, perms: ['reports.view', 'reports.export'] },
  ].filter((item) => hasUserPermission(user, item.perms));

  const enabledPermLabels = ADMIN_STAFF_PERMISSION_CATEGORIES.flatMap((cat) =>
    cat.permissions
      .filter((p) => hasUserPermission(user, [p.key]))
      .map((p) => ({ category: cat.label, label: p.label, key: p.key }))
  );

  const priorityBadge = (p: string) => {
    if (p === 'Urgent') return 'bg-red-50 text-red-700 border-red-200';
    if (p === 'High') return 'bg-amber-50 text-amber-800 border-amber-200';
    if (p === 'Low') return 'bg-slate-50 text-slate-600 border-slate-200';
    return 'bg-blue-50 text-blue-700 border-blue-200';
  };

  return (
    <AdminLayout title={mode === 'tasks' ? 'My Internal Tasks' : 'Administrative Staff Workspace'}>
      <div className="space-y-6" data-testid="admin-staff-workspace">
        {/* Identity Header */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-xl bg-[#711612] text-[#D4AF37] shadow">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-bold text-slate-900">{user?.name || 'Employee'}</h2>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-50 text-[#711612] border border-[#D4AF37]/50">
                  {String(user?.role || '').toLowerCase() === 'admin' ? 'Main Admin' : 'Administrative Staff'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {user?.jobTitle ? `${user.jobTitle} · ` : ''}{user?.email}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Separate from the Members & Procurement task system. Access is determined strictly by assigned permissions.
              </p>
            </div>
          </div>
          {canViewTasks && (
            <button
              type="button"
              onClick={loadTasks}
              disabled={loadingTasks}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-2 w-fit"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingTasks ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>

        {error && (
          <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {mode === 'workspace' && (
          <>
            {/* Authorized Sections */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h3 className="text-sm font-bold text-[#711612]">Authorized Modules</h3>
              {quickLinks.length === 0 ? (
                <div className="p-6 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500">
                  No website modules have been enabled for your account yet. Contact the Main Admin to request permissions.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  {quickLinks.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.path}
                        to={item.path}
                        className="p-4 rounded-xl border border-slate-200 hover:border-[#711612]/40 hover:bg-amber-50/40 transition flex items-center gap-3"
                      >
                        <div className="p-2 rounded-lg bg-[#711612]/10 text-[#711612]">
                          <Icon className="w-4 h-4" />
                        </div>
                        <span className="text-xs font-bold text-slate-900">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Permissions Summary */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Active Permissions ({enabledPermLabels.length})
              </h3>
              {enabledPermLabels.length === 0 ? (
                <p className="text-xs text-slate-500">No permissions currently granted.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {enabledPermLabels.map((p) => (
                    <span
                      key={p.key}
                      className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold border border-slate-200"
                    >
                      {p.category}: {p.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* Internal Administrative Tasks */}
        {canViewTasks && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-2 font-bold text-sm text-[#711612]">
              <ClipboardList className="w-4 h-4" />
              <span>Internal Administrative Tasks ({tasks.length})</span>
            </div>
            {loadingTasks ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading tasks...</div>
            ) : tasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No internal administrative tasks assigned yet.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {tasks.map((t) => (
                  <div key={t._id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-[#711612]">{t.taskCode}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${priorityBadge(t.priority)}`}>
                          {t.priority}
                        </span>
                        <span className="font-bold text-slate-900 text-sm">{t.title}</span>
                      </div>
                      {t.description && <p className="text-slate-600">{t.description}</p>}
                      <div className="text-[11px] text-slate-400">
                        Assigned to: <span className="font-semibold text-slate-600">{t.assignedStaffName}</span>
                        {t.dueDate && <> · Due: <span className="font-mono">{t.dueDate}</span></>}
                        {t.createdAt && <> · Created: <span className="font-mono">{formatDateTime(t.createdAt)}</span></>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <select
                        value={t.status}
                        disabled={updatingId === t._id}
                        onChange={(e) => handleStatusChange(t._id, e.target.value as AdminTaskStatus)}
                        className="px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-xs"
                      >
                        <option value="Pending">Pending</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Completed">Completed</option>
                        <option value="Cancelled">Cancelled</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
