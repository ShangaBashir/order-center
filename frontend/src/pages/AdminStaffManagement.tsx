import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bell,
  CheckCircle2,
  ClipboardList,
  Edit,
  KeyRound,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserCog,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { ConfirmModal } from '../components/ConfirmModal';
import { PermissionCategoryMatrix } from '../components/PermissionCategoryMatrix';
import {
  ADMIN_STAFF_PERMISSION_CATEGORIES,
  AdminPermissionCategory,
  DEFAULT_ADMIN_STAFF_PERMISSIONS,
} from '../constants/adminStaffPermissions';
import {
  AdminTaskPriority,
  staffApi,
  StaffAccount,
  StaffActivityLogEntry,
  StaffTask,
} from '../api/staffApi';
import { membersApi } from '../api/membersApi';
import { formatDateTime } from '../utils/formatters';

type StaffTab = 'all' | 'add' | 'permissions' | 'tasks' | 'activity' | 'notifications';
type EditModalTab = 'details' | 'permissions';

const TABS: { key: StaffTab; label: string; icon: React.ElementType }[] = [
  { key: 'all', label: 'All Staff', icon: Users },
  { key: 'add', label: 'Add New Staff', icon: UserPlus },
  { key: 'permissions', label: 'Staff Permissions', icon: ShieldCheck },
  { key: 'tasks', label: 'Staff Tasks', icon: ClipboardList },
  { key: 'activity', label: 'Staff Activity Log', icon: Activity },
  { key: 'notifications', label: 'Notification Settings', icon: Bell },
];

