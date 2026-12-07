import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Users, ClipboardList, Clock, CheckCircle2, XCircle,
  Search, Eye, EyeOff, Calendar, Award, UserPlus, Shield, Edit2, Trash2,
  X, AlertCircle, FileCheck, RefreshCw, ChevronLeft, ChevronRight
} from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { useAuth } from '../context/AuthContext';
import { membersApi } from '../api/membersApi';
import { useMemberRealtime } from '../utils/memberRealtime';
import { formatDateTime } from '../utils/formatters';
import {
  AdminMembersDashboardResponse,
  DashboardAccount,
  DashboardRole,
  MemberDashboardResponse,
  MemberDetailResponse,
  MemberOrder,
  MemberOrderStatus,
  MemberOverviewRow,
} from '../types';

const ITEMS_PER_PAGE = 10;

const getCurrentMonthKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const formatIraqSuffixDigits = (raw: string): string => {
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (raw.includes('+964') || digits.startsWith('964')) {
    digits = digits.replace(/^964/, '');
  }
  if (digits.length > 9 && digits.startsWith('07')) {
    digits = digits.slice(2);
  } else if (digits.length === 10 && digits.startsWith('7')) {
    digits = digits.slice(1);
  }
  digits = digits.slice(0, 9);
  if (!digits) return '';
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)} ${digits.slice(2)}`;
  return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`;
};

const extractIraqSuffixFromStored = (stored: string): string => {
  if (!stored) return '';
  let digits = stored.replace(/\D/g, '');
  if (digits.startsWith('964')) digits = digits.slice(3);
  if (digits.startsWith('07')) digits = digits.slice(2);
  else if (digits.startsWith('7')) digits = digits.slice(1);
  return formatIraqSuffixDigits(digits.slice(0, 9));
};

const formatMonthLabel = (monthKey: string) => {
  if (!monthKey || monthKey === 'ALL') return 'All Months';
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};

const getStatusBadgeClass = (status: MemberOrderStatus) => {
  switch (status) {
    case 'Completed':
      return 'bg-emerald-100 text-emerald-800 border-emerald-300';
    case 'Submitted':
      return 'bg-purple-100 text-purple-800 border-purple-300';
    case 'Accepted':
      return 'bg-blue-100 text-blue-800 border-blue-300';
    case 'Cancelled':
      return 'bg-red-100 text-red-800 border-red-300';
    case 'Pending':
    default:
      return 'bg-amber-100 text-amber-800 border-amber-300';
  }
};

export const MembersDashboardView: React.FC = () => {
  const { user } = useAuth();
  const role = (user?.role || '').toLowerCase() as DashboardRole;
  const isAdmin = role === 'admin';
  const isStaff = role === 'staff';
  const isMember = role === 'member';

  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthKey());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [memberData, setMemberData] = useState<MemberDashboardResponse | null>(null);
  const [adminData, setAdminData] = useState<AdminMembersDashboardResponse | null>(null);

  // Admin/Staff filtering
  const [searchQuery, setSearchQuery] = useState('');
  const [memberOrderStatusFilter, setMemberOrderStatusFilter] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  // Member Detail Modal
  const [detailModalMember, setDetailModalMember] = useState<MemberOverviewRow | null>(null);
  const [detailData, setDetailData] = useState<MemberDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailStatusFilter, setDetailStatusFilter] = useState<string>('ALL');
  const [detailMonthFilter, setDetailMonthFilter] = useState<string>('ALL');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);

  // Manage Members & Staff Modal
  const [showManageUsersModal, setShowManageUsersModal] = useState(false);
  const [showAccountForm, setShowAccountForm] = useState(true);
  const [highlightedAccountId, setHighlightedAccountId] = useState<string | null>(null);
  const manageModalRef = useRef<HTMLDivElement>(null);
  const [accounts, setAccounts] = useState<DashboardAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountFormError, setAccountFormError] = useState('');
  const [editingAccount, setEditingAccount] = useState<DashboardAccount | null>(null);
  const [newAccName, setNewAccName] = useState('');
  const [newAccEmail, setNewAccEmail] = useState('');
  const [newAccPhone, setNewAccPhone] = useState('');
  const [newAccPassword, setNewAccPassword] = useState('');
  const [showAccPassword, setShowAccPassword] = useState(false);
  const [newAccRole, setNewAccRole] = useState<'member' | 'staff' | 'admin'>('member');
  const [savingAccount, setSavingAccount] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DashboardAccount | null>(null);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  // Member personal order filtering
  const [memberStatusTab, setMemberStatusTab] = useState<'ALL' | MemberOrderStatus>('ALL');

  const showSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 4000);
  };

  const loadDashboard = useCallback(async () => {
    try {
      setError('');
      const res = await membersApi.getDashboard(selectedMonth);
      if (res.role === 'member') {
        setMemberData(res);
        setAdminData(null);
      } else {
        setAdminData(res);
        setMemberData(null);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [selectedMonth]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useMemberRealtime((ev) => {
    if (ev.type.startsWith('MEMBER_ORDER_') || ev.type === 'MEMBER_SETTINGS_UPDATED') {
      loadDashboard();
    }
  });

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, memberOrderStatusFilter, selectedMonth]);

  const loadMemberDetail = useCallback(async (memberId: string, month: string, status: string) => {
    setDetailLoading(true);
    try {
      const res = await membersApi.getMemberDetail(memberId, { month, status });
      setDetailData(res);
    } catch (err: any) {
      setError(err.message || 'Failed to load member details');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openMemberDetail = (row: MemberOverviewRow) => {
    setDetailModalMember(row);
    setDetailStatusFilter('ALL');
    setDetailMonthFilter(selectedMonth);
    setExpandedOrderId(null);
    loadMemberDetail(row.memberId, selectedMonth, 'ALL');
  };

  useEffect(() => {
    if (detailModalMember) {
      loadMemberDetail(detailModalMember.memberId, detailMonthFilter, detailStatusFilter);
    }
  }, [detailModalMember, detailMonthFilter, detailStatusFilter, loadMemberDetail]);

  const scrollToAccountInModal = useCallback((accountId: string) => {
    const attemptScroll = () => {
      const container = manageModalRef.current;
      if (!container) return;
      const matches = container.querySelectorAll<HTMLElement>(`[data-account-id="${accountId}"]`);
      for (const el of Array.from(matches)) {
        if (el.offsetParent !== null) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          break;
        }
      }
    };
    requestAnimationFrame(() => {
      setTimeout(attemptScroll, 80);
    });
  }, []);

  const loadAccounts = async () => {
    setAccountsLoading(true);
    try {
      const list = await membersApi.listUsers();
      const filtered = isStaff ? list.filter(a => a.role === 'member') : list;
      const sorted = [...filtered].sort((a, b) => {
        if (a.id === 'admin_1') return -1;
        if (b.id === 'admin_1') return 1;
        const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        if (tA !== tB) return tA - tB;
        return a.name.localeCompare(b.name);
      });
      setAccounts(sorted);
    } catch (err: any) {
      setAccountFormError(err.message || 'Failed to load accounts');
    } finally {
      setAccountsLoading(false);
    }
  };

  const openManageUsers = () => {
    setShowManageUsersModal(true);
    setShowAccountForm(true);
    setHighlightedAccountId(null);
    setEditingAccount(null);
    setNewAccName('');
    setNewAccEmail('');
    setNewAccPhone('');
    setNewAccPassword('');
    setNewAccRole('member');
    setAccountFormError('');
    loadAccounts();
  };

  const startEditAccount = (acc: DashboardAccount) => {
    setShowAccountForm(true);
    setEditingAccount(acc);
    setNewAccName(acc.name);
    setNewAccEmail(acc.email);
    setNewAccPhone(extractIraqSuffixFromStored(acc.phone || ''));
    setNewAccPassword('');
    setNewAccRole(acc.role);
    setAccountFormError('');
    if (manageModalRef.current) {
      manageModalRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const openEditMemberFromOverview = (row: MemberOverviewRow) => {
    setShowManageUsersModal(true);
    setShowAccountForm(true);
    loadAccounts();
    startEditAccount({
      id: row.memberId,
      name: row.name,
      email: row.email,
      phone: row.phone || '',
      role: row.role || 'member',
      isActive: row.isActive,
    });
  };

  const openDeleteMemberFromOverview = (row: MemberOverviewRow) => {
    setDeleteTarget({
      id: row.memberId,
      name: row.name,
      email: row.email,
      phone: row.phone || '',
      role: row.role || 'member',
      isActive: row.isActive,
    });
  };

  const cancelEditAccount = () => {
    setEditingAccount(null);
    setNewAccName('');
    setNewAccEmail('');
    setNewAccPhone('');
    setNewAccPassword('');
    setNewAccRole('member');
    setAccountFormError('');
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountFormError('');

    const restDigits = newAccPhone.replace(/\D/g, '');
    if (restDigits.length > 0 && restDigits.length !== 9) {
      setAccountFormError('Phone number must contain 9 digits after +964 07 (e.g. +964 0700 000 0000).');
      return;
    }
    const formattedPhone =
      restDigits.length === 9
        ? `+964 07${restDigits.slice(0, 2)} ${restDigits.slice(2, 5)} ${restDigits.slice(5)}`
        : '';

    setSavingAccount(true);
    try {
      let targetAccountId: string | null = null;
      if (editingAccount) {
        const updated = await membersApi.updateUser(editingAccount.id, {
          name: newAccName,
          email: newAccEmail,
          phone: formattedPhone,
          role: isAdmin ? newAccRole : undefined,
          password: newAccPassword || undefined,
        });
        targetAccountId = updated.id;
        showSuccess(`Updated account for ${newAccName}.`);
      } else {
        const created = await membersApi.createUser({
          name: newAccName,
          email: newAccEmail,
          phone: formattedPhone,
          password: newAccPassword,
          role: isAdmin ? newAccRole : 'member',
        });
        targetAccountId = created.id;
        showSuccess(`Created ${isAdmin ? newAccRole : 'member'} account for ${newAccName}.`);
      }
      cancelEditAccount();
      setShowAccountForm(false);
      await loadAccounts();
      await loadDashboard();
      if (targetAccountId) {
        setHighlightedAccountId(targetAccountId);
        scrollToAccountInModal(targetAccountId);
        setTimeout(() => {
          setHighlightedAccountId(prev => (prev === targetAccountId ? null : prev));
        }, 4500);
      }
    } catch (err: any) {
      setAccountFormError(err.message || 'Failed to save account.');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleToggleActive = async (acc: DashboardAccount) => {
    try {
      await membersApi.updateUser(acc.id, { isActive: !acc.isActive });
      showSuccess(`${acc.name} is now ${!acc.isActive ? 'active' : 'deactivated'}.`);
      await loadAccounts();
      await loadDashboard();
    } catch (err: any) {
      setAccountFormError(err.message || 'Failed to update status.');
    }
  };

  const handleDeleteAccount = async () => {
    if (!deleteTarget) return;
    setIsDeletingAccount(true);
    try {
      await membersApi.deleteUser(deleteTarget.id);
      if (editingAccount?.id === deleteTarget.id) {
        cancelEditAccount();
      }
      if (detailModalMember?.memberId === deleteTarget.id) {
        setDetailModalMember(null);
      }
      showSuccess(`Removed account ${deleteTarget.name}.`);
      setDeleteTarget(null);
      if (showManageUsersModal) {
        await loadAccounts();
      }
      await loadDashboard();
    } catch (err: any) {
      const msg = err.message || 'Failed to delete account.';
      setAccountFormError(msg);
      if (!showManageUsersModal) {
        setError(msg);
      }
      setDeleteTarget(null);
    } finally {
      setIsDeletingAccount(false);
    }
  };

  // Filtered member rows for Admin/Staff table
  const filteredMembers = (adminData?.membersOverview || []).filter(m => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch = !q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (memberOrderStatusFilter === 'Pending') return m.pendingOrders > 0;
    if (memberOrderStatusFilter === 'Accepted') return m.acceptedOrders > 0;
    if (memberOrderStatusFilter === 'Submitted') return m.submittedOrders > 0;
    if (memberOrderStatusFilter === 'Completed') return m.completedOrders > 0;
    if (memberOrderStatusFilter === 'Cancelled') return m.cancelledOrders > 0;
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filteredMembers.length / ITEMS_PER_PAGE));
  const paginatedMembers = filteredMembers.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);

  const memberOrdersFiltered = (memberData?.orders || [])
    .filter(o => (memberStatusTab === 'ALL' ? true : o.status === memberStatusTab))
    .sort((a, b) => {
      const groupA = a.status === 'Completed' || a.status === 'Cancelled' ? 1 : 0;
      const groupB = b.status === 'Completed' || b.status === 'Cancelled' ? 1 : 0;
      if (groupA !== groupB) return groupA - groupB;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-3">
          <RefreshCw className="w-7 h-7 text-[#711612] animate-spin" />
          <p className="text-sm font-medium text-slate-500">Loading Members Dashboard...</p>
        </div>
      ) : isMember && memberData ? (
        /* ===================== MEMBER DASHBOARD VIEW ===================== */
        <div className="space-y-6">
          {/* Header Banner with Monthly & All-Months Earnings */}
          <div className="bg-gradient-to-r from-[#711612] via-[#8B1E1A] to-[#57100D] text-white rounded-2xl p-5 sm:p-6 shadow-lg border border-[#D4AF37]/30 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-widest text-[#D4AF37] font-bold">Member Performance</p>
                <h2 className="text-2xl font-display font-bold mt-1">Welcome, {user?.name}</h2>
                <p className="text-xs text-white/80 mt-1">
                  Earn <span className="font-bold text-[#D4AF37]">{(memberData.rewardPerOrder ?? 5000).toLocaleString()} IQD</span> for every completed order approved by Admin or Staff.
                </p>
              </div>

              <div className="bg-black/25 backdrop-blur-sm border border-[#D4AF37]/40 rounded-xl px-4 sm:px-5 py-3.5 min-w-[260px] space-y-2">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <select
                      value={selectedMonth}
                      onChange={(e) => setSelectedMonth(e.target.value)}
                      className="bg-black/40 border border-white/15 rounded-md px-2 py-1 text-[11px] font-bold text-[#D4AF37] focus:outline-none"
                    >
                      {memberData.earningsHistory.map(h => (
                        <option key={h.month} value={h.month} className="text-slate-900 bg-white">
                          {formatMonthLabel(h.month)}
                        </option>
                      ))}
                    </select>
                  </div>

                <div className="flex items-baseline justify-between gap-4">
                  <div>
                    <div className="text-2xl sm:text-3xl font-extrabold text-white">
                      {memberData.selectedMonthEarnings.earnings.toLocaleString()} <span className="text-sm font-bold text-[#D4AF37]">IQD</span>
                    </div>
                    <div className="text-[11px] text-white/75">
                      {memberData.selectedMonthEarnings.completedOrders} completed &bull; {(memberData.rewardPerOrder ?? 5000).toLocaleString()} IQD / order
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-white/15 flex items-center justify-between text-[11px]">
                  <span className="text-white/75 font-semibold">Total Lifetime Earnings</span>
                  <span className="font-extrabold text-[#D4AF37]">
                    {memberData.totalLifetimeEarnings.toLocaleString()} IQD
                  </span>
                </div>
              </div>
            </div>

          </div>

          {/* 5 Statistics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-slate-500">Total Assigned</span>
                <ClipboardList className="w-4 h-4 text-[#711612]" />
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-2">{memberData.stats.totalAssigned}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-blue-600">Accepted</span>
                <Clock className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-2xl font-extrabold text-blue-700 mt-2">{memberData.stats.accepted}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-purple-600">Submitted</span>
                <FileCheck className="w-4 h-4 text-purple-600" />
              </div>
              <div className="text-2xl font-extrabold text-purple-700 mt-2">{memberData.stats.submitted}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-emerald-600">Completed</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-2">{memberData.stats.completed}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-red-600">Cancelled</span>
                <XCircle className="w-4 h-4 text-red-600" />
              </div>
              <div className="text-2xl font-extrabold text-red-700 mt-2">{memberData.stats.cancelled}</div>
            </div>
          </div>

          {/* Member Orders Overview Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">Your Orders Overview</h3>
                <p className="text-xs text-slate-500">Track status, submission dates, completion dates, and earned rewards.</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'Pending', 'Accepted', 'Submitted', 'Completed', 'Cancelled'] as const).map(st => (
                  <button
                    key={st}
                    onClick={() => setMemberStatusTab(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                      memberStatusTab === st
                        ? 'bg-[#711612] text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {memberOrdersFiltered.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">No orders match the selected filter.</div>
            ) : (
              <>
                {/* Mobile Card List */}
                <div className="md:hidden space-y-3">
                  {memberOrdersFiltered.map(ord => (
                    <div key={ord._id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{ord.orderCode}</span>
                        <span className={`inline-flex px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${getStatusBadgeClass(ord.status)}`}>
                          {ord.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 line-clamp-2">
                        {ord.submittedForm?.productTitle || ord.note || ord.link || 'Assigned task'}
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-[11px]">
                        <div>
                          <span className="text-slate-400 block">Submitted</span>
                          <span className="text-slate-700 font-medium">{ord.submittedAt ? formatDateTime(ord.submittedAt) : '—'}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Completed</span>
                          <span className="text-slate-700 font-medium">
                            {ord.completedAt ? formatDateTime(ord.completedAt) : ord.cancelledAt ? 'Cancelled' : '—'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                        <span className="text-slate-500 font-semibold">Reward Earned</span>
                        {ord.status === 'Completed' ? (
                          <span className="font-extrabold text-emerald-700">+{(ord.rewardAmount ?? memberData.rewardPerOrder ?? 5000).toLocaleString()} IQD</span>
                        ) : (
                          <span className="font-bold text-slate-400">0 IQD</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Tablet / Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                        <th className="py-3 pr-4">Order</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Submitted Date</th>
                        <th className="py-3 px-4">Completion Date</th>
                        <th className="py-3 pl-4 text-right">Reward Earned</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {memberOrdersFiltered.map(ord => (
                        <tr key={ord._id} className="hover:bg-slate-50">
                          <td className="py-3.5 pr-4">
                            <div className="font-bold text-slate-900">{ord.orderCode}</div>
                            <div className="text-[11px] text-slate-500 truncate max-w-xs">
                              {ord.submittedForm?.productTitle || ord.note || ord.link || 'Assigned task'}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <span className={`inline-flex px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${getStatusBadgeClass(ord.status)}`}>
                              {ord.status}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-slate-600">
                            {ord.submittedAt ? formatDateTime(ord.submittedAt) : '—'}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600">
                            {ord.completedAt ? formatDateTime(ord.completedAt) : ord.cancelledAt ? `Cancelled (${formatDateTime(ord.cancelledAt)})` : '—'}
                          </td>
                          <td className="py-3.5 pl-4 text-right font-extrabold">
                            {ord.status === 'Completed' ? (
                              <span className="text-emerald-700">+{(ord.rewardAmount ?? memberData.rewardPerOrder ?? 5000).toLocaleString()} IQD</span>
                            ) : (
                              <span className="text-slate-400">0 IQD</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      ) : adminData ? (
        /* ===================== ADMIN & STAFF DASHBOARD VIEW ===================== */
        <div className="space-y-6">
          {/* Top Controls */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Members & Rewards Overview</h2>
              <p className="text-xs text-slate-500">
                Monitor member performance, monthly earnings ({(adminData.rewardPerOrder ?? 5000).toLocaleString()} IQD per completed order), and order activity.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <Calendar className="w-4 h-4 text-[#711612]" />
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none"
                >
                  {adminData.availableMonths.map(m => (
                    <option key={m} value={m}>{formatMonthLabel(m)}</option>
                  ))}
                </select>
              </div>

              <button
                onClick={openManageUsers}
                className="px-4 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-lg shadow flex items-center gap-2 border border-[#D4AF37]/30 transition"
              >
                <UserPlus className="w-4 h-4 text-[#D4AF37]" />
                <span>{isAdmin ? 'Manage Members & Staff' : 'Manage Members'}</span>
              </button>
            </div>
          </div>

          {/* 8 Overall Statistics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-slate-500">
                  {isAdmin ? 'Total Members & Staff' : 'Total Members'}
                </span>
                <Users className="w-4 h-4 text-[#711612]" />
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-2">{adminData.overallStats.totalMembers}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-slate-500">Total Orders</span>
                <ClipboardList className="w-4 h-4 text-slate-700" />
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-2">{adminData.overallStats.totalOrders}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-amber-600">Pending</span>
                <Clock className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-2">{adminData.overallStats.pendingOrders}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-blue-600">Accepted</span>
                <Clock className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-2xl font-extrabold text-blue-700 mt-2">{adminData.overallStats.acceptedOrders}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-purple-600">Submitted</span>
                <FileCheck className="w-4 h-4 text-purple-600" />
              </div>
              <div className="text-2xl font-extrabold text-purple-700 mt-2">{adminData.overallStats.submittedOrders}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-emerald-600">Completed</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-2">{adminData.overallStats.completedOrders}</div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-red-600">Cancelled</span>
                <XCircle className="w-4 h-4 text-red-600" />
              </div>
              <div className="text-2xl font-extrabold text-red-700 mt-2">{adminData.overallStats.cancelledOrders}</div>
            </div>

            <div className="bg-gradient-to-br from-[#711612] to-[#57100D] text-white p-5 rounded-xl border border-[#D4AF37]/40 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-[#D4AF37]">Total Rewards Paid</span>
                <Award className="w-4 h-4 text-[#D4AF37]" />
              </div>
              <div className="text-2xl font-extrabold mt-2">
                {adminData.overallStats.totalRewardsPaid.toLocaleString()} <span className="text-xs font-bold text-[#D4AF37]">IQD</span>
              </div>
            </div>
          </div>

          {/* Members Overview Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900">
                {isAdmin ? 'Members & Staff Overview' : 'Members Overview'} ({formatMonthLabel(selectedMonth)})
              </h3>

              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 w-full sm:w-auto">
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search member name or email..."
                    className="pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:border-[#711612] focus:ring-1 focus:ring-[#711612] w-full"
                  />
                </div>

                <select
                  value={memberOrderStatusFilter}
                  onChange={(e) => setMemberOrderStatusFilter(e.target.value)}
                  className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white focus:border-[#711612] w-full sm:w-auto"
                >
                  <option value="ALL">All Order Statuses</option>
                  <option value="Pending">Has Pending Orders</option>
                  <option value="Accepted">Has Accepted Orders</option>
                  <option value="Submitted">Has Submitted Orders</option>
                  <option value="Completed">Has Completed Orders</option>
                  <option value="Cancelled">Has Cancelled Orders</option>
                </select>
              </div>
            </div>

            {paginatedMembers.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <Users className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-semibold text-slate-600">No members found</p>
                <p className="text-xs text-slate-400">
                  Click &ldquo;{isAdmin ? 'Manage Members & Staff' : 'Manage Members'}&rdquo; to create a Member account.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Card View */}
                <div className="md:hidden space-y-3">
                  {paginatedMembers.map(m => (
                    <div key={m.memberId} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 truncate">{m.name}</span>
                            {m.role && (
                              <span
                                className={`px-2 py-0.5 text-[10px] rounded-full font-bold uppercase flex-shrink-0 ${
                                  m.role === 'staff'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {m.role}
                              </span>
                            )}
                            {!m.isActive && (
                              <span className="px-2 py-0.5 text-[10px] rounded-full bg-red-100 text-red-700 font-bold">
                                Inactive
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">{m.email}</div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <button
                            onClick={() => openMemberDetail(m)}
                            className="p-2 rounded-lg bg-[#711612]/10 hover:bg-[#711612] text-[#711612] hover:text-white transition"
                            title="View Member"
                            aria-label="View Member"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => openEditMemberFromOverview(m)}
                            className="p-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-[#711612] transition"
                            title="Edit Member"
                            aria-label="Edit Member"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          {isAdmin && (
                            <button
                              onClick={() => openDeleteMemberFromOverview(m)}
                              className="p-2 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white transition"
                              title="Delete Member"
                              aria-label="Delete Member"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-center">
                        <div>
                          <div className="text-[10px] text-slate-400 uppercase font-bold">Orders</div>
                          <div className="font-bold text-slate-800 mt-0.5">{m.totalOrders}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400 uppercase font-bold">Completed</div>
                          <div className="font-bold text-emerald-700 mt-0.5">{m.monthlyCompletedOrders}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400 uppercase font-bold">Earnings</div>
                          <div className="font-extrabold text-[#711612] mt-0.5">{m.monthlyEarnings.toLocaleString()} IQD</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Tablet / Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                        <th className="py-3 pr-4">Member Name</th>
                        <th className="py-3 px-4">Email</th>
                        <th className="py-3 px-4 text-right">Total Orders</th>
                        <th className="py-3 px-4 text-right">Completed Orders</th>
                        <th className="py-3 px-4 text-right">Monthly Earnings</th>
                        <th className="py-3 pl-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedMembers.map(m => (
                        <tr key={m.memberId} className="hover:bg-slate-50 transition-colors">
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900">{m.name}</span>
                              {m.role && (
                                <span
                                  className={`px-2 py-0.5 text-[10px] rounded-full font-bold uppercase ${
                                    m.role === 'staff'
                                      ? 'bg-blue-100 text-blue-800'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {m.role}
                                </span>
                              )}
                              {!m.isActive && (
                                <span className="px-2 py-0.5 text-[10px] rounded-full bg-red-100 text-red-700 font-bold">
                                  Inactive
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-slate-600">{m.email}</td>
                          <td className="py-3.5 px-4 text-right font-bold text-slate-800">{m.totalOrders}</td>
                          <td className="py-3.5 px-4 text-right font-bold text-emerald-700">
                            {m.monthlyCompletedOrders}
                            <span className="text-slate-400 font-normal ml-1">({m.completedOrders} total)</span>
                          </td>
                          <td className="py-3.5 px-4 text-right font-extrabold text-[#711612]">
                            {m.monthlyEarnings.toLocaleString()} IQD
                          </td>
                          <td className="py-3.5 pl-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => openMemberDetail(m)}
                                className="p-2 rounded-lg bg-[#711612]/10 hover:bg-[#711612] text-[#711612] hover:text-white transition"
                                title="View Member"
                                aria-label="View Member"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => openEditMemberFromOverview(m)}
                                className="p-2 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 hover:text-[#711612] transition"
                                title="Edit Member"
                                aria-label="Edit Member"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              {isAdmin && (
                                <button
                                  onClick={() => openDeleteMemberFromOverview(m)}
                                  className="p-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition"
                                  title="Delete Member"
                                  aria-label="Delete Member"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-500">
                <span>Page {currentPage} of {totalPages}</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="p-1.5 rounded border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="p-1.5 rounded border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* ===================== MEMBER DETAIL MODAL (ADMIN & STAFF) ===================== */}
      {detailModalMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/70 backdrop-blur-sm" onClick={() => setDetailModalMember(null)}>
          <div
            className="bg-white rounded-2xl max-w-4xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-[#711612] text-white px-4 sm:px-6 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
              <div>
                <h3 className="text-lg font-display font-bold">{detailModalMember.name}</h3>
                <p className="text-xs text-white/80">{detailModalMember.email} {detailModalMember.phone ? `• ${detailModalMember.phone}` : ''}</p>
              </div>
              <button onClick={() => setDetailModalMember(null)} className="p-1.5 rounded-lg hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-6">
              {detailLoading || !detailData ? (
                <div className="py-10 flex justify-center">
                  <RefreshCw className="w-6 h-6 text-[#711612] animate-spin" />
                </div>
              ) : (
                <>
                  {/* Monthly + Historical Earnings */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200">
                      <div className="text-[11px] font-bold uppercase text-emerald-700">
                        {detailMonthFilter === 'ALL' ? 'Selected Period' : formatMonthLabel(detailMonthFilter)} Earnings
                      </div>
                      <div className="text-xl font-extrabold text-emerald-800 mt-1">
                        {detailData.monthlyEarnings.earnings.toLocaleString()} IQD
                      </div>
                      <div className="text-[11px] text-emerald-700">
                        {detailData.monthlyEarnings.completedOrders} completed orders
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[11px] font-bold uppercase text-slate-500">Total Lifetime Earnings</div>
                      <div className="text-xl font-extrabold text-[#711612] mt-1">
                        {detailData.totalEarnings.toLocaleString()} IQD
                      </div>
                      <div className="text-[11px] text-slate-500">All-time approved rewards</div>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[11px] font-bold uppercase text-slate-500">Assigned Orders</div>
                      <div className="text-xl font-extrabold text-slate-900 mt-1">{detailData.allOrdersCount}</div>
                      <div className="text-[11px] text-slate-500">Across all statuses</div>
                    </div>
                  </div>

                  {/* Historical Earnings */}
                  <div className="bg-slate-50 rounded-xl border border-slate-200 p-4">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-3">Historical Monthly Earnings</h4>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {detailData.earningsHistory.map(h => (
                        <div key={h.month} className="bg-white p-3 rounded-lg border border-slate-200 text-xs">
                          <div className="font-bold text-slate-800">{formatMonthLabel(h.month)}</div>
                          <div className="text-emerald-700 font-extrabold mt-0.5">{h.earnings.toLocaleString()} IQD</div>
                          <div className="text-[10px] text-slate-400">{h.completedOrders} completed</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Filters for Member's Orders */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-bold text-slate-900">Member Orders & Submitted Forms</h4>
                    <div className="flex flex-wrap gap-2">
                      <select
                        value={detailStatusFilter}
                        onChange={(e) => setDetailStatusFilter(e.target.value)}
                        className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg"
                      >
                        <option value="ALL">All Statuses</option>
                        <option value="Pending">Pending</option>
                        <option value="Accepted">Accepted</option>
                        <option value="Submitted">Submitted</option>
                        <option value="Completed">Completed</option>
                        <option value="Cancelled">Cancelled</option>
                      </select>
                      <select
                        value={detailMonthFilter}
                        onChange={(e) => setDetailMonthFilter(e.target.value)}
                        className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg"
                      >
                        <option value="ALL">All Months</option>
                        {(adminData?.availableMonths || [getCurrentMonthKey()]).map(m => (
                          <option key={m} value={m}>{formatMonthLabel(m)}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {detailData.orders.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">No orders found for this filter.</div>
                  ) : (
                    <div className="space-y-3">
                      {detailData.orders.map((ord: MemberOrder) => (
                        <div key={ord._id} className="border border-slate-200 rounded-xl p-4 space-y-2 bg-white">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-sm text-slate-900">{ord.orderCode}</span>
                              <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${getStatusBadgeClass(ord.status)}`}>
                                {ord.status}
                              </span>
                              {ord.rewardGranted && (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                  +{ord.rewardAmount.toLocaleString()} IQD
                                </span>
                              )}
                            </div>
                            <button
                              onClick={() => setExpandedOrderId(expandedOrderId === ord._id ? null : ord._id)}
                              className="text-xs font-bold text-[#711612] hover:underline"
                            >
                              {expandedOrderId === ord._id ? 'Hide Form' : 'Inspect Details'}
                            </button>
                          </div>
                          <p className="text-xs text-slate-600">{ord.note || ord.link || 'No note'}</p>

                          {expandedOrderId === ord._id && (
                            <div className="mt-3 pt-3 border-t border-slate-100 text-xs space-y-2">
                              {ord.submittedForm ? (
                                ord.submittedForm.price !== undefined ? (
                                  <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
                                    <div><span className="font-bold">Price:</span> {ord.submittedForm.price}</div>
                                    <div><span className="font-bold">Weight:</span> {ord.submittedForm.weight}</div>
                                    <div><span className="font-bold">CBM:</span> {ord.submittedForm.cbm}</div>
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
                                    <div><span className="font-bold">Customer:</span> {ord.submittedForm.customerName}</div>
                                    <div><span className="font-bold">Phone:</span> {ord.submittedForm.customerPhone}</div>
                                    <div><span className="font-bold">Product:</span> {ord.submittedForm.productTitle}</div>
                                    <div><span className="font-bold">Qty / Amount:</span> {ord.submittedForm.quantity} / {ord.submittedForm.amount} {ord.submittedForm.currency}</div>
                                    {ord.submittedForm.trackingCode && <div><span className="font-bold">Tracking:</span> {ord.submittedForm.trackingCode}</div>}
                                    {ord.submittedForm.deliveryAddress && <div><span className="font-bold">Address:</span> {ord.submittedForm.deliveryAddress}</div>}
                                    <div className="sm:col-span-2"><span className="font-bold">Completion Notes:</span> {ord.submittedForm.completionNotes}</div>
                                  </div>
                                )
                              ) : (
                                <div className="text-slate-400 italic">No submitted form yet.</div>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================== MANAGE MEMBERS & STAFF MODAL ===================== */}
      {showManageUsersModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/70 backdrop-blur-sm" onClick={() => setShowManageUsersModal(false)}>
          <div
            ref={manageModalRef}
            className="bg-white rounded-2xl max-w-4xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-[#711612] text-white px-4 sm:px-6 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-[#D4AF37]" />
                <h3 className="text-base sm:text-lg font-display font-bold">
                  {isAdmin ? 'Manage Members & Staff' : 'Manage Members'}
                </h3>
              </div>
              <button onClick={() => setShowManageUsersModal(false)} className="p-1.5 rounded-lg hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-6">
              {accountFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{accountFormError}</span>
                </div>
              )}

              {/* Add / Edit Account Form (collapses after creation so user sees newly created account) */}
              {showAccountForm ? (
                <form onSubmit={handleSaveAccount} autoComplete="off" className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-slate-900">
                      {editingAccount ? `Edit Account: ${editingAccount.name}` : 'Create New Account'}
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        cancelEditAccount();
                        setShowAccountForm(false);
                      }}
                      className="text-xs font-bold text-slate-500 hover:text-slate-800"
                    >
                      {editingAccount ? 'Cancel Edit' : 'Hide Form'}
                    </button>
                  </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Full Name *</label>
                    <input
                      type="text"
                      name="create_account_fullname"
                      autoComplete="off"
                      required
                      value={newAccName}
                      onChange={(e) => setNewAccName(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Email *</label>
                    <input
                      type="email"
                      name="create_account_email"
                      autoComplete="off"
                      readOnly={!editingAccount}
                      onFocus={(e) => { if (!editingAccount) e.currentTarget.removeAttribute('readonly'); }}
                      required
                      value={newAccEmail}
                      onChange={(e) => setNewAccEmail(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Phone</label>
                    <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden focus-within:border-[#711612] focus-within:ring-1 focus-within:ring-[#711612]">
                      <span className="px-2.5 py-2 bg-slate-100 border-r border-slate-300 font-bold text-slate-700 select-none whitespace-nowrap">
                        +964
                      </span>
                      <span className="pl-3 py-2 font-bold text-slate-700 select-none whitespace-nowrap">
                        07
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        name="create_account_phone"
                        autoComplete="off"
                        maxLength={11}
                        value={newAccPhone}
                        onChange={(e) => setNewAccPhone(formatIraqSuffixDigits(e.target.value))}
                        className="w-full pl-0.5 pr-3 py-2 bg-white focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Password {editingAccount ? '(leave blank to keep)' : '*'}
                    </label>
                    <div className="relative">
                      <input
                        type={showAccPassword ? 'text' : 'password'}
                        name="create_account_password"
                        autoComplete="new-password"
                        readOnly
                        onFocus={(e) => e.currentTarget.removeAttribute('readonly')}
                        required={!editingAccount}
                        minLength={editingAccount && !newAccPassword ? undefined : 6}
                        value={newAccPassword}
                        onChange={(e) => setNewAccPassword(e.target.value)}
                        className="w-full pl-3 pr-10 py-2 border border-slate-300 rounded-lg bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAccPassword(prev => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 transition-colors"
                        aria-label={showAccPassword ? 'Hide password' : 'Show password'}
                      >
                        {showAccPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Role *</label>
                    <select
                      value={isAdmin ? newAccRole : 'member'}
                      disabled={!isAdmin}
                      onChange={(e) => setNewAccRole(e.target.value as any)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 font-semibold"
                    >
                      <option value="member">Member</option>
                      {isAdmin && <option value="staff">Staff</option>}
                      {isAdmin && <option value="admin">Admin</option>}
                    </select>
                  </div>
                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={savingAccount}
                        className="w-full py-2.5 px-4 bg-[#711612] hover:bg-[#57100d] text-white font-bold rounded-lg shadow transition disabled:opacity-50"
                      >
                        {savingAccount ? 'Saving...' : editingAccount ? 'Save Changes' : 'Create Account'}
                      </button>
                    </div>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
                  <div className="text-xs text-slate-600 font-medium">
                    {successMsg || 'All accounts are listed below.'}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      cancelEditAccount();
                      setShowAccountForm(true);
                    }}
                    className="px-4 py-2 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-lg shadow flex items-center gap-2 border border-[#D4AF37]/30 transition"
                  >
                    <UserPlus className="w-4 h-4 text-[#D4AF37]" />
                    <span>Create New Account</span>
                  </button>
                </div>
              )}

              {/* Accounts List: Mobile Cards + Tablet/Desktop Table */}
              <div>
                {accountsLoading ? (
                  <div className="py-6 text-center text-xs text-slate-500">Loading accounts...</div>
                ) : (
                  <>
                    <div className="sm:hidden space-y-3">
                      {accounts.map(acc => {
                        const canEdit = acc.id !== 'admin_1' && (isAdmin || (isStaff && acc.role === 'member'));
                        const canDelete = isAdmin && acc.id !== 'admin_1' && acc.id !== user?.id;
                        return (
                          <div
                            key={acc.id}
                            data-account-id={acc.id}
                            className={`p-3.5 rounded-xl border space-y-2 text-xs transition-all duration-500 ${
                              highlightedAccountId === acc.id
                                ? 'bg-amber-50 border-[#D4AF37] ring-2 ring-[#D4AF37]/50'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 truncate">{acc.name}</div>
                                <div className="text-[11px] text-slate-500 truncate">{acc.email}</div>
                              </div>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase flex-shrink-0 ${
                                acc.role === 'admin'
                                  ? 'bg-[#711612]/10 text-[#711612]'
                                  : acc.role === 'staff'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}>
                                {acc.role}
                              </span>
                            </div>
                            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                acc.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                              }`}>
                                {acc.isActive ? 'Active' : 'Inactive'}
                              </span>
                              <div className="inline-flex items-center gap-2">
                                {canEdit && (
                                  <>
                                    <button
                                      onClick={() => startEditAccount(acc)}
                                      className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100"
                                    >
                                      <Edit2 className="w-3.5 h-3.5" />
                                    </button>
                                    {acc.id !== user?.id && (
                                      <button
                                        onClick={() => handleToggleActive(acc)}
                                        className="px-2 py-1 rounded text-[10px] font-bold border border-slate-200"
                                      >
                                        {acc.isActive ? 'Deactivate' : 'Activate'}
                                      </button>
                                    )}
                                  </>
                                )}
                                {canDelete && (
                                  <button
                                    onClick={() => setDeleteTarget(acc)}
                                    className="p-1.5 rounded-lg text-red-500 hover:bg-red-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                            <th className="py-2.5 pr-4">Name</th>
                            <th className="py-2.5 px-4">Email</th>
                            <th className="py-2.5 px-4">Role</th>
                            <th className="py-2.5 px-4">Status</th>
                            <th className="py-2.5 pl-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {accounts.map(acc => {
                            const canEdit = acc.id !== 'admin_1' && (isAdmin || (isStaff && acc.role === 'member'));
                            const canDelete = isAdmin && acc.id !== 'admin_1' && acc.id !== user?.id;
                            return (
                              <tr
                                key={acc.id}
                                data-account-id={acc.id}
                                className={`transition-colors duration-500 ${
                                  highlightedAccountId === acc.id
                                    ? 'bg-amber-50 ring-2 ring-inset ring-[#D4AF37]/60'
                                    : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-3 pr-4 font-bold text-slate-900">{acc.name}</td>
                                <td className="py-3 px-4 text-slate-600">{acc.email}</td>
                                <td className="py-3 px-4">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    acc.role === 'admin'
                                      ? 'bg-[#711612]/10 text-[#711612]'
                                      : acc.role === 'staff'
                                      ? 'bg-blue-100 text-blue-800'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}>
                                    {acc.role}
                                  </span>
                                </td>
                                <td className="py-3 px-4">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    acc.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                                  }`}>
                                    {acc.isActive ? 'Active' : 'Inactive'}
                                  </span>
                                </td>
                                <td className="py-3 pl-4 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    {canEdit && (
                                      <>
                                        <button
                                          onClick={() => startEditAccount(acc)}
                                          className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-[#711612]"
                                          title="Edit"
                                        >
                                          <Edit2 className="w-3.5 h-3.5" />
                                        </button>
                                        {acc.id !== user?.id && (
                                          <button
                                            onClick={() => handleToggleActive(acc)}
                                            className="px-2 py-1 rounded text-[10px] font-bold border border-slate-200 hover:bg-slate-100"
                                          >
                                            {acc.isActive ? 'Deactivate' : 'Activate'}
                                          </button>
                                        )}
                                      </>
                                    )}
                                    {canDelete && (
                                      <button
                                        onClick={() => setDeleteTarget(acc)}
                                        className="p-1.5 rounded-lg text-red-500 hover:bg-red-50"
                                        title="Delete"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!deleteTarget}
        title="Delete Account"
        message={`Are you sure you want to delete ${deleteTarget?.name} (${deleteTarget?.email})?`}
        confirmText="Delete Account"
        type="danger"
        isLoading={isDeletingAccount}
        onConfirm={handleDeleteAccount}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