export const AdminStaffManagement: React.FC = () => {
  const [activeTab, setActiveTab] = useState<StaffTab>('all');
  const [staff, setStaff] = useState<StaffAccount[]>([]);
  const [categories, setCategories] = useState<AdminPermissionCategory[]>(ADMIN_STAFF_PERMISSION_CATEGORIES);
  const [tasks, setTasks] = useState<StaffTask[]>([]);
  const [logs, setLogs] = useState<StaffActivityLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [activityFilterStaffId, setActivityFilterStaffId] = useState('');

  // Add New Administrative Staff form (strict least-privilege defaults: all unchecked)
  const [addForm, setAddForm] = useState({
    name: '',
    email: '',
    phone: '',
    jobTitle: '',
    password: '',
    permissions: { ...DEFAULT_ADMIN_STAFF_PERMISSIONS },
  });
  const [creating, setCreating] = useState(false);

  // Edit Administrative Staff modal (two tabs: Account Details | Permissions)
  const [editingStaff, setEditingStaff] = useState<StaffAccount | null>(null);
  const [editModalTab, setEditModalTab] = useState<EditModalTab>('details');
  const [editForm, setEditForm] = useState({
    name: '',
    email: '',
    phone: '',
    jobTitle: '',
    password: '',
    isActive: true,
    permissions: { ...DEFAULT_ADMIN_STAFF_PERMISSIONS },
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete Staff confirmation
  const [pendingDelete, setPendingDelete] = useState<StaffAccount | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Staff Permissions tab
  const [selectedPermStaffId, setSelectedPermStaffId] = useState('');
  const [permDraft, setPermDraft] = useState<Record<string, boolean>>({});
  const [savingPerms, setSavingPerms] = useState(false);

  // Assign Internal Administrative Task form
  const [taskForm, setTaskForm] = useState({
    staffId: '',
    title: '',
    priority: 'Normal' as AdminTaskPriority,
    dueDate: '',
    description: '',
  });
  const [assigningTask, setAssigningTask] = useState(false);

  // Notification Settings tab (existing Member Activity WhatsApp Alerts)
  const [notifSettings, setNotifSettings] = useState({
    notifyOnTaskAccepted: true,
    notifyOnTaskResponseSubmitted: true,
    notifyOnTaskResponseUpdated: true,
  });
  const [notifLogs, setNotifLogs] = useState<any[]>([]);
  const [savingNotif, setSavingNotif] = useState(false);

  const totalPermCount = useMemo(
    () => categories.reduce((sum, c) => sum + c.permissions.length, 0),
    [categories]
  );

  const flashSuccess = (msg: string) => {
    setBannerError('');
    setBannerSuccess(msg);
    setTimeout(() => setBannerSuccess((prev) => (prev === msg ? '' : prev)), 4500);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [staffRes, tasksRes, logsRes, settingsRes, waLogsRes] = await Promise.all([
        staffApi.listStaff(),
        staffApi.listTasks().catch(() => ({ tasks: [] })),
        staffApi.listActivityLogs().catch(() => ({ logs: [] })),
        membersApi.getSettings().catch(() => null),
        membersApi.getActivityNotificationLogs(25).catch(() => ({ logs: [] })),
      ]);
      const list = Array.isArray(staffRes.staff) ? staffRes.staff : [];
      setStaff(list);
      if (Array.isArray(staffRes.categories) && staffRes.categories.length > 0) {
        setCategories(staffRes.categories);
      }
      setTasks(Array.isArray(tasksRes.tasks) ? tasksRes.tasks : []);
      setLogs(Array.isArray(logsRes.logs) ? logsRes.logs : []);
      if (settingsRes) {
        setNotifSettings({
          notifyOnTaskAccepted: settingsRes.notifyOnTaskAccepted !== false,
          notifyOnTaskResponseSubmitted: settingsRes.notifyOnTaskResponseSubmitted !== false,
          notifyOnTaskResponseUpdated: settingsRes.notifyOnTaskResponseUpdated !== false,
        });
      }
      setNotifLogs(Array.isArray(waLogsRes.logs) ? waLogsRes.logs : []);

      if (list.length > 0) {
        setSelectedPermStaffId((prev) => {
          const valid = list.find((s) => s.id === prev);
          const pick = valid || list[0];
          setPermDraft({ ...DEFAULT_ADMIN_STAFF_PERMISSIONS, ...(pick.permissions || {}) });
          return pick.id;
        });
        setTaskForm((prev) => ({
          ...prev,
          staffId: list.some((s) => s.id === prev.staffId && s.isActive)
            ? prev.staffId
            : (list.find((s) => s.isActive)?.id || list[0].id),
        }));
      }
      setBannerError('');
    } catch (err: any) {
      setBannerError(err?.message || 'Could not load Administrative Staff data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return staff;
    return staff.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.jobTitle.toLowerCase().includes(q)
    );
  }, [staff, searchQuery]);

  const filteredLogs = useMemo(() => {
    if (!activityFilterStaffId) return logs;
    return logs.filter((l) => l.staffId === activityFilterStaffId || l.actorId === activityFilterStaffId);
  }, [logs, activityFilterStaffId]);

  const activeStaffCount = staff.filter((s) => s.isActive).length;
  const openTasksCount = tasks.filter((t) => t.status === 'Pending' || t.status === 'In Progress').length;

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError('');
    setCreating(true);
    try {
      const res = await staffApi.createStaff(addForm);
      flashSuccess(res.message);
      setAddForm({
        name: '',
        email: '',
        phone: '',
        jobTitle: '',
        password: '',
        permissions: { ...DEFAULT_ADMIN_STAFF_PERMISSIONS },
      });
      await loadAll();
      setActiveTab('all');
    } catch (err: any) {
      setBannerError(err?.message || 'Could not create Administrative Staff account.');
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (s: StaffAccount, initialTab: EditModalTab = 'details') => {
    setEditingStaff(s);
    setEditModalTab(initialTab);
    setEditForm({
      name: s.name,
      email: s.email,
      phone: s.phone,
      jobTitle: s.jobTitle,
      password: '',
      isActive: s.isActive,
      permissions: { ...DEFAULT_ADMIN_STAFF_PERMISSIONS, ...(s.permissions || {}) },
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    setSavingEdit(true);
    try {
      const payload: any = {
        name: editForm.name,
        email: editForm.email,
        phone: editForm.phone,
        jobTitle: editForm.jobTitle,
        isActive: editForm.isActive,
        permissions: editForm.permissions,
      };
      if (editForm.password.trim()) payload.password = editForm.password.trim();
      const res = await staffApi.updateStaff(editingStaff.id, payload);
      setEditingStaff(null);
      flashSuccess(res.message);
      await loadAll();
    } catch (err: any) {
      setBannerError(err?.message || 'Could not update Administrative Staff account.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async (s: StaffAccount) => {
    try {
      const res = await staffApi.updateStaff(s.id, { isActive: !s.isActive });
      flashSuccess(res.staff.isActive ? `${s.name} reactivated.` : `${s.name} suspended.`);
      await loadAll();
    } catch (err: any) {
      setBannerError(err?.message || 'Could not update account status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await staffApi.deleteStaff(pendingDelete.id);
      flashSuccess(`${pendingDelete.name} removed.`);
      setPendingDelete(null);
      await loadAll();
    } catch (err: any) {
      setBannerError(err?.message || 'Could not delete Administrative Staff account.');
    } finally {
      setDeleting(false);
    }
  };

  const handleSelectPermStaff = (id: string) => {
    setSelectedPermStaffId(id);
    const found = staff.find((s) => s.id === id);
    if (found) setPermDraft({ ...DEFAULT_ADMIN_STAFF_PERMISSIONS, ...(found.permissions || {}) });
  };

  const handleSavePermissions = async () => {
    if (!selectedPermStaffId) return;
    setSavingPerms(true);
    try {
      const res = await staffApi.updatePermissions(selectedPermStaffId, permDraft);
      flashSuccess(res.message);
      await loadAll();
    } catch (err: any) {
      setBannerError(err?.message || 'Could not save permissions.');
    } finally {
      setSavingPerms(false);
    }
  };

  const handleAssignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssigningTask(true);
    try {
      const res = await staffApi.assignTask({
        staffId: taskForm.staffId,
        title: taskForm.title,
        priority: taskForm.priority,
        dueDate: taskForm.dueDate,
        description: taskForm.description,
      });
      flashSuccess(res.message);
      setTaskForm((prev) => ({
        ...prev,
        title: '',
        priority: 'Normal',
        dueDate: '',
        description: '',
      }));
      await loadAll();
    } catch (err: any) {
      setBannerError(err?.message || 'Could not assign internal task.');
    } finally {
      setAssigningTask(false);
    }
  };

  const handleToggleNotif = async (
    key: 'notifyOnTaskAccepted' | 'notifyOnTaskResponseSubmitted' | 'notifyOnTaskResponseUpdated',
    val: boolean
  ) => {
    setSavingNotif(true);
    try {
      const res = await membersApi.updateActivityNotificationSettings({ [key]: val });
      setNotifSettings({
        notifyOnTaskAccepted: res.notifyOnTaskAccepted,
        notifyOnTaskResponseSubmitted: res.notifyOnTaskResponseSubmitted,
        notifyOnTaskResponseUpdated: res.notifyOnTaskResponseUpdated,
      });
      flashSuccess('Notification settings saved.');
    } catch (err: any) {
      setBannerError(err?.message || 'Could not save notification settings.');
    } finally {
      setSavingNotif(false);
    }
  };

  const selectedPermStaff = staff.find((s) => s.id === selectedPermStaffId) || null;
  const enabledPermCount = (p: Record<string, boolean>) => Object.values(p || {}).filter(Boolean).length;

  return (
    <AdminLayout title="Staff Management" allowedRoles={['admin']}>
      <div className="space-y-6" data-testid="staff-management-page">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-[#711612] text-[#D4AF37] shadow">
              <UserCog className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900">Administrative Staff Management</h2>
              <p className="text-xs text-slate-500">
                Separate from Members & Procurement Staff. Manage Administrative Staff accounts, granular permissions, and internal tasks.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-2 shadow-xs transition disabled:opacity-60 w-fit"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Administrative Staff</div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">{staff.length}</div>
          </div>
          <div className="bg-white rounded-xl border border-emerald-200 p-4 shadow-xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Active Accounts</div>
            <div className="text-2xl font-extrabold text-emerald-700 mt-1">{activeStaffCount}</div>
          </div>
          <div className="bg-white rounded-xl border border-[#D4AF37]/50 p-4 shadow-xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#711612]">Open Internal Tasks</div>
            <div className="text-2xl font-extrabold text-[#711612] mt-1">{openTasksCount}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Activity Entries</div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">{logs.length}</div>
          </div>
        </div>

        {/* Banners */}
        {bannerError && (
          <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center justify-between gap-2">
            <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4 flex-shrink-0" /><span>{bannerError}</span></span>
            <button type="button" onClick={() => setBannerError('')} className="p-1 hover:bg-red-100 rounded"><X className="w-3.5 h-3.5" /></button>
          </div>
        )}
        {bannerSuccess && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{bannerSuccess}</span>
          </div>
        )}

        {/* 6-Tab Navigation */}
        <div className="bg-white rounded-xl border border-slate-200 p-1.5 shadow-xs flex flex-wrap gap-1.5" role="tablist">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`staff-tab-${tab.key}`}
                onClick={() => setActiveTab(tab.key)}
                className={`min-h-[38px] px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition ${
                  active
                    ? 'bg-[#711612] text-white shadow border border-[#D4AF37]/40'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#D4AF37]' : ''}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* ── TAB 1: ALL STAFF ────────────────────────────────────────────── */}
        {activeTab === 'all' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Administrative Staff by name, email, phone, or title..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 focus:border-[#711612]"
                />
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('add')}
                className="min-h-[38px] px-4 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold flex items-center gap-2 shadow-xs border border-[#D4AF37]/30 w-fit"
              >
                <UserPlus className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>Add New Staff</span>
              </button>
            </div>

            {loading ? (
              <div className="p-10 text-center text-xs text-slate-500">Loading Administrative Staff accounts...</div>
            ) : filteredStaff.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <Users className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-slate-700">
                  {searchQuery ? 'No matching Administrative Staff found.' : 'No Administrative Staff accounts created yet.'}
                </p>
                <p className="text-xs text-slate-400">
                  Procurement Members and Procurement Staff remain under the Members section.
                </p>
                {!searchQuery && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('add')}
                    className="px-4 py-2 rounded-lg bg-[#711612] text-white text-xs font-bold"
                  >
                    Create Your First Administrative Staff Account
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500 font-bold">
                    <tr>
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Classification</th>
                      <th className="py-3 px-4">Contact</th>
                      <th className="py-3 px-4">Permissions</th>
                      <th className="py-3 px-4">Internal Tasks</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStaff.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70 transition">
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-slate-900 text-sm">{s.name}</div>
                          <div className="text-[11px] text-slate-500">{s.jobTitle || 'No job title set'}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-[#711612] border border-[#D4AF37]/40 text-[10px] font-bold">
                            Administrative Staff
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-mono text-slate-700">{s.email}</div>
                          {s.phone && <div className="font-mono text-[11px] text-slate-500">{s.phone}</div>}
                        </td>
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => openEditModal(s, 'permissions')}
                            className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-amber-100 text-[#711612] border border-slate-200 font-bold text-[11px]"
                          >
                            {enabledPermCount(s.permissions)} / {totalPermCount} enabled
                          </button>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-slate-700">
                          <div>Assigned: <span className="font-bold">{s.taskStats.assigned}</span></div>
                          <div className="text-emerald-700">Done: <span className="font-bold">{s.taskStats.completed}</span></div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              s.isActive
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {s.isActive ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(s, 'details')}
                              data-testid={`edit-staff-${s.id}`}
                              title="Edit account & permissions"
                              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleActive(s)}
                              title={s.isActive ? 'Suspend account' : 'Reactivate account'}
                              className={`p-2 rounded-lg border ${
                                s.isActive
                                  ? 'border-amber-200 hover:bg-amber-50 text-amber-800'
                                  : 'border-emerald-200 hover:bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {s.isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(s)}
                              title="Delete account"
                              className="p-2 rounded-lg border border-red-200 hover:bg-red-50 text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ── TAB 2: ADD NEW STAFF ────────────────────────────────────────── */}
        {activeTab === 'add' && (
          <form
            onSubmit={handleCreateStaff}
            data-testid="add-staff-form"
            className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
          >
            <div className="px-6 py-4 bg-gradient-to-r from-[#711612] to-[#57100D] text-white border-b border-[#D4AF37]/40">
              <h3 className="text-base font-bold flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#D4AF37]" />
                <span>Add New Administrative Staff Account</span>
              </h3>
              <p className="text-[11px] text-white/80 mt-0.5">
                Creates an Administrative Staff account only — never creates a Member profile, procurement balance, or commission record.
              </p>
            </div>
            <div className="p-6 space-y-6 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={addForm.name}
                    onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Karzan Ahmed"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 focus:border-[#711612]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Job Title (descriptive only)</label>
                  <input
                    type="text"
                    value={addForm.jobTitle}
                    onChange={(e) => setAddForm((f) => ({ ...f, jobTitle: e.target.value }))}
                    placeholder="e.g. Accountant, Manager, Coordinator"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 focus:border-[#711612]"
                  />
                  <div className="text-[10px] text-slate-400 mt-1">Job titles never grant or revoke permissions automatically.</div>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={addForm.email}
                    onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="employee@ordercenter.iq"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 focus:border-[#711612]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Phone Number</label>
                  <input
                    type="text"
                    value={addForm.phone}
                    onChange={(e) => setAddForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="+964 0770 156 6233"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 focus:border-[#711612] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Initial Password * (min 6 characters)</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={addForm.password}
                    onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                    placeholder="Enter a strong initial password"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 focus:border-[#711612]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Account Classification</label>
                  <div className="px-3 py-2.5 rounded-lg border border-[#D4AF37]/40 bg-amber-50/50 text-[#711612] font-bold">
                    Administrative Staff (Separate from Members & Procurement)
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="font-bold text-slate-800 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#711612]" />
                  <span>Explicit Permissions ({enabledPermCount(addForm.permissions)} / {totalPermCount} selected)</span>
                </div>
                <PermissionCategoryMatrix
                  categories={categories}
                  value={addForm.permissions}
                  onChange={(next) => setAddForm((f) => ({ ...f, permissions: next }))}
                  testIdPrefix="add-perm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setActiveTab('all')}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  data-testid="submit-create-staff"
                  className="px-5 py-2.5 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold shadow border border-[#D4AF37]/40 disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Create Administrative Staff'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* ── TAB 3: STAFF PERMISSIONS ────────────────────────────────────── */}
        {activeTab === 'permissions' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5 text-xs">
            {staff.length === 0 ? (
              <div className="py-8 text-center text-slate-500">Create an Administrative Staff account first to manage permissions.</div>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                  <div className="flex-1 max-w-md">
                    <label className="block font-bold text-slate-700 mb-1">Select Administrative Staff Account</label>
                    <select
                      value={selectedPermStaffId}
                      onChange={(e) => handleSelectPermStaff(e.target.value)}
                      data-testid="permissions-staff-select"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white font-semibold"
                    >
                      {staff.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} — {s.jobTitle || 'Administrative Staff'} ({s.email}) {s.isActive ? '' : '— Suspended'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={savingPerms || !selectedPermStaffId}
                    onClick={handleSavePermissions}
                    data-testid="save-staff-permissions-btn"
                    className="min-h-[40px] px-5 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold shadow border border-[#D4AF37]/40 disabled:opacity-60 w-fit"
                  >
                    {savingPerms ? 'Saving...' : 'Save Permissions'}
                  </button>
                </div>

                {selectedPermStaff && (
                  <PermissionCategoryMatrix
                    categories={categories}
                    value={permDraft}
                    onChange={setPermDraft}
                    testIdPrefix="perm"
                  />
                )}
              </>
            )}
          </div>
        )}

        {/* ── TAB 4: INTERNAL ADMINISTRATIVE TASKS ────────────────────────── */}
        {activeTab === 'tasks' && (
          <div className="space-y-5">
            <form onSubmit={handleAssignTask} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4 text-xs">
              <div>
                <h3 className="text-sm font-bold text-[#711612] flex items-center gap-2">
                  <ClipboardList className="w-4 h-4" />
                  <span>Assign Internal Administrative Task</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Completely separate from Members & Procurement product requests. Does not create commissions or member balances.
                </p>
              </div>
              {staff.filter((s) => s.isActive).length === 0 ? (
                <p className="text-slate-500">No active Administrative Staff accounts available.</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Administrative Staff *</label>
                      <select
                        required
                        value={taskForm.staffId}
                        onChange={(e) => setTaskForm((f) => ({ ...f, staffId: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        {staff.filter((s) => s.isActive).map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-bold text-slate-700 mb-1">Task Title *</label>
                      <input
                        type="text"
                        required
                        value={taskForm.title}
                        onChange={(e) => setTaskForm((f) => ({ ...f, title: e.target.value }))}
                        placeholder="e.g. Reconcile weekly invoice payments"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Priority</label>
                      <select
                        value={taskForm.priority}
                        onChange={(e) => setTaskForm((f) => ({ ...f, priority: e.target.value as AdminTaskPriority }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="Low">Low</option>
                        <option value="Normal">Normal</option>
                        <option value="High">High</option>
                        <option value="Urgent">Urgent</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Due Date (optional)</label>
                      <input
                        type="date"
                        value={taskForm.dueDate}
                        onChange={(e) => setTaskForm((f) => ({ ...f, dueDate: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block font-bold text-slate-700 mb-1">Description / Instructions</label>
                      <input
                        type="text"
                        value={taskForm.description}
                        onChange={(e) => setTaskForm((f) => ({ ...f, description: e.target.value }))}
                        placeholder="Details or expected outcome..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={assigningTask}
                      className="px-5 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold border border-[#D4AF37]/40 disabled:opacity-60"
                    >
                      {assigningTask ? 'Assigning...' : 'Assign Internal Task'}
                    </button>
                  </div>
                </>
              )}
            </form>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 font-bold text-sm text-slate-900">
                Internal Administrative Tasks ({tasks.length})
              </div>
              {tasks.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">No internal administrative tasks assigned yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500 font-bold">
                      <tr>
                        <th className="py-3 px-4">Task Code</th>
                        <th className="py-3 px-4">Title</th>
                        <th className="py-3 px-4">Assigned Staff</th>
                        <th className="py-3 px-4">Priority</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Due / Created</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tasks.map((t) => (
                        <tr key={t._id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-mono font-bold text-[#711612]">{t.taskCode}</td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{t.title}</div>
                            {t.description && <div className="text-[11px] text-slate-500">{t.description}</div>}
                          </td>
                          <td className="py-3 px-4 text-slate-700">{t.assignedStaffName}</td>
                          <td className="py-3 px-4 font-semibold">{t.priority}</td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-[#711612] border border-[#D4AF37]/40 text-[10px] font-bold">
                              {t.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                            {t.dueDate ? `Due ${t.dueDate}` : t.createdAt ? formatDateTime(t.createdAt) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── TAB 5: STAFF ACTIVITY LOG ───────────────────────────────────── */}
        {activeTab === 'activity' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="font-bold text-sm text-slate-900">Administrative Staff Activity Log ({filteredLogs.length})</div>
              <select
                value={activityFilterStaffId}
                onChange={(e) => setActivityFilterStaffId(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white w-fit"
              >
                <option value="">All Administrative Staff</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            {filteredLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No administrative staff activity recorded yet.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredLogs.map((l) => (
                  <div key={l.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-amber-50 text-[#711612] border border-[#D4AF37]/30 text-[10px] font-bold">{l.action}</span>
                        <span className="font-bold text-slate-900">{l.staffName}</span>
                        <span className="text-slate-400">by {l.actorName}</span>
                      </div>
                      {l.note && <div className="text-slate-600 mt-1">{l.note}</div>}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 whitespace-nowrap">
                      {l.timestamp ? formatDateTime(l.timestamp) : '—'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── TAB 6: NOTIFICATION SETTINGS ────────────────────────────────── */}
        {activeTab === 'notifications' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-6 py-4 bg-gradient-to-r from-[#711612] to-[#57100D] text-white border-b border-[#D4AF37]/40 flex items-center gap-2.5">
              <MessageCircle className="w-5 h-5 text-[#D4AF37]" />
              <div>
                <h3 className="text-base font-bold">Member Activity Notifications</h3>
                <p className="text-[11px] text-white/80">
                  Control automated WhatsApp alerts sent to the Main Admin for procurement member task activities.
                </p>
              </div>
            </div>
            <div className="p-6 space-y-5 text-xs">
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                {([
                  { key: 'notifyOnTaskAccepted' as const, title: 'Notify when a task is accepted', desc: 'Employee name, phone, role, Task ID, date & time.' },
                  { key: 'notifyOnTaskResponseSubmitted' as const, title: 'Notify when a task response is submitted', desc: 'All submitted non-empty product, pricing, supplier, link & note fields.' },
                  { key: 'notifyOnTaskResponseUpdated' as const, title: 'Notify when a task response is updated', desc: 'Only changed fields and update timestamp when edits are saved.' },
                ]).map((item) => (
                  <label key={item.key} className="flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-slate-50 cursor-pointer">
                    <div>
                      <div className="font-bold text-slate-900">{item.title}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifSettings[item.key]}
                      disabled={savingNotif}
                      onChange={(e) => handleToggleNotif(item.key, e.target.checked)}
                      className="w-4 h-4 accent-[#711612]"
                    />
                  </label>
                ))}
              </div>

              <div className="space-y-2">
                <div className="font-bold text-slate-700 uppercase tracking-wider text-[11px]">
                  Recent WhatsApp Activity Delivery Logs ({notifLogs.length})
                </div>
                {notifLogs.length === 0 ? (
                  <div className="p-5 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-slate-500">
                    No activity notifications have been triggered yet.
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-60 overflow-y-auto">
                    {notifLogs.map((log) => (
                      <div key={log.eventKey || log._id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70">
                        <div>
                          <span className="font-mono font-bold text-slate-900">{log.orderCode}</span>
                          <span className="ml-2 font-mono text-slate-500">{log.recipientPhone}</span>
                          {log.errorMessage && <span className="ml-2 text-red-600">{log.errorMessage}</span>}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            log.status === 'sent'
                              ? 'bg-emerald-100 text-emerald-800'
                              : log.status === 'pending'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {log.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── EDIT STAFF ACCOUNT MODAL (TAB 1: ACCOUNT DETAILS | TAB 2: PERMISSIONS) ── */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form
            onSubmit={handleSaveEdit}
            data-testid="edit-staff-modal"
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="bg-[#711612] text-white px-6 py-4 flex items-center justify-between border-b border-[#D4AF37]/40 flex-shrink-0">
              <div>
                <h3 className="font-bold text-base">Edit Staff Account — {editingStaff.name}</h3>
                <p className="text-[11px] text-white/80 mt-0.5">
                  Account Classification: <span className="font-bold text-[#D4AF37]">Administrative Staff</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="p-1.5 hover:bg-white/10 rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Two Tabs */}
            <div className="px-6 pt-3 pb-2 bg-slate-50 border-b border-slate-200 flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                data-testid="edit-modal-tab-details"
                onClick={() => setEditModalTab('details')}
                className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition ${
                  editModalTab === 'details'
                    ? 'bg-[#711612] text-white shadow'
                    : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCog className="w-3.5 h-3.5" />
                <span>Account Details</span>
              </button>
              <button
                type="button"
                data-testid="edit-modal-tab-permissions"
                onClick={() => setEditModalTab('permissions')}
                className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition ${
                  editModalTab === 'permissions'
                    ? 'bg-[#711612] text-white shadow'
                    : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Permissions ({enabledPermCount(editForm.permissions)} / {totalPermCount})</span>
              </button>
            </div>

            {/* Body */}
            <div className="p-6 overflow-y-auto flex-1 text-xs">
              {editModalTab === 'details' && (
                <div className="space-y-4 max-w-2xl">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Full Name *</label>
                      <input
                        required
                        value={editForm.name}
                        onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Job Title (descriptive only)</label>
                      <input
                        value={editForm.jobTitle}
                        onChange={(e) => setEditForm((f) => ({ ...f, jobTitle: e.target.value }))}
                        placeholder="e.g. Accountant, Manager"
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300"
                      />
                      <div className="text-[10px] text-slate-400 mt-1">Changing job title does not grant or revoke permissions.</div>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Email *</label>
                      <input
                        type="email"
                        required
                        value={editForm.email}
                        onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Phone Number</label>
                      <input
                        value={editForm.phone}
                        onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Reset Password (optional)</label>
                      <input
                        type="password"
                        value={editForm.password}
                        onChange={(e) => setEditForm((f) => ({ ...f, password: e.target.value }))}
                        placeholder="Leave blank to keep current password"
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Account Status</label>
                      <select
                        value={editForm.isActive ? 'active' : 'suspended'}
                        onChange={(e) => setEditForm((f) => ({ ...f, isActive: e.target.value === 'active' }))}
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white font-semibold"
                      >
                        <option value="active">Active</option>
                        <option value="suspended">Suspended</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Account Classification</label>
                    <div className="px-3.5 py-2.5 rounded-lg border border-[#D4AF37]/40 bg-amber-50/50 text-[#711612] font-bold">
                      Administrative Staff — separate from Members & Procurement Staff
                    </div>
                  </div>
                </div>
              )}

              {editModalTab === 'permissions' && (
                <div className="space-y-3">
                  <div className="text-[11px] text-slate-500">
                    Grant or revoke permissions anytime without deleting or recreating this employee's account. Changes take effect immediately.
                  </div>
                  <PermissionCategoryMatrix
                    categories={categories}
                    value={editForm.permissions}
                    onChange={(next) => setEditForm((f) => ({ ...f, permissions: next }))}
                    testIdPrefix="edit-perm"
                  />
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                data-testid="save-edit-staff-btn"
                className="px-5 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold text-xs shadow border border-[#D4AF37]/40 disabled:opacity-60"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        isOpen={!!pendingDelete}
        title="Delete Administrative Staff Account"
        message={`Are you sure you want to permanently remove "${pendingDelete?.name}"? Existing internal task history, orders, invoices, and activity logs will remain intact.`}
        confirmText="Delete Staff"
        cancelText="Cancel"
        type="danger"
        isLoading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => !deleting && setPendingDelete(null)}
      />
    </AdminLayout>
  );
};
