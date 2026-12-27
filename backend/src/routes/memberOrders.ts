import { Router, Response } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import MemberOrder from '../models/MemberOrder';
import MemberReward from '../models/MemberReward';
import MemberSettings from '../models/MemberSettings';
import MemberTransaction from '../models/MemberTransaction';
import { AuthRequest, requireDashboardRoles, getEffectiveRole } from '../middleware/auth';
import { isFeatureOn, sendFeatureDisabled } from '../utils/featureFlags';

// Switch: Admin -> Settings -> Website sections -> membersFinancials (gifts, cash payments, deductions, Mark as Sold)
const requireMembersFinancials = async (_req: any, res: any, next: any) => {
  if (!(await isFeatureOn('membersFinancials'))) return sendFeatureDisabled(res, 'membersFinancials');
  next();
};
import { memberStore, MemberOrderData, MemberSettingsData, MemberTransactionData } from '../memberStore';
import { memberRealtimeHub } from '../memberRealtime';
import { findDashboardAccountById, listDashboardAccounts } from './members';
import {
  sendNewMemberOrderNotifications,
  sendSenderVerificationCodeEmail,
  saveAndVerifySmtpPass,
  getSmtpConfig,
  MemberOrderEmailNotificationResult,
} from '../utils/mailer';
import {
  notifyActiveMembersOnNewOrder,
  notifyAssignedMemberOnOrderRequestUpdated,
  notifyAdminOnTaskAccepted,
  notifyAdminOnTaskResponseSubmitted,
  notifyAdminOnTaskResponseUpdated,
  getRecentMemberActivityNotificationLogs,
  MemberOrderWhatsAppSummary,
} from '../services/memberOrderNotificationService';
import {
  notifyMemberCommissionCredited,
  notifyMemberGiftAdded,
  notifyMemberManualDeduction,
  notifyMemberFullBalancePaid,
  MemberFinancialWhatsAppResult,
} from '../services/memberFinancialNotificationService';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;

export const REWARD_PER_COMPLETED_ORDER = 5000;

async function getLiveMemberSettings(): Promise<MemberSettingsData> {
  if (isDbConnected()) {
    let doc: any = await MemberSettings.findOne({ key: 'default' }).lean();
    if (!doc) {
      doc = (await MemberSettings.create({
        key: 'default',
        senderEmail: 'Wazhamyassin98@gmail.com',
        senderEmailVerified: true,
        rewardPerOrder: REWARD_PER_COMPLETED_ORDER,
      })).toObject();
    }
    return {
      senderEmail: doc.senderEmail || 'Wazhamyassin98@gmail.com',
      senderEmailVerified: doc.senderEmailVerified !== false,
      rewardPerOrder: Number.isFinite(Number(doc.rewardPerOrder)) ? Number(doc.rewardPerOrder) : REWARD_PER_COMPLETED_ORDER,
      notifyOnTaskAccepted: doc.notifyOnTaskAccepted !== false,
      notifyOnTaskResponseSubmitted: doc.notifyOnTaskResponseSubmitted !== false,
      notifyOnTaskResponseUpdated: doc.notifyOnTaskResponseUpdated !== false,
      pendingEmailVerification: doc.pendingEmailVerification
        ? {
            email: doc.pendingEmailVerification.email,
            code: doc.pendingEmailVerification.code,
            expiresAt: new Date(doc.pendingEmailVerification.expiresAt).toISOString(),
          }
        : null,
      updatedBy: doc.updatedBy || '',
      updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
    };
  }
  return memberStore.getSettings();
}

async function persistMemberSettings(patch: Partial<MemberSettingsData>): Promise<MemberSettingsData> {
  if (isDbConnected()) {
    const updateDoc: any = {};
    if (patch.senderEmail !== undefined) updateDoc.senderEmail = patch.senderEmail;
    if (patch.senderEmailVerified !== undefined) updateDoc.senderEmailVerified = patch.senderEmailVerified;
    if (patch.rewardPerOrder !== undefined) updateDoc.rewardPerOrder = patch.rewardPerOrder;
    if (patch.notifyOnTaskAccepted !== undefined) updateDoc.notifyOnTaskAccepted = Boolean(patch.notifyOnTaskAccepted);
    if (patch.notifyOnTaskResponseSubmitted !== undefined) updateDoc.notifyOnTaskResponseSubmitted = Boolean(patch.notifyOnTaskResponseSubmitted);
    if (patch.notifyOnTaskResponseUpdated !== undefined) updateDoc.notifyOnTaskResponseUpdated = Boolean(patch.notifyOnTaskResponseUpdated);
    if (patch.updatedBy !== undefined) updateDoc.updatedBy = patch.updatedBy;
    if (patch.pendingEmailVerification !== undefined) {
      updateDoc.pendingEmailVerification = patch.pendingEmailVerification
        ? {
            email: patch.pendingEmailVerification.email,
            code: patch.pendingEmailVerification.code,
            expiresAt: new Date(patch.pendingEmailVerification.expiresAt),
          }
        : null;
    }

    const updated: any = await MemberSettings.findOneAndUpdate(
      { key: 'default' },
      { $set: updateDoc },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    ).lean();

    return {
      senderEmail: updated.senderEmail || 'Wazhamyassin98@gmail.com',
      senderEmailVerified: updated.senderEmailVerified !== false,
      rewardPerOrder: Number.isFinite(Number(updated.rewardPerOrder))
        ? Number(updated.rewardPerOrder)
        : REWARD_PER_COMPLETED_ORDER,
      notifyOnTaskAccepted: updated.notifyOnTaskAccepted !== false,
      notifyOnTaskResponseSubmitted: updated.notifyOnTaskResponseSubmitted !== false,
      notifyOnTaskResponseUpdated: updated.notifyOnTaskResponseUpdated !== false,
      pendingEmailVerification: updated.pendingEmailVerification
        ? {
            email: updated.pendingEmailVerification.email,
            code: updated.pendingEmailVerification.code,
            expiresAt: new Date(updated.pendingEmailVerification.expiresAt).toISOString(),
          }
        : null,
      updatedBy: updated.updatedBy || '',
      updatedAt: updated.updatedAt ? new Date(updated.updatedAt).toISOString() : new Date().toISOString(),
    };
  }
  return memberStore.updateSettings(patch);
}

export const getMonthKey = (dateInput?: string | Date): string => {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const orderIdFilter = (rawId: string) => {
  const clauses: any[] = [{ orderCode: rawId }];
  if (mongoose.Types.ObjectId.isValid(rawId)) clauses.push({ _id: rawId });
  return { $or: clauses };
};

const sanitizeOrderForRole = (order: any, role: string) => {
  const plain = typeof order.toObject === 'function' ? order.toObject() : { ...order };
  if (role === 'admin') {
    return plain;
  }
  if (role === 'staff') {
    // Staff sees operational order details & lastEditedAt, but complete editHistory is Super Admin only
    const { editHistory: _hiddenHistory, ...staffSafe } = plain;
    return staffSafe;
  }
  // Members must not see internal administrative, complete editHistory, or customer contact fields
  const {
    createdById,
    createdByName,
    createdByRole,
    reviewedById,
    reviewedByName,
    activityLog,
    editHistory,
    contactName,
    contactPhone,
    socialMediaLink,
    ...memberSafe
  } = plain;
  return memberSafe;
};

// Per-order async mutex for concurrent edit protection (prevents lost updates & duplicate edits)
const memberOrderEditLocks = new Map<string, Promise<void>>();
async function withMemberOrderEditLock<T>(orderKey: string, fn: () => Promise<T>): Promise<T> {
  const key = String(orderKey);
  const prev = memberOrderEditLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(resolve => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  memberOrderEditLocks.set(key, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (memberOrderEditLocks.get(key) === chained) {
      memberOrderEditLocks.delete(key);
    }
  }
}

function summarizeAuditValue(key: string, val: any): any {
  if (key === 'photo' || key === 'proofImage') {
    if (!val) return '(none)';
    const s = String(val);
    return s.startsWith('data:image/')
      ? `[Image (${Math.round(s.length / 1024)} KB, #${crypto.createHash('sha256').update(s).digest('hex').slice(0, 8)})]`
      : s.slice(0, 120);
  }
  if (key === 'additionalPhotos') {
    const arr = Array.isArray(val) ? val : [];
    return `${arr.length} additional image(s)`;
  }
  return val;
}

function buildPublicMemberOrderUrl(req: AuthRequest, orderCode: string): string {
  const envBase = String(process.env.FRONTEND_URL || process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  const originHeader = String(req.get('origin') || '').trim().replace(/\/+$/, '');
  const base = envBase || originHeader || 'https://ordercenteriq.com';
  return `${base}/admin/members/orders?search=${encodeURIComponent(orderCode)}`;
}

const isFinishedStatus = (status?: string) => status === 'Completed' || status === 'Cancelled';

const sortOrdersActiveFirst = <T extends { status?: string; createdAt?: string | Date }>(list: T[]): T[] => {
  return [...list].sort((a, b) => {
    const groupA = isFinishedStatus(a.status) ? 1 : 0;
    const groupB = isFinishedStatus(b.status) ? 1 : 0;
    if (groupA !== groupB) return groupA - groupB;
    const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return tB - tA;
  });
};

async function fetchAllOrders(): Promise<any[]> {
  const list: any[] = isDbConnected()
    ? await MemberOrder.find().sort({ createdAt: -1 }).lean()
    : memberStore.getAllOrders();
  return sortOrdersActiveFirst(list);
}

async function fetchAllRewards(): Promise<any[]> {
  if (isDbConnected()) {
    return await MemberReward.find().sort({ approvedAt: -1 }).lean();
  }
  return memberStore.getAllRewards();
}

async function fetchAllTransactions(): Promise<any[]> {
  if (isDbConnected()) {
    return await MemberTransaction.find().sort({ createdAt: -1 }).lean();
  }
  return memberStore.getAllTransactions();
}

async function findTransactionByClientRequestId(clientRequestId: string): Promise<any | null> {
  if (!clientRequestId) return null;
  if (isDbConnected()) {
    return await MemberTransaction.findOne({ clientRequestId }).lean();
  }
  return memberStore.findTransactionByClientRequestId(clientRequestId);
}

async function generateMemberTransactionId(): Promise<string> {
  const year = new Date().getFullYear();
  if (isDbConnected()) {
    const count = await MemberTransaction.countDocuments();
    let seq = count + 1;
    let candidate = `MTX-${year}-${String(seq).padStart(5, '0')}`;
    while (await MemberTransaction.exists({ transactionId: candidate })) {
      seq += 1;
      candidate = `MTX-${year}-${String(seq).padStart(5, '0')}`;
    }
    return candidate;
  }
  const existing = memberStore.getAllTransactions();
  let seq = existing.length + 1;
  let candidate = `MTX-${year}-${String(seq).padStart(5, '0')}`;
  while (existing.some(t => t.transactionId === candidate)) {
    seq += 1;
    candidate = `MTX-${year}-${String(seq).padStart(5, '0')}`;
  }
  return candidate;
}

// Per-member async mutex to serialize gift/cash payment operations and prevent race conditions
const memberFinanceLocks = new Map<string, Promise<void>>();
async function withMemberFinanceLock<T>(memberId: string, fn: () => Promise<T>): Promise<T> {
  const key = String(memberId);
  const prev = memberFinanceLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(resolve => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  memberFinanceLocks.set(key, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (memberFinanceLocks.get(key) === chained) {
      memberFinanceLocks.delete(key);
    }
  }
}

export interface UnifiedMemberFinancialTransaction {
  transactionId: string;
  memberId: string;
  type: 'Commission' | 'Gift' | 'Cash Payment' | 'Manual Deduction';
  paymentMode?: 'partial' | 'full';
  amount: number;
  currency: string;
  note: string;
  createdAt: string;
  adminId: string;
  adminName: string;
  orderCode?: string;
  balanceBefore?: number;
  balanceAfter?: number;
}

function computeMemberFinancialSummary(memberId: string, allRewards: any[], allTransactions: any[]) {
  const targetId = String(memberId);
  const memberRewards = allRewards.filter(r => String(r.memberId) === targetId);
  const memberTxs = allTransactions.filter(t => String(t.memberId) === targetId);

  const totalCommissions = memberRewards.reduce(
    (sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER),
    0
  );
  const totalGifts = memberTxs
    .filter(t => t.type === 'Gift')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const totalCashPaid = memberTxs
    .filter(t => t.type === 'Cash Payment')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const totalDeductions = memberTxs
    .filter(t => t.type === 'Manual Deduction')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  // Available Balance = Total Earned Commissions + Total Gifts - Total Cash Payments - Manual Deductions
  const availableBalance =
    Math.round((totalCommissions + totalGifts - totalCashPaid - totalDeductions) * 100) / 100;

  const commissionHistory: UnifiedMemberFinancialTransaction[] = memberRewards.map(r => ({
    transactionId: r.orderCode ? `COM-${r.orderCode}` : `COM-${String(r._id || '').slice(-6)}`,
    memberId: targetId,
    type: 'Commission',
    amount: Number(r.amount || REWARD_PER_COMPLETED_ORDER),
    currency: r.currency || 'IQD',
    note: r.orderCode ? `Order ${r.orderCode} completed commission` : 'Order completed commission',
    createdAt: r.approvedAt
      ? new Date(r.approvedAt).toISOString()
      : r.createdAt
      ? new Date(r.createdAt).toISOString()
      : new Date().toISOString(),
    adminId: String(r.approvedById || ''),
    adminName: r.approvedByName || 'Admin',
    orderCode: r.orderCode || undefined,
  }));

  const txHistory: UnifiedMemberFinancialTransaction[] = memberTxs.map(t => ({
    transactionId: t.transactionId || String(t._id),
    memberId: targetId,
    type:
      t.type === 'Cash Payment'
        ? 'Cash Payment'
        : t.type === 'Manual Deduction'
        ? 'Manual Deduction'
        : 'Gift',
    paymentMode: t.paymentMode === 'full' || t.paymentMode === 'partial' ? t.paymentMode : undefined,
    amount: Number(t.amount || 0),
    currency: t.currency || 'IQD',
    note: t.note || '',
    createdAt: t.createdAt ? new Date(t.createdAt).toISOString() : new Date().toISOString(),
    adminId: String(t.adminId || ''),
    adminName: t.adminName || 'Admin',
    balanceBefore: typeof t.balanceBefore === 'number' ? t.balanceBefore : undefined,
    balanceAfter: typeof t.balanceAfter === 'number' ? t.balanceAfter : undefined,
  }));

  const transactions = [...commissionHistory, ...txHistory].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  return {
    currency: 'IQD',
    totalCommissions,
    totalGifts,
    totalCashPaid,
    totalDeductions,
    availableBalance,
    transactions,
  };
}

function buildMonthlyEarningsHistory(rewards: any[], memberId: string, includeMonth?: string) {
  const map = new Map<string, { month: string; completedOrders: number; earnings: number }>();

  for (const r of rewards) {
    if (String(r.memberId) !== String(memberId)) continue;
    const m = r.month || getMonthKey(r.approvedAt);
    const existing = map.get(m) || { month: m, completedOrders: 0, earnings: 0 };
    existing.completedOrders += 1;
    existing.earnings += Number(r.amount || REWARD_PER_COMPLETED_ORDER);
    map.set(m, existing);
  }

  const currentMonth = getMonthKey();
  if (!map.has(currentMonth)) {
    map.set(currentMonth, { month: currentMonth, completedOrders: 0, earnings: 0 });
  }
  if (includeMonth && includeMonth !== 'ALL' && !map.has(includeMonth)) {
    map.set(includeMonth, { month: includeMonth, completedOrders: 0, earnings: 0 });
  }

  return Array.from(map.values()).sort((a, b) => b.month.localeCompare(a.month));
}

// 1. GET /api/member-orders/dashboard - Role-specific Dashboard stats & monthly earnings
router.get('/dashboard', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const role = getEffectiveRole(req.user);
    const userId = String(req.user?.id || '');
    const currentMonth = getMonthKey();
    const requestedMonth = String(req.query.month || currentMonth).trim();
    const selectedMonth = /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : currentMonth;

    const [allOrders, allRewards, allTransactions, liveSettings] = await Promise.all([
      fetchAllOrders(),
      fetchAllRewards(),
      fetchAllTransactions(),
      getLiveMemberSettings(),
    ]);
    const currentRewardPerOrder = liveSettings.rewardPerOrder;

    if (role === 'member') {
      const myOrders = allOrders
        .filter(o =>
          String(o.assignedMemberId) === userId ||
          String(o.acceptedById) === userId ||
          (o.status === 'Pending' && !o.assignedMemberId && !o.acceptedById)
        )
        .map(o => sanitizeOrderForRole(o, 'member'));

      const stats = {
        totalAssigned: myOrders.length,
        pending: myOrders.filter(o => o.status === 'Pending').length,
        accepted: myOrders.filter(o => o.status === 'Accepted').length,
        submitted: myOrders.filter(o => o.status === 'Submitted').length,
        completed: myOrders.filter(o => o.status === 'Completed').length,
        cancelled: myOrders.filter(o => o.status === 'Cancelled').length,
      };

      const earningsHistory = buildMonthlyEarningsHistory(allRewards, userId, selectedMonth);
      const currentMonthEntry = earningsHistory.find(h => h.month === currentMonth) || {
        month: currentMonth,
        completedOrders: 0,
        earnings: 0,
      };
      const selectedMonthEntry = earningsHistory.find(h => h.month === selectedMonth) || {
        month: selectedMonth,
        completedOrders: 0,
        earnings: 0,
      };

      const totalLifetimeEarnings = allRewards
        .filter(r => String(r.memberId) === userId)
        .reduce((sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER), 0);
      const finance = computeMemberFinancialSummary(userId, allRewards, allTransactions);

      return res.json({
        role: 'member',
        currentMonth,
        selectedMonth,
        rewardPerOrder: currentRewardPerOrder,
        stats,
        monthlyEarnings: currentMonthEntry,
        selectedMonthEarnings: selectedMonthEntry,
        totalLifetimeEarnings,
        currency: finance.currency,
        totalCommissions: finance.totalCommissions,
        totalGifts: finance.totalGifts,
        totalCashPaid: finance.totalCashPaid,
        totalDeductions: finance.totalDeductions,
        availableBalance: finance.availableBalance,
        transactions: finance.transactions,
        earningsHistory,
        orders: myOrders,
      });
    }

    // Admin sees full Members & Staff overview with financial balances;
    // Staff sees operational Members overview (NO other users' financials) + Staff's OWN personal financial summary.
    const isAdminActor = role === 'admin';
    const members = await listDashboardAccounts(isAdminActor ? ['member', 'staff'] : ['member']);
    const monthSet = new Set<string>([currentMonth, selectedMonth]);
    allRewards.forEach(r => { if (r.month) monthSet.add(r.month); });
    allOrders.forEach(o => { if (o.createdAt) monthSet.add(getMonthKey(o.createdAt)); });

    const membersOverview = members.map(m => {
      const mOrders = allOrders.filter(o => String(o.assignedMemberId) === m.id || String(o.acceptedById) === m.id);
      const mRewards = allRewards.filter(r => String(r.memberId) === m.id);
      const monthRewards = mRewards.filter(r => (r.month || getMonthKey(r.approvedAt)) === selectedMonth);

      const baseRow = {
        memberId: m.id,
        name: m.name,
        email: m.email,
        phone: m.phone,
        role: m.role,
        isActive: m.isActive,
        totalOrders: mOrders.length,
        pendingOrders: mOrders.filter(o => o.status === 'Pending').length,
        acceptedOrders: mOrders.filter(o => o.status === 'Accepted').length,
        submittedOrders: mOrders.filter(o => o.status === 'Submitted').length,
        completedOrders: mOrders.filter(o => o.status === 'Completed').length,
        cancelledOrders: mOrders.filter(o => o.status === 'Cancelled').length,
        monthlyCompletedOrders: monthRewards.length,
      };

      if (!isAdminActor) {
        return baseRow;
      }

      const earningsHistory = buildMonthlyEarningsHistory(mRewards, m.id, selectedMonth);
      const finance = computeMemberFinancialSummary(m.id, allRewards, allTransactions);

      return {
        ...baseRow,
        monthlyEarnings: monthRewards.reduce((sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER), 0),
        totalEarnings: mRewards.reduce((sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER), 0),
        currency: finance.currency,
        totalCommissions: finance.totalCommissions,
        totalGifts: finance.totalGifts,
        totalCashPaid: finance.totalCashPaid,
        totalDeductions: finance.totalDeductions,
        availableBalance: finance.availableBalance,
        earningsHistory,
      };
    });

    const baseOverallStats = {
      totalMembers: members.length,
      totalOrders: allOrders.length,
      pendingOrders: allOrders.filter(o => o.status === 'Pending').length,
      acceptedOrders: allOrders.filter(o => o.status === 'Accepted').length,
      submittedOrders: allOrders.filter(o => o.status === 'Submitted').length,
      completedOrders: allOrders.filter(o => o.status === 'Completed').length,
      cancelledOrders: allOrders.filter(o => o.status === 'Cancelled').length,
    };

    const overallStats = isAdminActor
      ? {
          ...baseOverallStats,
          totalRewardsPaid: allRewards.reduce((sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER), 0),
          totalGiftsPaid: membersOverview.reduce((sum, m: any) => sum + Number(m.totalGifts || 0), 0),
          totalCashPaid: membersOverview.reduce((sum, m: any) => sum + Number(m.totalCashPaid || 0), 0),
          totalDeductions: membersOverview.reduce((sum, m: any) => sum + Number(m.totalDeductions || 0), 0),
          totalAvailableBalance: membersOverview.reduce((sum, m: any) => sum + Number(m.availableBalance || 0), 0),
        }
      : baseOverallStats;

    // Staff's OWN personal earnings, available balance, and transaction history
    let myFinance: any = undefined;
    if (role === 'staff') {
      const myEarningsHistory = buildMonthlyEarningsHistory(allRewards, userId, selectedMonth);
      const myCurrentMonth = myEarningsHistory.find(h => h.month === currentMonth) || {
        month: currentMonth,
        completedOrders: 0,
        earnings: 0,
      };
      const mySelectedMonth = myEarningsHistory.find(h => h.month === selectedMonth) || {
        month: selectedMonth,
        completedOrders: 0,
        earnings: 0,
      };
      const staffFinance = computeMemberFinancialSummary(userId, allRewards, allTransactions);
      myFinance = {
        monthlyEarnings: myCurrentMonth,
        selectedMonthEarnings: mySelectedMonth,
        totalLifetimeEarnings: staffFinance.totalCommissions,
        currency: staffFinance.currency,
        totalCommissions: staffFinance.totalCommissions,
        totalGifts: staffFinance.totalGifts,
        totalCashPaid: staffFinance.totalCashPaid,
        totalDeductions: staffFinance.totalDeductions,
        availableBalance: staffFinance.availableBalance,
        transactions: staffFinance.transactions,
        earningsHistory: myEarningsHistory,
      };
    }

    return res.json({
      role,
      currentMonth,
      selectedMonth,
      availableMonths: Array.from(monthSet).sort((a, b) => b.localeCompare(a)),
      rewardPerOrder: currentRewardPerOrder,
      overallStats,
      membersOverview,
      ...(myFinance ? { myFinance } : {}),
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load members dashboard: ' + err.message });
  }
});

// 2. GET /api/member-orders/members/:memberId - Detailed Member / Staff View (Admin sees financials; Staff sees own financials or other members' orders only)
router.get('/members/:memberId', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const actorRole = getEffectiveRole(req.user);
    const actorId = String(req.user?.id || '');
    const memberId = String(req.params.memberId || '').trim();
    const member = await findDashboardAccountById(memberId);
    const isSelf = memberId === actorId;
    const allowedTarget =
      member && (member.role === 'member' || (actorRole === 'admin' && member.role === 'staff') || isSelf);
    if (!allowedTarget) {
      return res.status(404).json({ message: 'Member not found.' });
    }

    const canViewFinancials = actorRole === 'admin' || isSelf;

    const currentMonth = getMonthKey();
    const requestedMonth = String(req.query.month || currentMonth).trim();
    const statusFilter = String(req.query.status || 'ALL').trim();

    const [allOrders, allRewards, allTransactions, liveSettings] = await Promise.all([
      fetchAllOrders(),
      fetchAllRewards(),
      fetchAllTransactions(),
      getLiveMemberSettings(),
    ]);
    const memberOrders = allOrders.filter(o => String(o.assignedMemberId) === memberId || String(o.acceptedById) === memberId);

    const filteredOrders = memberOrders.filter(o => {
      const matchesStatus = statusFilter === 'ALL' || o.status === statusFilter;
      const orderMonth = o.rewardMonth || (o.completedAt ? getMonthKey(o.completedAt) : getMonthKey(o.createdAt));
      const matchesMonth = !requestedMonth || requestedMonth === 'ALL' || orderMonth === requestedMonth;
      return matchesStatus && matchesMonth;
    });

    if (!canViewFinancials) {
      // Staff cannot view other members' financial balances, commissions, gifts, deductions, or transaction history
      const safeOrders = filteredOrders.map(({ rewardAmount, ...rest }) => rest);
      return res.json({
        member,
        currentMonth,
        selectedMonth: requestedMonth,
        financialRestricted: true,
        orders: safeOrders,
        allOrdersCount: memberOrders.length,
      });
    }

    const memberRewards = allRewards.filter(r => String(r.memberId) === memberId);
    const earningsHistory = buildMonthlyEarningsHistory(memberRewards, memberId, requestedMonth);
    const finance = computeMemberFinancialSummary(memberId, allRewards, allTransactions);

    const selectedMonthEntry = earningsHistory.find(h => h.month === requestedMonth) || {
      month: requestedMonth,
      completedOrders: 0,
      earnings: 0,
    };

    return res.json({
      member,
      currentMonth,
      selectedMonth: requestedMonth,
      rewardPerOrder: liveSettings.rewardPerOrder,
      monthlyEarnings: selectedMonthEntry,
      totalEarnings: memberRewards.reduce((sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER), 0),
      currency: finance.currency,
      totalCommissions: finance.totalCommissions,
      totalGifts: finance.totalGifts,
      totalCashPaid: finance.totalCashPaid,
      totalDeductions: finance.totalDeductions,
      availableBalance: finance.availableBalance,
      transactions: finance.transactions,
      earningsHistory,
      orders: filteredOrders,
      allOrdersCount: memberOrders.length,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load member details: ' + err.message });
  }
});

// 2a-1. POST /api/member-orders/members/:memberId/gift - Add Gift / Bonus (Admin ONLY)
router.post('/members/:memberId/gift', requireDashboardRoles('admin'), requireMembersFinancials, async (req: AuthRequest, res: Response) => {
  try {
    const memberId = String(req.params.memberId || '').trim();
    const member = await findDashboardAccountById(memberId);
    if (!member || (member.role !== 'member' && member.role !== 'staff')) {
      return res.status(404).json({ message: 'Member account not found.' });
    }

    const rawAmount = Number(req.body?.amount);
    const amount = Math.round(rawAmount * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ message: 'Gift amount must be a positive number greater than 0.' });
    }

    const note = String(req.body?.note || '').trim();
    if (!note) {
      return res.status(400).json({ message: 'Please enter a note/reason for this gift or bonus.' });
    }

    const currency = String(req.body?.currency || 'IQD').trim().toUpperCase() || 'IQD';
    if (currency !== 'IQD') {
      return res.status(400).json({ message: 'Member accounts use IQD currency.' });
    }

    const clientRequestId = String(req.body?.clientRequestId || '').trim() || undefined;
    const adminId = String(req.user?.id || 'admin_1');
    const adminName = String(req.user?.name || req.user?.email || 'Admin');

    const result = await withMemberFinanceLock(memberId, async () => {
      if (clientRequestId) {
        const existingTx = await findTransactionByClientRequestId(clientRequestId);
        if (existingTx) {
          const [allRewards, allTransactions] = await Promise.all([
            fetchAllRewards(),
            fetchAllTransactions(),
          ]);
          return {
            duplicate: true,
            transaction: existingTx,
            financialSummary: computeMemberFinancialSummary(memberId, allRewards, allTransactions),
          };
        }
      }

      const [allRewards, allTransactions] = await Promise.all([
        fetchAllRewards(),
        fetchAllTransactions(),
      ]);
      const beforeSummary = computeMemberFinancialSummary(memberId, allRewards, allTransactions);
      const balanceBefore = beforeSummary.availableBalance;
      const balanceAfter = Math.round((balanceBefore + amount) * 100) / 100;
      const transactionId = await generateMemberTransactionId();

      let savedTx: any;
      if (isDbConnected()) {
        const doc = await MemberTransaction.create({
          transactionId,
          ...(clientRequestId ? { clientRequestId } : {}),
          memberId,
          memberName: member.name,
          memberEmail: member.email || '',
          type: 'Gift',
          paymentMode: '',
          amount,
          currency,
          note,
          balanceBefore,
          balanceAfter,
          adminId,
          adminName,
        });
        savedTx = doc.toObject();
      } else {
        savedTx = memberStore.addTransaction({
          transactionId,
          ...(clientRequestId ? { clientRequestId } : {}),
          memberId,
          memberName: member.name,
          memberEmail: member.email || '',
          type: 'Gift',
          paymentMode: '',
          amount,
          currency,
          note,
          balanceBefore,
          balanceAfter,
          adminId,
          adminName,
        });
      }

      const updatedTransactions = [savedTx, ...allTransactions];
      const financialSummary = computeMemberFinancialSummary(memberId, allRewards, updatedTransactions);

      return {
        duplicate: false,
        transaction: savedTx,
        financialSummary,
      };
    });

    let whatsappNotification: MemberFinancialWhatsAppResult | undefined;
    if (!result.duplicate) {
      memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [memberId], {
        type: 'MEMBER_FINANCE_UPDATED',
        memberId,
      });

      // MESSAGE B — Gift / Bonus WhatsApp notification (non-blocking, idempotent by transactionId)
      whatsappNotification = await notifyMemberGiftAdded({
        transactionId: String(result.transaction?.transactionId || result.transaction?._id || ''),
        memberId,
        memberName: member.name,
        memberPhone: member.phone,
        amount,
        currency,
        reason: note,
        newBalance: result.financialSummary.availableBalance,
        date: result.transaction?.createdAt,
        triggeredBy: adminName,
      });
    }

    return res.status(result.duplicate ? 200 : 201).json({
      duplicate: result.duplicate,
      message: result.duplicate
        ? 'Gift transaction was already recorded.'
        : `Gift of +${amount.toLocaleString()} ${currency} added to ${member.name}'s balance.`,
      transaction: result.transaction,
      financialSummary: result.financialSummary,
      ...(whatsappNotification ? { whatsappNotification } : {}),
    });
  } catch (err: any) {
    if (err?.code === 11000 && req.body?.clientRequestId) {
      const existingTx = await findTransactionByClientRequestId(String(req.body.clientRequestId));
      const [allRewards, allTransactions] = await Promise.all([fetchAllRewards(), fetchAllTransactions()]);
      return res.status(200).json({
        duplicate: true,
        message: 'Gift transaction was already recorded.',
        transaction: existingTx,
        financialSummary: computeMemberFinancialSummary(String(req.params.memberId), allRewards, allTransactions),
      });
    }
    return res.status(500).json({ message: 'Failed to add gift: ' + err.message });
  }
});

// 2a-2. POST /api/member-orders/members/:memberId/cash-payment - Record Cash Payment (Partial or Full, Admin ONLY)
router.post('/members/:memberId/cash-payment', requireDashboardRoles('admin'), requireMembersFinancials, async (req: AuthRequest, res: Response) => {
  try {
    const memberId = String(req.params.memberId || '').trim();
    const member = await findDashboardAccountById(memberId);
    if (!member || (member.role !== 'member' && member.role !== 'staff')) {
      return res.status(404).json({ message: 'Member account not found.' });
    }

    const mode: 'partial' | 'full' = req.body?.mode === 'full' ? 'full' : 'partial';
    const currency = String(req.body?.currency || 'IQD').trim().toUpperCase() || 'IQD';
    if (currency !== 'IQD') {
      return res.status(400).json({ message: 'Member accounts use IQD currency.' });
    }

    const customNote = String(req.body?.note || '').trim();
    const clientRequestId = String(req.body?.clientRequestId || '').trim() || undefined;
    const adminId = String(req.user?.id || 'admin_1');
    const adminName = String(req.user?.name || req.user?.email || 'Admin');

    const result = await withMemberFinanceLock(memberId, async () => {
      if (clientRequestId) {
        const existingTx = await findTransactionByClientRequestId(clientRequestId);
        if (existingTx) {
          const [allRewards, allTransactions] = await Promise.all([
            fetchAllRewards(),
            fetchAllTransactions(),
          ]);
          return {
            statusCode: 200,
            duplicate: true,
            transaction: existingTx,
            financialSummary: computeMemberFinancialSummary(memberId, allRewards, allTransactions),
          };
        }
      }

      const [allRewards, allTransactions] = await Promise.all([
        fetchAllRewards(),
        fetchAllTransactions(),
      ]);
      const beforeSummary = computeMemberFinancialSummary(memberId, allRewards, allTransactions);
      const balanceBefore = beforeSummary.availableBalance;

      let amount = 0;
      if (mode === 'full') {
        if (balanceBefore <= 0) {
          return {
            statusCode: 400,
            error: 'Member has no available balance to pay.',
          };
        }
        amount = balanceBefore;
      } else {
        const rawAmount = Number(req.body?.amount);
        amount = Math.round(rawAmount * 100) / 100;
        if (!Number.isFinite(amount) || amount <= 0) {
          return {
            statusCode: 400,
            error: 'Cash payment amount must be a positive number greater than 0.',
          };
        }
        if (amount > balanceBefore) {
          return {
            statusCode: 400,
            error: `Cash payment (${amount.toLocaleString()} ${currency}) cannot exceed available balance (${balanceBefore.toLocaleString()} ${currency}).`,
          };
        }
      }

      const balanceAfter = Math.round((balanceBefore - amount) * 100) / 100;
      const note = customNote || (mode === 'full' ? 'Full cash balance payment' : 'Partial cash payment');
      const transactionId = await generateMemberTransactionId();

      let savedTx: any;
      if (isDbConnected()) {
        const doc = await MemberTransaction.create({
          transactionId,
          ...(clientRequestId ? { clientRequestId } : {}),
          memberId,
          memberName: member.name,
          memberEmail: member.email || '',
          type: 'Cash Payment',
          paymentMode: mode,
          amount,
          currency,
          note,
          balanceBefore,
          balanceAfter,
          adminId,
          adminName,
        });
        savedTx = doc.toObject();
      } else {
        savedTx = memberStore.addTransaction({
          transactionId,
          ...(clientRequestId ? { clientRequestId } : {}),
          memberId,
          memberName: member.name,
          memberEmail: member.email || '',
          type: 'Cash Payment',
          paymentMode: mode,
          amount,
          currency,
          note,
          balanceBefore,
          balanceAfter,
          adminId,
          adminName,
        });
      }

      const updatedTransactions = [savedTx, ...allTransactions];
      const financialSummary = computeMemberFinancialSummary(memberId, allRewards, updatedTransactions);

      return {
        statusCode: 201,
        duplicate: false,
        amount,
        transaction: savedTx,
        financialSummary,
      };
    });

    if ('error' in result && result.error) {
      return res.status(result.statusCode).json({ message: result.error });
    }

    let whatsappNotification: MemberFinancialWhatsAppResult | undefined;
    const paidAmount = Number(result.transaction?.amount || 0);
    if (!result.duplicate) {
      memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [memberId], {
        type: 'MEMBER_FINANCE_UPDATED',
        memberId,
      });

      // MESSAGE E — Full Balance Payment ONLY (MESSAGE C for partial cash payments is intentionally REMOVED)
      if (mode === 'full') {
        whatsappNotification = await notifyMemberFullBalancePaid({
          transactionId: String(result.transaction?.transactionId || result.transaction?._id || ''),
          memberId,
          memberName: member.name,
          memberPhone: member.phone,
          amount: paidAmount,
          currency,
          date: result.transaction?.createdAt,
          triggeredBy: adminName,
        });
      }
    }

    return res.status(result.statusCode).json({
      duplicate: result.duplicate,
      message: result.duplicate
        ? 'Cash payment transaction was already recorded.'
        : mode === 'full'
        ? `Full balance cash payment of ${paidAmount.toLocaleString()} ${currency} recorded for ${member.name}. Remaining balance: 0 ${currency}.`
        : `Cash payment of ${paidAmount.toLocaleString()} ${currency} recorded for ${member.name}.`,
      transaction: result.transaction,
      financialSummary: result.financialSummary,
      ...(whatsappNotification ? { whatsappNotification } : {}),
    });
  } catch (err: any) {
    if (err?.code === 11000 && req.body?.clientRequestId) {
      const existingTx = await findTransactionByClientRequestId(String(req.body.clientRequestId));
      const [allRewards, allTransactions] = await Promise.all([fetchAllRewards(), fetchAllTransactions()]);
      return res.status(200).json({
        duplicate: true,
        message: 'Cash payment transaction was already recorded.',
        transaction: existingTx,
        financialSummary: computeMemberFinancialSummary(String(req.params.memberId), allRewards, allTransactions),
      });
    }
    return res.status(500).json({ message: 'Failed to record cash payment: ' + err.message });
  }
});

// 2a-3. POST /api/member-orders/members/:memberId/deduction - Manual Balance Deduction (Admin ONLY, triggers Message D)
router.post('/members/:memberId/deduction', requireDashboardRoles('admin'), requireMembersFinancials, async (req: AuthRequest, res: Response) => {
  try {
    const memberId = String(req.params.memberId || '').trim();
    const member = await findDashboardAccountById(memberId);
    if (!member || (member.role !== 'member' && member.role !== 'staff')) {
      return res.status(404).json({ message: 'Member account not found.' });
    }

    const rawAmount = Number(req.body?.amount);
    const amount = Math.round(rawAmount * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ message: 'Deduction amount must be a positive number greater than 0.' });
    }

    const note = String(req.body?.note || '').trim();
    if (!note) {
      return res.status(400).json({ message: 'Please enter a reason/note for this manual balance deduction.' });
    }

    const currency = String(req.body?.currency || 'IQD').trim().toUpperCase() || 'IQD';
    if (currency !== 'IQD') {
      return res.status(400).json({ message: 'Member accounts use IQD currency.' });
    }

    const clientRequestId = String(req.body?.clientRequestId || '').trim() || undefined;
    const adminId = String(req.user?.id || 'admin_1');
    const adminName = String(req.user?.name || req.user?.email || 'Admin');

    const result = await withMemberFinanceLock(memberId, async () => {
      if (clientRequestId) {
        const existingTx = await findTransactionByClientRequestId(clientRequestId);
        if (existingTx) {
          const [allRewards, allTransactions] = await Promise.all([
            fetchAllRewards(),
            fetchAllTransactions(),
          ]);
          return {
            statusCode: 200,
            duplicate: true,
            transaction: existingTx,
            financialSummary: computeMemberFinancialSummary(memberId, allRewards, allTransactions),
          };
        }
      }

      const [allRewards, allTransactions] = await Promise.all([
        fetchAllRewards(),
        fetchAllTransactions(),
      ]);
      const beforeSummary = computeMemberFinancialSummary(memberId, allRewards, allTransactions);
      const balanceBefore = beforeSummary.availableBalance;

      if (amount > balanceBefore) {
        return {
          statusCode: 400,
          error: `Deduction (${amount.toLocaleString()} ${currency}) cannot exceed available balance (${balanceBefore.toLocaleString()} ${currency}).`,
        };
      }

      const balanceAfter = Math.round((balanceBefore - amount) * 100) / 100;
      const transactionId = await generateMemberTransactionId();

      let savedTx: any;
      if (isDbConnected()) {
        const doc = await MemberTransaction.create({
          transactionId,
          ...(clientRequestId ? { clientRequestId } : {}),
          memberId,
          memberName: member.name,
          memberEmail: member.email || '',
          type: 'Manual Deduction',
          paymentMode: '',
          amount,
          currency,
          note,
          balanceBefore,
          balanceAfter,
          adminId,
          adminName,
        });
        savedTx = doc.toObject();
      } else {
        savedTx = memberStore.addTransaction({
          transactionId,
          ...(clientRequestId ? { clientRequestId } : {}),
          memberId,
          memberName: member.name,
          memberEmail: member.email || '',
          type: 'Manual Deduction',
          paymentMode: '',
          amount,
          currency,
          note,
          balanceBefore,
          balanceAfter,
          adminId,
          adminName,
        });
      }

      const updatedTransactions = [savedTx, ...allTransactions];
      const financialSummary = computeMemberFinancialSummary(memberId, allRewards, updatedTransactions);

      return {
        statusCode: 201,
        duplicate: false,
        transaction: savedTx,
        financialSummary,
      };
    });

    if ('error' in result && result.error) {
      return res.status(result.statusCode).json({ message: result.error });
    }

    let whatsappNotification: MemberFinancialWhatsAppResult | undefined;
    if (!result.duplicate) {
      memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [memberId], {
        type: 'MEMBER_FINANCE_UPDATED',
        memberId,
      });

      // MESSAGE D — Manual Balance Deduction WhatsApp notification (NEVER sent for cash payments)
      whatsappNotification = await notifyMemberManualDeduction({
        transactionId: String(result.transaction?.transactionId || result.transaction?._id || ''),
        memberId,
        memberName: member.name,
        memberPhone: member.phone,
        amount,
        currency,
        reason: note,
        newBalance: Number(result.financialSummary?.availableBalance ?? 0),
        date: result.transaction?.createdAt,
        triggeredBy: adminName,
      });
    }

    return res.status(result.statusCode).json({
      duplicate: result.duplicate,
      message: result.duplicate
        ? 'Manual deduction transaction was already recorded.'
        : `Deducted ${amount.toLocaleString()} ${currency} from ${member.name}'s balance.`,
      transaction: result.transaction,
      financialSummary: result.financialSummary,
      ...(whatsappNotification ? { whatsappNotification } : {}),
    });
  } catch (err: any) {
    if (err?.code === 11000 && req.body?.clientRequestId) {
      const existingTx = await findTransactionByClientRequestId(String(req.body.clientRequestId));
      const [allRewards, allTransactions] = await Promise.all([fetchAllRewards(), fetchAllTransactions()]);
      return res.status(200).json({
        duplicate: true,
        message: 'Manual deduction transaction was already recorded.',
        transaction: existingTx,
        financialSummary: computeMemberFinancialSummary(String(req.params.memberId), allRewards, allTransactions),
      });
    }
    return res.status(500).json({ message: 'Failed to deduct balance: ' + err.message });
  }
});

// 2b. GET /api/member-orders/reward-rate - Dynamic reward amount visible to all portal roles
router.get('/reward-rate', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const settings = await getLiveMemberSettings();
    return res.json({ rewardPerOrder: settings.rewardPerOrder });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load reward rate: ' + err.message });
  }
});

// 2c. GET /api/member-orders/settings - Read Members Settings (Admin & Staff only)
router.get('/settings', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const settings = await getLiveMemberSettings();
    const smtpCfg = getSmtpConfig();
    const pending = settings.pendingEmailVerification;
    const isPendingValid = Boolean(pending && new Date(pending.expiresAt).getTime() > Date.now());

    return res.json({
      senderEmail: settings.senderEmail,
      senderEmailVerified: settings.senderEmailVerified,
      rewardPerOrder: settings.rewardPerOrder,
      notifyOnTaskAccepted: settings.notifyOnTaskAccepted !== false,
      notifyOnTaskResponseSubmitted: settings.notifyOnTaskResponseSubmitted !== false,
      notifyOnTaskResponseUpdated: settings.notifyOnTaskResponseUpdated !== false,
      pendingVerificationEmail: isPendingValid ? pending?.email || '' : '',
      smtpConfigured: smtpCfg.configured,
      updatedBy: settings.updatedBy || '',
      updatedAt: settings.updatedAt,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load members settings: ' + err.message });
  }
});

// 2d. POST /api/member-orders/settings/email/request-code - Send 6-digit code to verify sender email (Admin & Staff)
router.post('/settings/email/request-code', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: 'Please enter a valid email address.' });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const actorName = String(req.user?.name || req.user?.email || 'Admin');

    await persistMemberSettings({
      pendingEmailVerification: { email, code, expiresAt },
      updatedBy: actorName,
    });

    const mailRes = await sendSenderVerificationCodeEmail(email, code);

    return res.json({
      email,
      expiresAt,
      sentViaSmtp: mailRes.sentViaSmtp,
      message: mailRes.sentViaSmtp
        ? `A 6-digit verification code was sent to ${email}. Enter it below to activate this sender email.`
        : `The verification code could not be emailed to ${email} because email (SMTP) is not set up on the server. Set up Gmail SMTP first.`,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to send verification code: ' + err.message });
  }
});

// 2e. POST /api/member-orders/settings/email/verify-code - Verify code and activate sender email (Admin & Staff)
router.post('/settings/email/verify-code', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();

    if (!email || !code) {
      return res.status(400).json({ message: 'Please enter both the email address and the 6-digit verification code.' });
    }

    const settings = await getLiveMemberSettings();
    const pending = settings.pendingEmailVerification;

    if (!pending || pending.email.toLowerCase() !== email) {
      return res.status(400).json({ message: 'No pending verification code found for this email. Request a new code first.' });
    }

    if (new Date(pending.expiresAt).getTime() <= Date.now()) {
      return res.status(400).json({ message: 'Verification code has expired. Please request a new code.' });
    }

    if (pending.code !== code) {
      return res.status(400).json({ message: 'Invalid verification code. Please check the code and try again.' });
    }

    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const updated = await persistMemberSettings({
      senderEmail: email,
      senderEmailVerified: true,
      pendingEmailVerification: null,
      updatedBy: actorName,
    });

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [], {
      type: 'MEMBER_SETTINGS_UPDATED',
    });

    return res.json({
      senderEmail: updated.senderEmail,
      senderEmailVerified: updated.senderEmailVerified,
      rewardPerOrder: updated.rewardPerOrder,
      message: `${updated.senderEmail} has been verified and set as the active notification email for all new orders.`,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to verify code: ' + err.message });
  }
});

// 2f. PUT /api/member-orders/settings/reward - Update member reward amount per completed order (Admin ONLY)
router.put('/settings/reward', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const rawAmount = Number(req.body?.rewardPerOrder);
    if (!Number.isFinite(rawAmount) || rawAmount < 0) {
      return res.status(400).json({ message: 'Reward amount must be a valid non-negative number.' });
    }

    const rewardPerOrder = Math.round(rawAmount);
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const currentMonth = getMonthKey();
    const updated = await persistMemberSettings({
      rewardPerOrder,
      updatedBy: actorName,
    });

    // Apply new reward rate strictly to future sale confirmations & completions;
    // never overwrite or recalculate previously sold / rewarded historical records.

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff', 'member'], [], {
      type: 'MEMBER_SETTINGS_UPDATED',
    });

    return res.json({
      senderEmail: updated.senderEmail,
      senderEmailVerified: updated.senderEmailVerified,
      rewardPerOrder: updated.rewardPerOrder,
      currentMonth,
      message: `Member reward rate updated to ${updated.rewardPerOrder.toLocaleString()} IQD for all future sales and completions (historical rewards preserved).`,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to update reward setting: ' + err.message });
  }
});

// 2g. PUT /api/member-orders/settings/smtp - Save & verify Gmail App Password (Admin & Staff)
// Admin only: tests Gmail credentials and uses them in the running server (never written to disk)
router.put('/settings/smtp', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const liveSettings = await getLiveMemberSettings();
    const smtpUser = String(req.body?.smtpUser || liveSettings.senderEmail || 'Wazhamyassin98@gmail.com').trim();
    const smtpPass = String(req.body?.smtpPass || '').trim();

    if (!smtpUser || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(smtpUser)) {
      return res.status(400).json({ message: 'Please enter a valid Gmail address.' });
    }
    if (!smtpPass) {
      return res.status(400).json({ message: 'Please paste your 16-character Google App Password.' });
    }

    const result = await saveAndVerifySmtpPass(smtpUser, smtpPass);
    if (!result.ok) {
      return res.status(400).json({
        smtpConfigured: false,
        message: result.error || 'Gmail SMTP verification failed.',
      });
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [], {
      type: 'MEMBER_SETTINGS_UPDATED',
    });

    return res.json({
      smtpConfigured: true,
      smtpUser: result.smtpUser,
      message: `Gmail SMTP connected (${result.smtpUser}) until the next server restart. To keep it, put SMTP_USER and SMTP_PASS in the server .env.`,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to configure Gmail SMTP: ' + err.message });
  }
});

// 2h. PUT /api/member-orders/settings/activity-notifications - Update Main Admin WhatsApp activity toggles (Admin ONLY)
router.put('/settings/activity-notifications', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const patch: Partial<MemberSettingsData> = {
      updatedBy: String(req.user?.name || req.user?.email || 'Admin'),
    };
    if (typeof req.body?.notifyOnTaskAccepted === 'boolean') {
      patch.notifyOnTaskAccepted = req.body.notifyOnTaskAccepted;
    }
    if (typeof req.body?.notifyOnTaskResponseSubmitted === 'boolean') {
      patch.notifyOnTaskResponseSubmitted = req.body.notifyOnTaskResponseSubmitted;
    }
    if (typeof req.body?.notifyOnTaskResponseUpdated === 'boolean') {
      patch.notifyOnTaskResponseUpdated = req.body.notifyOnTaskResponseUpdated;
    }
    const updated = await persistMemberSettings(patch);
    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [], {
      type: 'MEMBER_SETTINGS_UPDATED',
    });
    return res.json({
      notifyOnTaskAccepted: updated.notifyOnTaskAccepted !== false,
      notifyOnTaskResponseSubmitted: updated.notifyOnTaskResponseSubmitted !== false,
      notifyOnTaskResponseUpdated: updated.notifyOnTaskResponseUpdated !== false,
      message: 'Member activity notification settings saved.',
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to update activity notification settings: ' + err.message });
  }
});

// 2i. GET /api/member-orders/activity-notification-logs - Read recent admin WhatsApp activity logs (Admin ONLY)
router.get('/activity-notification-logs', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const limit = Number(req.query.limit) || 20;
    const logs = await getRecentMemberActivityNotificationLogs(limit);
    return res.json({ logs });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load activity notification logs: ' + err.message });
  }
});

// 3. GET /api/member-orders - List Member Orders (RBAC scoped)
router.get('/', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const role = getEffectiveRole(req.user);
    const userId = String(req.user?.id || '');
    const statusFilter = String(req.query.status || 'ALL').trim();
    const memberIdFilter = String(req.query.memberId || 'ALL').trim();
    const monthFilter = String(req.query.month || 'ALL').trim();
    const search = String(req.query.search || '').trim().toLowerCase();

    const allOrders = await fetchAllOrders();

    const scoped = allOrders.filter(o => {
      if (role === 'member') {
        const isMine =
          String(o.assignedMemberId) === userId ||
          String(o.acceptedById) === userId ||
          (o.status === 'Pending' && !o.assignedMemberId && !o.acceptedById);
        if (!isMine) return false;
      } else if (memberIdFilter !== 'ALL') {
        if (String(o.assignedMemberId) !== memberIdFilter && String(o.acceptedById) !== memberIdFilter) {
          return false;
        }
      }

      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (monthFilter !== 'ALL') {
        const refMonth = o.rewardMonth || (o.completedAt ? getMonthKey(o.completedAt) : getMonthKey(o.createdAt));
        if (refMonth !== monthFilter) return false;
      }
      if (search) {
        const haystack = [
          o.orderCode,
          o.note,
          o.link,
          role !== 'member' ? o.contactName : '',
          role !== 'member' ? o.contactPhone : '',
          role !== 'member' ? o.socialMediaLink : '',
          o.assignedMemberName,
          o.assignedMemberEmail,
          o.acceptedByName,
          o.submittedForm?.productTitle,
          o.submittedForm?.customerName,
          o.submittedForm?.trackingCode,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    return res.json(scoped.map(o => sanitizeOrderForRole(o, role)));
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load member orders: ' + err.message });
  }
});

// 4. POST /api/member-orders - Create order (Admin & Staff only; open to all members or optional assignee)
router.post('/', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const {
      photo,
      additionalPhotos,
      productName,
      specifications,
      quantity,
      link,
      note,
      assignedMemberId,
      contactName,
      contactPhone,
      socialMediaLink,
    } = req.body;
    const cleanMemberId = String(assignedMemberId || '').trim();
    const cleanPhoto = String(photo || '').trim();
    const cleanAdditionalPhotos = Array.isArray(additionalPhotos)
      ? additionalPhotos.map((p: any) => String(p || '').trim()).filter(Boolean).slice(0, 10)
      : [];
    const cleanProductName = String(productName || '').trim();
    const cleanSpecifications = String(specifications || '').trim();
    const rawQty = quantity !== undefined && quantity !== null && String(quantity).trim() !== '' ? Number(quantity) : 1;
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      return res.status(400).json({ message: 'Quantity must be a positive number.' });
    }
    const cleanQuantity = Math.round(rawQty * 1000) / 1000;
    const rawLink = String(link || '').trim();
    const cleanLink = rawLink && !/^https?:\/\//i.test(rawLink) ? `https://${rawLink}` : rawLink;
    const cleanNote = String(note || '').trim();
    const cleanContactName = String(contactName || '').trim();
    const cleanContactPhone = String(contactPhone || '').trim();
    const rawSocial = String(socialMediaLink || '').trim();
    const cleanSocialLink = rawSocial && !/^https?:\/\//i.test(rawSocial) ? `https://${rawSocial}` : rawSocial;

    if (!cleanPhoto) {
      return res.status(400).json({ message: 'Please upload a photo for the order.' });
    }

    let member: { id: string; name: string; email: string; phone?: string; isActive?: boolean; role?: string } | null = null;
    if (cleanMemberId) {
      const found = await findDashboardAccountById(cleanMemberId);
      if (!found || found.role !== 'member') {
        return res.status(400).json({ message: 'Selected assignee must be a valid Member account.' });
      }
      if (!found.isActive) {
        return res.status(400).json({ message: 'Cannot assign an order to a deactivated member account.' });
      }
      member = found;
    }

    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const actorRole = getEffectiveRole(req.user);

    const activity = {
      action: 'ORDER_CREATED',
      status: 'Pending',
      actorId,
      actorName,
      actorRole,
      note: member ? `Assigned to ${member.name} (${member.email})` : 'Published to all members',
      timestamp: new Date().toISOString(),
    };

    let created: any;
    if (isDbConnected()) {
      const year = new Date().getFullYear();
      const count = await MemberOrder.countDocuments();
      let seq = count + 1;
      let orderCode = `MO-${year}-${String(seq).padStart(5, '0')}`;
      while (await MemberOrder.findOne({ orderCode })) {
        seq += 1;
        orderCode = `MO-${year}-${String(seq).padStart(5, '0')}`;
      }

      const doc = new MemberOrder({
        orderCode,
        photo: cleanPhoto,
        additionalPhotos: cleanAdditionalPhotos,
        productName: cleanProductName,
        specifications: cleanSpecifications,
        quantity: cleanQuantity,
        link: cleanLink,
        note: cleanNote,
        contactName: cleanContactName,
        contactPhone: cleanContactPhone,
        socialMediaLink: cleanSocialLink,
        assignedMemberId: member?.id || '',
        assignedMemberName: member?.name || '',
        assignedMemberEmail: member?.email || '',
        createdById: actorId,
        createdByName: actorName,
        createdByRole: actorRole,
        status: 'Pending',
        acceptedById: '',
        acceptedByName: '',
        acceptedByEmail: '',
        allowResubmit: false,
        reviewedById: '',
        reviewedByName: '',
        cancellationReason: '',
        rewardAmount: 0,
        rewardGranted: false,
        rewardMonth: '',
        editVersion: 1,
        editHistory: [],
        activityLog: [activity],
      });
      created = (await doc.save()).toObject();
    } else {
      created = memberStore.createOrder({
        photo: cleanPhoto,
        additionalPhotos: cleanAdditionalPhotos,
        productName: cleanProductName,
        specifications: cleanSpecifications,
        quantity: cleanQuantity,
        link: cleanLink,
        note: cleanNote,
        contactName: cleanContactName,
        contactPhone: cleanContactPhone,
        socialMediaLink: cleanSocialLink,
        assignedMemberId: member?.id || '',
        assignedMemberName: member?.name || '',
        assignedMemberEmail: member?.email || '',
        createdById: actorId,
        createdByName: actorName,
        createdByRole: actorRole,
        status: 'Pending',
        acceptedById: '',
        acceptedByName: '',
        acceptedByEmail: '',
        allowResubmit: false,
        reviewedById: '',
        reviewedByName: '',
        cancellationReason: '',
        rewardAmount: 0,
        rewardGranted: false,
        rewardMonth: '',
        activityLog: [activity],
      });
    }

    if (member) {
      memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [member.id], {
        type: 'MEMBER_ORDER_CREATED',
        orderId: String(created._id),
        order: { _id: created._id, orderCode: created.orderCode, status: created.status },
      });
    } else {
      memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff', 'member'], [], {
        type: 'MEMBER_ORDER_CREATED',
        orderId: String(created._id),
        order: { _id: created._id, orderCode: created.orderCode, status: created.status },
      });
    }

    // Notify active member(s) via the configured verified sender email
    const liveSettings = await getLiveMemberSettings();
    let emailNotification: MemberOrderEmailNotificationResult = {
      mode: 'no_recipients',
      senderEmail: liveSettings.senderEmail || getSmtpConfig().smtpUser,
      sentCount: 0,
      failedCount: 0,
      recipients: [],
      failedRecipients: [],
    };
    try {
      const recipientsList = member
        ? (member.email ? [{ email: member.email, name: member.name }] : [])
        : (await listDashboardAccounts(['member']))
            .filter(m => m.isActive !== false && m.email)
            .map(m => ({ email: m.email, name: m.name }));

      const origin = String(req.headers.origin || process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
      emailNotification = await sendNewMemberOrderNotifications(recipientsList, {
        orderCode: created.orderCode,
        assignedMemberName: member?.name || 'All Members',
        link: cleanLink,
        note: cleanNote,
        photo: cleanPhoto,
        createdByName: actorName,
        ordersUrl: `${origin}/admin/members/orders`,
        senderEmail: liveSettings.senderEmail,
        rewardAmount: liveSettings.rewardPerOrder,
      });
    } catch (mailErr: any) {
      console.error('Non-blocking member order email notification error:', mailErr);
      emailNotification.mode = 'failed';
      emailNotification.error = mailErr?.message || 'Email notification dispatch failed.';
    }

    // Automatically notify eligible active members via the connected Order Center WhatsApp account
    let whatsappNotification: MemberOrderWhatsAppSummary = {
      triggered: false,
      totalEligible: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
    };
    try {
      const eligibleWaMembers = member
        ? [member]
        : (await listDashboardAccounts(['member', 'staff'])).filter(
            m => m.isActive !== false && m.id !== actorId
          );
      const waOrigin = String(
        process.env.PUBLIC_APP_URL || req.headers.origin || process.env.FRONTEND_URL || 'https://ordercenteriq.com'
      ).replace(/\/$/, '');
      whatsappNotification = await notifyActiveMembersOnNewOrder({
        order: created,
        members: eligibleWaMembers,
        memberOrderUrl: `${waOrigin}/admin/members/orders`,
        triggeredBy: actorName,
      });
    } catch (waErr: any) {
      console.error('Non-blocking member order WhatsApp notification error:', waErr);
      whatsappNotification = {
        triggered: true,
        totalEligible: 0,
        sentCount: 0,
        failedCount: 0,
        skippedCount: 0,
        reason: 'NOTIFICATION_ERROR',
      };
    }

    return res.status(201).json({ ...created, emailNotification, whatsappNotification });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to create member order: ' + err.message });
  }
});

const MAX_REACCEPTS_AFTER_ADMIN_CANCEL = 2;

const getMemberAdminCancelCount = (order: any, memberId: string): number => {
  if (!order || !memberId) return 0;
  const map = order.adminCancelCountsByMember;
  if (map && typeof map === 'object') {
    return Number(map[memberId] || 0);
  }
  return 0;
};

// 5. POST /api/member-orders/:id/accept - Eligible Staff or Member accepts an available Pending order (Admin cannot accept; atomic single-accept, NO commission on accept)
router.post('/:id/accept', requireDashboardRoles('staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const actorRole = getEffectiveRole(req.user) as 'staff' | 'member';
    const memberId = String(req.user?.id || '');
    const memberName = String(req.user?.name || req.user?.email || 'Member');
    const memberEmail = String(req.user?.email || '');
    const rawId = String(req.params.id || '').trim();
    const now = new Date().toISOString();

    const activity = {
      action: 'ORDER_ACCEPTED',
      status: 'Accepted',
      actorId: memberId,
      actorName: memberName,
      actorRole,
      note: `Accepted by ${memberName}`,
      timestamp: now,
    };

    let updated: any = null;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      if (existing.assignedMemberId && String(existing.assignedMemberId) !== memberId) {
        return res.status(403).json({ message: 'You are not authorized to accept an order assigned to another member.' });
      }
      if (existing.status !== 'Pending' || existing.acceptedById) {
        return res.status(409).json({ message: 'This order has already been accepted or is no longer available.' });
      }
      if (getMemberAdminCancelCount(existing, memberId) > MAX_REACCEPTS_AFTER_ADMIN_CANCEL) {
        return res.status(403).json({
          message: `You cannot accept this order again. After Admin cancels an order from you, you may re-accept the same order at most ${MAX_REACCEPTS_AFTER_ADMIN_CANCEL} more times.`,
        });
      }

      updated = await MemberOrder.findOneAndUpdate(
        {
          _id: existing._id,
          status: 'Pending',
          acceptedById: { $in: ['', null] },
          $or: [{ assignedMemberId: memberId }, { assignedMemberId: '' }, { assignedMemberId: null }],
        },
        {
          $set: {
            status: 'Accepted',
            assignedMemberId: memberId,
            assignedMemberName: memberName,
            assignedMemberEmail: memberEmail,
            acceptedById: memberId,
            acceptedByName: memberName,
            acceptedByEmail: memberEmail,
            acceptedAt: new Date(now),
          },
          $push: { activityLog: activity },
        },
        { new: true }
      ).lean();

      if (!updated) {
        return res.status(409).json({ message: 'This order was just accepted. Duplicate acceptance is not allowed.' });
      }
    } else {
      const existing = memberStore.getOrderById(rawId);
      if (!existing) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      if (existing.assignedMemberId && String(existing.assignedMemberId) !== memberId) {
        return res.status(403).json({ message: 'You are not authorized to accept an order assigned to another member.' });
      }
      if (existing.status !== 'Pending' || existing.acceptedById) {
        return res.status(409).json({ message: 'This order has already been accepted or is no longer available.' });
      }
      if (getMemberAdminCancelCount(existing, memberId) > MAX_REACCEPTS_AFTER_ADMIN_CANCEL) {
        return res.status(403).json({
          message: `You cannot accept this order again. After Admin cancels an order from you, you may re-accept the same order at most ${MAX_REACCEPTS_AFTER_ADMIN_CANCEL} more times.`,
        });
      }

      updated = memberStore.updateOrder(existing._id, (ord: MemberOrderData) => {
        if (ord.status !== 'Pending' || ord.acceptedById) {
          throw new Error('ALREADY_ACCEPTED');
        }
        return {
          ...ord,
          status: 'Accepted',
          assignedMemberId: memberId,
          assignedMemberName: memberName,
          assignedMemberEmail: memberEmail,
          acceptedById: memberId,
          acceptedByName: memberName,
          acceptedByEmail: memberEmail,
          acceptedAt: now,
          activityLog: [...(ord.activityLog || []), activity],
        };
      });
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff', 'member'], [memberId], {
      type: 'MEMBER_ORDER_ACCEPTED',
      orderId: String(updated._id),
      order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status },
    });

    // Automated WhatsApp notification to Main Admin (non-blocking; respects admin toggle)
    void (async () => {
      try {
        const s = await getLiveMemberSettings();
        if (s.notifyOnTaskAccepted !== false) {
          await notifyAdminOnTaskAccepted({
            orderId: String(updated._id),
            orderCode: String(updated.orderCode),
            employeeId: memberId,
            employeeName: memberName,
            employeeEmail: memberEmail,
            employeeRole: actorRole,
            acceptedAt: now,
          });
        }
      } catch (notifErr) {
        console.warn('[MemberActivityWhatsApp] Task accepted notification error:', notifErr);
      }
    })();

    return res.json(sanitizeOrderForRole(updated, actorRole));
  } catch (err: any) {
    if (err?.message === 'ALREADY_ACCEPTED') {
      return res.status(409).json({ message: 'This order has already been accepted.' });
    }
    return res.status(500).json({ message: 'Failed to accept order: ' + err.message });
  }
});

// 5b. POST /api/member-orders/:id/release - Owner releases their own acceptance, OR Admin/Staff cancels an accepted order from a member (with required note)
router.post('/:id/release', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const actorRole = getEffectiveRole(req.user) as 'admin' | 'staff' | 'member';
    const actorId = String(req.user?.id || '');
    const rawId = String(req.params.id || '').trim();
    const adminNote = String(req.body?.note ?? req.body?.reason ?? '').trim();
    const now = new Date().toISOString();

    const preExisting: any = isDbConnected()
      ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
      : memberStore.getOrderById(rawId);
    if (!preExisting) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    const isSelfRelease = String(preExisting.acceptedById) === actorId && !adminNote;
    const isAdminAction = (actorRole === 'admin' || actorRole === 'staff') && !isSelfRelease;
    const actorName = String(req.user?.name || req.user?.email || (isAdminAction ? 'Admin' : 'Member'));

    if (isAdminAction && !adminNote) {
      return res.status(400).json({
        message: 'Please write a note explaining why you are cancelling this order from the member.',
      });
    }

    let updated: any = null;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      if (!isAdminAction && String(existing.acceptedById) !== actorId) {
        return res.status(403).json({ message: 'You can only cancel an order that you accepted.' });
      }
      if (existing.status !== 'Accepted') {
        return res.status(409).json({ message: 'Only Accepted orders (before submission) can be cancelled from a member.' });
      }

      const previousMemberId = String(existing.acceptedById || existing.assignedMemberId || '');
      const previousMemberName = String(existing.acceptedByName || existing.assignedMemberName || 'Member');
      const nextAdminCancelCounts: Record<string, number> = {
        ...((existing.adminCancelCountsByMember && typeof existing.adminCancelCountsByMember === 'object')
          ? existing.adminCancelCountsByMember
          : {}),
      };
      if (isAdminAction && previousMemberId) {
        nextAdminCancelCounts[previousMemberId] = (Number(nextAdminCancelCounts[previousMemberId]) || 0) + 1;
      }
      const activity = {
        action: isAdminAction ? 'ADMIN_CANCELLED_FROM_MEMBER' : 'ORDER_ACCEPTANCE_CANCELLED',
        status: 'Pending',
        actorId,
        actorName,
        actorRole,
        note: isAdminAction
          ? `${actorName} cancelled order from ${previousMemberName}: ${adminNote}`
          : `${actorName} cancelled acceptance; order reopened to all members`,
        timestamp: now,
      };

      const filter: Record<string, any> = isAdminAction
        ? { _id: existing._id, status: 'Accepted' }
        : { _id: existing._id, acceptedById: actorId, status: 'Accepted' };

      const setFields: Record<string, any> = {
        status: 'Pending',
        assignedMemberId: '',
        assignedMemberName: '',
        assignedMemberEmail: '',
        acceptedById: '',
        acceptedByName: '',
        acceptedByEmail: '',
        acceptedAt: null,
      };
      if (isAdminAction) {
        setFields.adminReleaseNote = adminNote;
        setFields.adminReleasedFromMemberId = previousMemberId;
        setFields.adminReleasedFromMemberName = previousMemberName;
        setFields.adminReleasedByName = actorName;
        setFields.adminReleasedAt = new Date(now);
        setFields.adminCancelCountsByMember = nextAdminCancelCounts;
      }

      updated = await MemberOrder.findOneAndUpdate(
        filter,
        {
          $set: setFields,
          $push: { activityLog: activity },
        },
        { new: true }
      ).lean();

      if (!updated) {
        return res.status(409).json({ message: 'Order could not be released in its current state.' });
      }
    } else {
      const existing = memberStore.getOrderById(rawId);
      if (!existing) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      if (!isAdminAction && String(existing.acceptedById) !== actorId) {
        return res.status(403).json({ message: 'You can only cancel an order that you accepted.' });
      }
      if (existing.status !== 'Accepted') {
        return res.status(409).json({ message: 'Only Accepted orders (before submission) can be cancelled from a member.' });
      }

      const previousMemberId = String(existing.acceptedById || existing.assignedMemberId || '');
      const previousMemberName = String(existing.acceptedByName || existing.assignedMemberName || 'Member');
      const nextAdminCancelCounts: Record<string, number> = {
        ...((existing.adminCancelCountsByMember && typeof existing.adminCancelCountsByMember === 'object')
          ? existing.adminCancelCountsByMember
          : {}),
      };
      if (isAdminAction && previousMemberId) {
        nextAdminCancelCounts[previousMemberId] = (Number(nextAdminCancelCounts[previousMemberId]) || 0) + 1;
      }
      const activity = {
        action: isAdminAction ? 'ADMIN_CANCELLED_FROM_MEMBER' : 'ORDER_ACCEPTANCE_CANCELLED',
        status: 'Pending',
        actorId,
        actorName,
        actorRole,
        note: isAdminAction
          ? `${actorName} cancelled order from ${previousMemberName}: ${adminNote}`
          : `${actorName} cancelled acceptance; order reopened to all members`,
        timestamp: now,
      };

      updated = memberStore.updateOrder(existing._id, (ord: MemberOrderData) => ({
        ...ord,
        status: 'Pending',
        assignedMemberId: '',
        assignedMemberName: '',
        assignedMemberEmail: '',
        acceptedById: '',
        acceptedByName: '',
        acceptedByEmail: '',
        acceptedAt: undefined,
        ...(isAdminAction
          ? {
              adminReleaseNote: adminNote,
              adminReleasedFromMemberId: previousMemberId,
              adminReleasedFromMemberName: previousMemberName,
              adminReleasedByName: actorName,
              adminReleasedAt: now,
              adminCancelCountsByMember: nextAdminCancelCounts,
            }
          : {}),
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff', 'member'], [], {
      type: 'MEMBER_ORDER_UPDATED',
      orderId: String(updated._id),
      order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status },
    });

    return res.json(sanitizeOrderForRole(updated, actorRole));
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to release order: ' + err.message });
  }
});

// 5c. POST /api/member-orders/:id/reclaim - Admin or authorized Staff reclaims an assigned order (preserves ID, info & financial history; never duplicates)
router.post('/:id/reclaim', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const actorRole = getEffectiveRole(req.user) as 'admin' | 'staff';
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const rawId = String(req.params.id || '').trim();
    const note = String(req.body?.note ?? req.body?.reason ?? '').trim();
    const targetMemberId = String(req.body?.targetMemberId || '').trim();
    const now = new Date().toISOString();

    if (!note) {
      return res.status(400).json({ message: 'Please provide a reason/note for reclaiming this order.' });
    }

    const existing: any = isDbConnected()
      ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
      : memberStore.getOrderById(rawId);

    if (!existing) {
      return res.status(404).json({ message: 'Order not found.' });
    }
    if (existing.status === 'Cancelled') {
      return res.status(409).json({ message: 'Cancelled orders cannot be reclaimed.' });
    }
    if (existing.status === 'Completed' || existing.rewardGranted) {
      return res.status(409).json({
        message: 'Completed orders with credited commissions cannot be reclaimed without an explicit financial action.',
      });
    }

    const currentOwnerId = String(existing.acceptedById || existing.assignedMemberId || '');
    const currentOwnerName = String(existing.acceptedByName || existing.assignedMemberName || '');
    if (!currentOwnerId) {
      return res.status(409).json({ message: 'This order is not currently assigned to any member.' });
    }

    // Staff may reclaim orders from Members (or self), while Admin can reclaim from anyone
    if (actorRole === 'staff' && currentOwnerId !== actorId) {
      const ownerAccount = await findDashboardAccountById(currentOwnerId);
      if (ownerAccount && ownerAccount.role !== 'member') {
        return res.status(403).json({
          message: 'Staff can only reclaim orders assigned to Member accounts.',
        });
      }
    }

    // Optional reassignment target (or empty to reopen order to open pool)
    let targetAccount: { id: string; name: string; email: string; role: string; isActive: boolean } | null = null;
    if (targetMemberId) {
      const found = await findDashboardAccountById(targetMemberId);
      if (!found || !found.isActive) {
        return res.status(400).json({ message: 'Target assignee account is invalid or inactive.' });
      }
      if (found.role === 'admin') {
        return res.status(400).json({ message: 'Orders can only be assigned to Member or Staff accounts, not Admin.' });
      }
      targetAccount = found;
    }

    const nextStatus = targetAccount ? 'Accepted' : 'Pending';
    const activity = {
      action: 'ORDER_RECLAIMED',
      status: nextStatus,
      actorId,
      actorName,
      actorRole,
      note: targetAccount
        ? `Reclaimed from ${currentOwnerName || 'Member'} and reassigned to ${targetAccount.name} by ${actorName}: ${note}`
        : `Reclaimed from ${currentOwnerName || 'Member'} to open pool by ${actorName}: ${note}`,
      timestamp: now,
    };

    const nextFields: Record<string, any> = {
      status: nextStatus,
      assignedMemberId: targetAccount ? targetAccount.id : '',
      assignedMemberName: targetAccount ? targetAccount.name : '',
      assignedMemberEmail: targetAccount ? targetAccount.email : '',
      acceptedById: targetAccount ? targetAccount.id : '',
      acceptedByName: targetAccount ? targetAccount.name : '',
      acceptedByEmail: targetAccount ? targetAccount.email : '',
      acceptedAt: targetAccount ? (isDbConnected() ? new Date(now) : now) : (isDbConnected() ? null : undefined),
      allowResubmit: false,
      reclaimedById: actorId,
      reclaimedByName: actorName,
      reclaimedByRole: actorRole,
      reclaimedAt: isDbConnected() ? new Date(now) : now,
      reclaimedFromMemberId: currentOwnerId,
      reclaimedFromMemberName: currentOwnerName,
      reclaimNote: note,
    };

    let updated: any = null;
    if (isDbConnected()) {
      updated = await MemberOrder.findOneAndUpdate(
        { _id: existing._id, status: { $nin: ['Completed', 'Cancelled'] }, rewardGranted: { $ne: true } },
        {
          $set: nextFields,
          $push: { activityLog: activity },
        },
        { new: true }
      ).lean();
    } else {
      updated = memberStore.updateOrder(existing._id, (ord: MemberOrderData) => {
        if (ord.status === 'Completed' || ord.status === 'Cancelled' || ord.rewardGranted) {
          throw new Error('RECLAIM_CONFLICT');
        }
        return {
          ...ord,
          ...nextFields,
          activityLog: [...(ord.activityLog || []), activity],
        };
      });
    }

    if (!updated) {
      return res.status(409).json({ message: 'Order could not be reclaimed in its current state.' });
    }

    memberRealtimeHub.sendToRolesAndUsers(
      ['admin', 'staff', 'member'],
      [currentOwnerId, targetAccount?.id || ''].filter(Boolean),
      {
        type: 'MEMBER_ORDER_UPDATED',
        orderId: String(updated._id),
        order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status },
      }
    );

    return res.json(updated);
  } catch (err: any) {
    if (err?.message === 'RECLAIM_CONFLICT') {
      return res.status(409).json({ message: 'Order could not be reclaimed in its current state.' });
    }
    return res.status(500).json({ message: 'Failed to reclaim order: ' + err.message });
  }
});

// 6. POST /api/member-orders/:id/submit - Assigned Member or Staff submits pricing/quotation form (NO commission on submit)
router.post('/:id/submit', requireDashboardRoles('staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const actorRole = getEffectiveRole(req.user) as 'staff' | 'member';
    const memberId = String(req.user?.id || '');
    const memberName = String(req.user?.name || req.user?.email || 'Member');
    const rawId = String(req.params.id || '').trim();

    const {
      price,
      weight,
      cbm,
      note,
      supplierName,
      supplierLink,
      shippingInfo,
      specifications,
      proofImage,
    } = req.body;

    if (
      price === undefined || price === null || String(price).trim() === '' ||
      weight === undefined || weight === null || String(weight).trim() === '' ||
      cbm === undefined || cbm === null || String(cbm).trim() === ''
    ) {
      return res.status(400).json({
        message: 'Price, Weight, and CBM are all required.',
      });
    }

    const numPrice = Number(price);
    const numWeight = Number(weight);
    const numCbm = Number(cbm);

    if (
      !Number.isFinite(numPrice) || numPrice < 0 ||
      !Number.isFinite(numWeight) || numWeight < 0 ||
      !Number.isFinite(numCbm) || numCbm < 0
    ) {
      return res.status(400).json({
        message: 'Price, Weight, and CBM must be valid non-negative numbers.',
      });
    }

    const rawSupLink = String(supplierLink || '').trim();
    const cleanSupLink = rawSupLink && !/^https?:\/\//i.test(rawSupLink) ? `https://${rawSupLink}` : rawSupLink;

    const submittedForm = {
      price: numPrice,
      weight: numWeight,
      cbm: numCbm,
      note: String(note || '').trim(),
      supplierName: String(supplierName || '').trim(),
      supplierLink: cleanSupLink,
      shippingInfo: String(shippingInfo || '').trim(),
      specifications: String(specifications || '').trim(),
      proofImage: String(proofImage || '').trim(),
    };

    const now = new Date().toISOString();
    const activity = {
      action: 'ORDER_SUBMITTED',
      status: 'Submitted',
      actorId: memberId,
      actorName: memberName,
      actorRole,
      note: `Order form submitted by ${memberName}`,
      timestamp: now,
    };

    let updated: any = null;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (String(existing.assignedMemberId) !== memberId || String(existing.acceptedById) !== memberId) {
        return res.status(403).json({ message: 'You can only submit forms for orders you accepted.' });
      }
      if (existing.status === 'Completed' || existing.status === 'Cancelled') {
        return res.status(400).json({ message: `This order is already ${existing.status} and cannot be edited.` });
      }
      if (existing.status === 'Submitted' && !existing.allowResubmit) {
        return res.status(403).json({ message: 'Submitted forms are locked unless Admin or Staff allows editing.' });
      }
      if (existing.status === 'Pending') {
        return res.status(400).json({ message: 'Please accept the order before submitting the completion form.' });
      }

      updated = await MemberOrder.findOneAndUpdate(
        { _id: existing._id },
        {
          $set: {
            submittedForm,
            submittedAt: new Date(now),
            status: 'Submitted',
            allowResubmit: false,
          },
          $push: { activityLog: activity },
        },
        { new: true }
      ).lean();
    } else {
      const existing = memberStore.getOrderById(rawId);
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (String(existing.assignedMemberId) !== memberId || String(existing.acceptedById) !== memberId) {
        return res.status(403).json({ message: 'You can only submit forms for orders you accepted.' });
      }
      if (existing.status === 'Completed' || existing.status === 'Cancelled') {
        return res.status(400).json({ message: `This order is already ${existing.status} and cannot be edited.` });
      }
      if (existing.status === 'Submitted' && !existing.allowResubmit) {
        return res.status(403).json({ message: 'Submitted forms are locked unless Admin or Staff allows editing.' });
      }
      if (existing.status === 'Pending') {
        return res.status(400).json({ message: 'Please accept the order before submitting the completion form.' });
      }

      updated = memberStore.updateOrder(existing._id, (ord) => ({
        ...ord,
        submittedForm,
        submittedAt: now,
        status: 'Submitted',
        allowResubmit: false,
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [memberId], {
      type: 'MEMBER_ORDER_SUBMITTED',
      orderId: String(updated._id),
      order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status },
    });

    // Automated WhatsApp notification to Main Admin with all non-empty submitted fields (non-blocking)
    void (async () => {
      try {
        const s = await getLiveMemberSettings();
        if (s.notifyOnTaskResponseSubmitted !== false) {
          await notifyAdminOnTaskResponseSubmitted({
            orderId: String(updated._id),
            orderCode: String(updated.orderCode),
            employeeId: memberId,
            employeeName: memberName,
            employeeEmail: String(req.user?.email || ''),
            submittedForm,
            orderProductName: updated.productName,
            orderQuantity: updated.quantity,
            orderLink: updated.link,
            submittedAt: now,
            taskUrl: buildPublicMemberOrderUrl(req, String(updated.orderCode)),
          });
        }
      } catch (notifErr) {
        console.warn('[MemberActivityWhatsApp] Task submitted notification error:', notifErr);
      }
    })();

    return res.json(sanitizeOrderForRole(updated, actorRole));
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to submit order form: ' + err.message });
  }
});

// 6B. PUT /api/member-orders/:id/request - Edit original order request (Super Admin OR original creator)
// Preserves orderCode, createdAt, assignments, commissions, rewards, and balances.
// Enforces status protection, optimistic concurrency locking, full edit history, and member update notification.
router.put('/:id/request', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  const rawId = String(req.params.id || '').trim();
  const actorRole = getEffectiveRole(req.user) as 'admin' | 'staff';
  const actorId = String(req.user?.id || '');
  const actorName = String(req.user?.name || req.user?.email || (actorRole === 'admin' ? 'Super Admin' : 'Staff'));

  try {
    const result = await withMemberOrderEditLock(rawId, async () => {
      const existing: any = isDbConnected()
        ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
        : memberStore.getOrderById(rawId);

      if (!existing) {
        return { statusCode: 404, error: 'Order not found.' };
      }

      // Role-based ownership enforcement:
      // Super Admin can edit all requests; Staff can ONLY edit their own originally created requests.
      const isCreator = String(existing.createdById || '') === actorId;
      if (actorRole !== 'admin' && !isCreator) {
        return {
          statusCode: 403,
          error: 'Access denied. Only the Super Admin or the original creator of this order request can edit it.',
        };
      }

      // Order status & finalized financial protection
      const isFinalized = Boolean(
        existing.isSold ||
        existing.rewardGranted ||
        existing.status === 'Completed' ||
        existing.status === 'Cancelled'
      );
      if (isFinalized) {
        if (actorRole !== 'admin') {
          return {
            statusCode: 403,
            error: 'This order is finalized (Sold/Completed/Cancelled). Only the Super Admin can perform a controlled correction.',
          };
        }
        if (!req.body?.controlledCorrection) {
          return {
            statusCode: 409,
            code: 'CONTROLLED_CORRECTION_REQUIRED',
            error: 'This order is finalized or sold. Confirm controlled Super Admin correction to edit without affecting commissions or balances.',
          };
        }
      }

      // Optimistic concurrency protection
      const currentVersion = Number(existing.editVersion || 1);
      if (
        req.body?.expectedVersion !== undefined &&
        req.body?.expectedVersion !== null &&
        Number(req.body.expectedVersion) !== currentVersion
      ) {
        return {
          statusCode: 409,
          code: 'CONCURRENT_EDIT_CONFLICT',
          error: 'This order was updated by another user while you were editing. Please reload to see the latest details before saving.',
          latestOrder: sanitizeOrderForRole(existing, actorRole),
        };
      }

      // Normalize & validate editable request fields (never touches orderCode, createdAt, assignments, commissions, rewards)
      const body = req.body || {};
      const nextPhoto = body.photo !== undefined ? String(body.photo || '').trim() : String(existing.photo || '');
      const nextAdditionalPhotos =
        body.additionalPhotos !== undefined
          ? Array.isArray(body.additionalPhotos)
            ? body.additionalPhotos.map((p: any) => String(p || '').trim()).filter(Boolean).slice(0, 10)
            : []
          : Array.isArray(existing.additionalPhotos)
            ? existing.additionalPhotos
            : [];
      const nextProductName =
        body.productName !== undefined ? String(body.productName || '').trim() : String(existing.productName || '');
      const nextSpecifications =
        body.specifications !== undefined ? String(body.specifications || '').trim() : String(existing.specifications || '');
      let nextQuantity = Number(existing.quantity || 1);
      if (body.quantity !== undefined && body.quantity !== null && String(body.quantity).trim() !== '') {
        const q = Number(body.quantity);
        if (!Number.isFinite(q) || q <= 0) {
          return { statusCode: 400, error: 'Quantity must be a positive number.' };
        }
        nextQuantity = Math.round(q * 1000) / 1000;
      }
      const rawLink = body.link !== undefined ? String(body.link || '').trim() : String(existing.link || '');
      const nextLink = rawLink && !/^https?:\/\//i.test(rawLink) ? `https://${rawLink}` : rawLink;
      const nextNote = body.note !== undefined ? String(body.note || '').trim() : String(existing.note || '');
      const nextContactName =
        body.contactName !== undefined ? String(body.contactName || '').trim() : String(existing.contactName || '');
      const nextContactPhone =
        body.contactPhone !== undefined ? String(body.contactPhone || '').trim() : String(existing.contactPhone || '');
      const rawSocial =
        body.socialMediaLink !== undefined
          ? String(body.socialMediaLink || '').trim()
          : String(existing.socialMediaLink || '');
      const nextSocialLink = rawSocial && !/^https?:\/\//i.test(rawSocial) ? `https://${rawSocial}` : rawSocial;

      const candidateFields: Record<string, { prev: any; next: any }> = {
        photo: { prev: String(existing.photo || ''), next: nextPhoto },
        additionalPhotos: {
          prev: Array.isArray(existing.additionalPhotos) ? existing.additionalPhotos : [],
          next: nextAdditionalPhotos,
        },
        productName: { prev: String(existing.productName || ''), next: nextProductName },
        specifications: { prev: String(existing.specifications || ''), next: nextSpecifications },
        quantity: { prev: Number(existing.quantity || 1), next: nextQuantity },
        link: { prev: String(existing.link || ''), next: nextLink },
        note: { prev: String(existing.note || ''), next: nextNote },
        contactName: { prev: String(existing.contactName || ''), next: nextContactName },
        contactPhone: { prev: String(existing.contactPhone || ''), next: nextContactPhone },
        socialMediaLink: { prev: String(existing.socialMediaLink || ''), next: nextSocialLink },
      };

      const modifiedFields: string[] = [];
      const previousValues: Record<string, any> = {};
      const updatedValues: Record<string, any> = {};

      for (const [k, pair] of Object.entries(candidateFields)) {
        const changed = JSON.stringify(pair.prev) !== JSON.stringify(pair.next);
        if (changed) {
          modifiedFields.push(k);
          previousValues[k] = summarizeAuditValue(k, pair.prev);
          updatedValues[k] = summarizeAuditValue(k, pair.next);
        }
      }

      if (modifiedFields.length === 0) {
        return {
          statusCode: 200,
          noChanges: true,
          message: 'No changes detected.',
          order: existing,
          modifiedFields: [],
        };
      }

      const nowIso = new Date().toISOString();
      const nextVersion = currentVersion + 1;
      const isMaterialForMember = modifiedFields.some((f) =>
        ['photo', 'additionalPhotos', 'productName', 'specifications', 'quantity', 'link', 'note'].includes(f)
      );
      const hasAssignedMember = Boolean(existing.acceptedById || existing.assignedMemberId);
      const shouldNotifyMember =
        hasAssignedMember &&
        isMaterialForMember &&
        (existing.status === 'Accepted' || existing.status === 'Submitted');

      const editEntry = {
        id: `MEDIT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        target: 'request' as const,
        orderId: String(existing._id),
        orderCode: String(existing.orderCode),
        editedById: actorId,
        editedByName: actorName,
        editedByRole: actorRole,
        modifiedFields,
        previousValues,
        updatedValues,
        editedAt: nowIso,
        note: isFinalized ? 'Controlled Super Admin correction on finalized order' : '',
      };

      const activity = {
        action: 'ORDER_REQUEST_EDITED',
        status: existing.status,
        actorId,
        actorName,
        actorRole,
        note: `Request updated (${modifiedFields.join(', ')}) by ${actorName}`,
        timestamp: nowIso,
      };

      const patch: any = {
        photo: nextPhoto,
        additionalPhotos: nextAdditionalPhotos,
        productName: nextProductName,
        specifications: nextSpecifications,
        quantity: nextQuantity,
        link: nextLink,
        note: nextNote,
        contactName: nextContactName,
        contactPhone: nextContactPhone,
        socialMediaLink: nextSocialLink,
        editVersion: nextVersion,
        lastEditedAt: nowIso,
        lastEditedById: actorId,
        lastEditedByName: actorName,
        lastEditedByRole: actorRole,
        lastEditedTarget: 'request',
        ...(shouldNotifyMember ? { requestUpdatedFlag: true, requestUpdatedAt: nowIso } : {}),
      };

      let updated: any;
      if (isDbConnected()) {
        updated = await MemberOrder.findOneAndUpdate(
          { _id: existing._id },
          {
            $set: {
              ...patch,
              lastEditedAt: new Date(nowIso),
              ...(shouldNotifyMember ? { requestUpdatedAt: new Date(nowIso) } : {}),
            },
            $push: {
              editHistory: { $each: [{ ...editEntry, editedAt: new Date(nowIso) }], $position: 0, $slice: 200 },
              activityLog: activity,
            },
          },
          { new: true }
        ).lean();
      } else {
        updated = memberStore.updateOrder(existing._id, (ord) => ({
          ...ord,
          ...patch,
          editHistory: [editEntry, ...(ord.editHistory || [])].slice(0, 200),
          activityLog: [...(ord.activityLog || []), activity],
        }));
      }

      return {
        statusCode: 200,
        noChanges: false,
        order: updated,
        modifiedFields,
        shouldNotifyMember,
        editVersion: nextVersion,
        editEntry,
      };
    });

    if ('error' in result && result.error) {
      return res.status(result.statusCode).json({
        message: result.error,
        ...('code' in result && result.code ? { code: result.code } : {}),
        ...('latestOrder' in result && result.latestOrder ? { latestOrder: result.latestOrder } : {}),
      });
    }

    if (result.noChanges) {
      return res.json({
        noChanges: true,
        message: 'No changes detected.',
        order: sanitizeOrderForRole(result.order, actorRole),
      });
    }

    const updatedOrder = result.order;
    const assignedId = String(updatedOrder.acceptedById || updatedOrder.assignedMemberId || '');

    // Real-time sync across all open dashboards & devices
    memberRealtimeHub.sendToRolesAndUsers(
      ['admin', 'staff'],
      assignedId ? [assignedId] : [],
      {
        type: 'MEMBER_ORDER_REQUEST_UPDATED',
        orderId: String(updatedOrder._id),
        order: {
          _id: updatedOrder._id,
          orderCode: updatedOrder.orderCode,
          status: updatedOrder.status,
          editVersion: updatedOrder.editVersion,
          lastEditedAt: updatedOrder.lastEditedAt,
        },
        message: `Order ${updatedOrder.orderCode} has been updated. Please review the latest request details.`,
      }
    );

    // Trigger WhatsApp notification to assigned member when an accepted/submitted request changes
    let notificationResult: any = null;
    if (result.shouldNotifyMember && assignedId) {
      const assignedAcc = await findDashboardAccountById(assignedId);
      notificationResult = await notifyAssignedMemberOnOrderRequestUpdated({
        orderId: String(updatedOrder._id),
        orderCode: String(updatedOrder.orderCode),
        editVersion: result.editVersion!,
        memberId: assignedId,
        memberName: updatedOrder.acceptedByName || updatedOrder.assignedMemberName || assignedAcc?.name || 'Member',
        memberPhone: assignedAcc?.phone || '',
        modifiedFields: result.modifiedFields,
        memberOrderUrl: buildPublicMemberOrderUrl(req, String(updatedOrder.orderCode)),
      });
    }

    return res.json({
      message: `Order ${updatedOrder.orderCode} request updated successfully.`,
      modifiedFields: result.modifiedFields,
      notification: notificationResult,
      order: sanitizeOrderForRole(updatedOrder, actorRole),
    });
  } catch (err: any) {
    console.error('Error editing member order request:', err);
    return res.status(500).json({ message: 'Failed to update order request: ' + err.message });
  }
});

// 6C. PUT /api/member-orders/:id/submission - Edit member submission (Super Admin OR assigned owner)
// Preserves Submitted status, flags submission as updated for Admin review, never duplicates commissions/rewards.
router.put('/:id/submission', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  const rawId = String(req.params.id || '').trim();
  const actorRole = getEffectiveRole(req.user) as 'admin' | 'staff' | 'member';
  const actorId = String(req.user?.id || '');
  const actorName = String(req.user?.name || req.user?.email || (actorRole === 'admin' ? 'Super Admin' : 'Member'));

  try {
    const result = await withMemberOrderEditLock(rawId, async () => {
      const existing: any = isDbConnected()
        ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
        : memberStore.getOrderById(rawId);

      if (!existing) {
        return { statusCode: 404, error: 'Order not found.' };
      }

      if (!existing.submittedForm) {
        return {
          statusCode: 400,
          error: 'No member submission exists for this order yet. Submit the order form first.',
        };
      }

      // Role-based ownership enforcement:
      // Super Admin can edit any submission; Members & Staff can ONLY edit their OWN submitted order.
      const isSubmissionOwner =
        String(existing.acceptedById || '') === actorId ||
        (Boolean(existing.assignedMemberId) && String(existing.assignedMemberId) === actorId);
      if (actorRole !== 'admin' && !isSubmissionOwner) {
        return {
          statusCode: 403,
          error: 'Access denied. You can only edit your own submitted information.',
        };
      }

      // Order status & finalized financial protection
      const isFinalized = Boolean(
        existing.isSold ||
        existing.rewardGranted ||
        existing.status === 'Completed' ||
        existing.status === 'Cancelled'
      );
      if (isFinalized) {
        if (actorRole !== 'admin') {
          return {
            statusCode: 403,
            error: 'This order is finalized (Sold/Completed/Cancelled). Only the Super Admin can edit finalized submissions.',
          };
        }
        if (!req.body?.controlledCorrection) {
          return {
            statusCode: 409,
            code: 'CONTROLLED_CORRECTION_REQUIRED',
            error: 'This order is finalized or sold. Confirm controlled Super Admin correction to update submission without altering commissions or balances.',
          };
        }
      }

      // Optimistic concurrency protection
      const currentVersion = Number(existing.editVersion || 1);
      if (
        req.body?.expectedVersion !== undefined &&
        req.body?.expectedVersion !== null &&
        Number(req.body.expectedVersion) !== currentVersion
      ) {
        return {
          statusCode: 409,
          code: 'CONCURRENT_EDIT_CONFLICT',
          error: 'This order was updated by another user while you were editing. Please reload to review the latest submission.',
          latestOrder: sanitizeOrderForRole(existing, actorRole),
        };
      }

      const prevForm = existing.submittedForm || {};
      const body = req.body || {};

      const rawPrice = body.price !== undefined ? body.price : prevForm.price;
      const rawWeight = body.weight !== undefined ? body.weight : prevForm.weight;
      const rawCbm = body.cbm !== undefined ? body.cbm : prevForm.cbm;

      const numPrice = Number(rawPrice);
      const numWeight = Number(rawWeight);
      const numCbm = Number(rawCbm);

      if (
        rawPrice === '' || rawWeight === '' || rawCbm === '' ||
        !Number.isFinite(numPrice) || numPrice < 0 ||
        !Number.isFinite(numWeight) || numWeight < 0 ||
        !Number.isFinite(numCbm) || numCbm < 0
      ) {
        return { statusCode: 400, error: 'Price, Weight, and CBM must be valid non-negative numbers.' };
      }

      const rawSupLink =
        body.supplierLink !== undefined ? String(body.supplierLink || '').trim() : String(prevForm.supplierLink || '');
      const cleanSupLink = rawSupLink && !/^https?:\/\//i.test(rawSupLink) ? `https://${rawSupLink}` : rawSupLink;

      const nextForm = {
        ...prevForm,
        price: numPrice,
        weight: numWeight,
        cbm: numCbm,
        note: body.note !== undefined ? String(body.note || '').trim() : String(prevForm.note || ''),
        supplierName:
          body.supplierName !== undefined ? String(body.supplierName || '').trim() : String(prevForm.supplierName || ''),
        supplierLink: cleanSupLink,
        shippingInfo:
          body.shippingInfo !== undefined ? String(body.shippingInfo || '').trim() : String(prevForm.shippingInfo || ''),
        specifications:
          body.specifications !== undefined
            ? String(body.specifications || '').trim()
            : String(prevForm.specifications || ''),
        proofImage:
          body.proofImage !== undefined ? String(body.proofImage || '').trim() : String(prevForm.proofImage || ''),
      };

      const trackedKeys = [
        'price',
        'weight',
        'cbm',
        'note',
        'supplierName',
        'supplierLink',
        'shippingInfo',
        'specifications',
        'proofImage',
      ];
      const modifiedFields: string[] = [];
      const previousValues: Record<string, any> = {};
      const updatedValues: Record<string, any> = {};

      for (const k of trackedKeys) {
        const prevVal = (prevForm as any)[k] ?? '';
        const nextVal = (nextForm as any)[k] ?? '';
        if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
          modifiedFields.push(k);
          previousValues[k] = summarizeAuditValue(k, prevVal);
          updatedValues[k] = summarizeAuditValue(k, nextVal);
        }
      }

      if (modifiedFields.length === 0) {
        return {
          statusCode: 200,
          noChanges: true,
          message: 'No changes detected.',
          order: existing,
          modifiedFields: [],
        };
      }

      const nowIso = new Date().toISOString();
      const nextVersion = currentVersion + 1;
      const flagForAdminReview = !isFinalized && existing.status === 'Submitted';

      const editEntry = {
        id: `MEDIT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        target: 'submission' as const,
        orderId: String(existing._id),
        orderCode: String(existing.orderCode),
        editedById: actorId,
        editedByName: actorName,
        editedByRole: actorRole,
        modifiedFields,
        previousValues,
        updatedValues,
        editedAt: nowIso,
        note: isFinalized
          ? 'Controlled Super Admin correction on finalized order submission'
          : flagForAdminReview
            ? 'Member submission revised — awaiting administrator review'
            : '',
      };

      const activity = {
        action: 'MEMBER_SUBMISSION_EDITED',
        status: existing.status,
        actorId,
        actorName,
        actorRole,
        note: `Submission updated (${modifiedFields.join(', ')}) by ${actorName}`,
        timestamp: nowIso,
      };

      const patch: any = {
        submittedForm: nextForm,
        editVersion: nextVersion,
        lastEditedAt: nowIso,
        lastEditedById: actorId,
        lastEditedByName: actorName,
        lastEditedByRole: actorRole,
        lastEditedTarget: 'submission',
        ...(flagForAdminReview ? { submissionUpdatedFlag: true, submissionUpdatedAt: nowIso } : {}),
      };

      let updated: any;
      if (isDbConnected()) {
        updated = await MemberOrder.findOneAndUpdate(
          { _id: existing._id },
          {
            $set: {
              ...patch,
              lastEditedAt: new Date(nowIso),
              ...(flagForAdminReview ? { submissionUpdatedAt: new Date(nowIso) } : {}),
            },
            $push: {
              editHistory: { $each: [{ ...editEntry, editedAt: new Date(nowIso) }], $position: 0, $slice: 200 },
              activityLog: activity,
            },
          },
          { new: true }
        ).lean();
      } else {
        updated = memberStore.updateOrder(existing._id, (ord) => ({
          ...ord,
          ...patch,
          editHistory: [editEntry, ...(ord.editHistory || [])].slice(0, 200),
          activityLog: [...(ord.activityLog || []), activity],
        }));
      }

      return {
        statusCode: 200,
        noChanges: false,
        order: updated,
        modifiedFields,
        previousValues,
        updatedValues,
        updatedAt: nowIso,
        notifyAdmin: actorRole !== 'admin',
        editVersion: nextVersion,
      };
    });

    if ('error' in result && result.error) {
      return res.status(result.statusCode).json({
        message: result.error,
        ...('code' in result && result.code ? { code: result.code } : {}),
        ...('latestOrder' in result && result.latestOrder ? { latestOrder: result.latestOrder } : {}),
      });
    }

    if (result.noChanges) {
      return res.json({
        noChanges: true,
        message: 'No changes detected.',
        order: sanitizeOrderForRole(result.order, actorRole),
      });
    }

    const updatedOrder = result.order;
    const ownerId = String(updatedOrder.acceptedById || updatedOrder.assignedMemberId || '');

    // Real-time sync across all open dashboards & devices
    memberRealtimeHub.sendToRolesAndUsers(
      ['admin', 'staff'],
      ownerId ? [ownerId] : [],
      {
        type: 'MEMBER_ORDER_SUBMISSION_UPDATED',
        orderId: String(updatedOrder._id),
        order: {
          _id: updatedOrder._id,
          orderCode: updatedOrder.orderCode,
          status: updatedOrder.status,
          editVersion: updatedOrder.editVersion,
          lastEditedAt: updatedOrder.lastEditedAt,
          submissionUpdatedFlag: updatedOrder.submissionUpdatedFlag,
        },
        message: `Member submission for ${updatedOrder.orderCode} has been updated. Please review the revised information.`,
      }
    );

    // Notify Main Admin via WhatsApp when a member/staff updates their submission (respects admin toggle)
    let notificationResult: any = null;
    if (result.notifyAdmin) {
      try {
        const s = await getLiveMemberSettings();
        if (s.notifyOnTaskResponseUpdated !== false) {
          notificationResult = await notifyAdminOnTaskResponseUpdated({
            orderId: String(updatedOrder._id),
            orderCode: String(updatedOrder.orderCode),
            editVersion: result.editVersion!,
            employeeId: actorId,
            employeeName: actorName,
            employeeEmail: String(req.user?.email || ''),
            modifiedFields: result.modifiedFields,
            previousValues: result.previousValues,
            updatedValues: result.updatedValues,
            updatedAt: result.updatedAt || new Date().toISOString(),
            taskUrl: buildPublicMemberOrderUrl(req, String(updatedOrder.orderCode)),
          });
        }
      } catch (notifErr) {
        console.warn('[MemberActivityWhatsApp] Task response updated notification error:', notifErr);
      }
    }

    return res.json({
      message: `Submission for ${updatedOrder.orderCode} updated successfully.`,
      modifiedFields: result.modifiedFields,
      notification: notificationResult,
      order: sanitizeOrderForRole(updatedOrder, actorRole),
    });
  } catch (err: any) {
    console.error('Error editing member submission:', err);
    return res.status(500).json({ message: 'Failed to update submission: ' + err.message });
  }
});

// 6D. GET /api/member-orders/:id/edit-history - Super Admin-only complete edit history audit trail
router.get('/:id/edit-history', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const existing: any = isDbConnected()
      ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
      : memberStore.getOrderById(rawId);

    if (!existing) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    return res.json({
      orderId: String(existing._id),
      orderCode: String(existing.orderCode),
      editVersion: Number(existing.editVersion || 1),
      lastEditedAt: existing.lastEditedAt || null,
      lastEditedByName: existing.lastEditedByName || '',
      editHistory: Array.isArray(existing.editHistory) ? existing.editHistory : [],
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load edit history: ' + err.message });
  }
});

// 7. PATCH /api/member-orders/:id/allow-resubmit - Admin/Staff unlocks a Submitted form for member edit
router.patch('/:id/allow-resubmit', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const allow = req.body.allow !== undefined ? Boolean(req.body.allow) : true;
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const actorRole = getEffectiveRole(req.user);

    const activity = {
      action: allow ? 'RESUBMIT_ENABLED' : 'RESUBMIT_DISABLED',
      status: 'Submitted',
      actorId,
      actorName,
      actorRole,
      note: allow ? 'Form unlocked for member editing' : 'Form editing locked',
      timestamp: new Date().toISOString(),
    };

    let updated: any = null;
    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.status !== 'Submitted') {
        return res.status(400).json({ message: 'Only Submitted orders can have form editing unlocked.' });
      }
      updated = await MemberOrder.findByIdAndUpdate(
        existing._id,
        { $set: { allowResubmit: allow }, $push: { activityLog: activity } },
        { new: true }
      ).lean();
    } else {
      const existing = memberStore.getOrderById(rawId);
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.status !== 'Submitted') {
        return res.status(400).json({ message: 'Only Submitted orders can have form editing unlocked.' });
      }
      updated = memberStore.updateOrder(existing._id, (ord) => ({
        ...ord,
        allowResubmit: allow,
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [String(updated.assignedMemberId)], {
      type: 'MEMBER_ORDER_UPDATED',
      orderId: String(updated._id),
    });

    return res.json(updated);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to update resubmit permission: ' + err.message });
  }
});

// Per-order async mutex to serialize Mark as Sold confirmations and prevent duplicate rewards
const orderSaleLocks = new Map<string, Promise<void>>();
async function withOrderSaleLock<T>(orderKey: string, fn: () => Promise<T>): Promise<T> {
  const key = String(orderKey);
  const prev = orderSaleLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(resolve => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  orderSaleLocks.set(key, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (orderSaleLocks.get(key) === chained) {
      orderSaleLocks.delete(key);
    }
  }
}

// 8a. POST /api/member-orders/:id/mark-sold - Admin marks an accepted order as Sold & credits current Member Reward Rate ONCE (+ Message A)
router.post('/:id/mark-sold', requireDashboardRoles('admin'), requireMembersFinancials, async (req: AuthRequest, res: Response) => {
  const rawId = String(req.params.id || '').trim();
  const actorId = String(req.user?.id || 'admin_1');
  const actorName = String(req.user?.name || req.user?.email || 'Admin');
  const actorRole = getEffectiveRole(req.user);

  try {
    const outcome = await withOrderSaleLock(rawId, async () => {
      const existing: any = isDbConnected()
        ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
        : memberStore.getOrderById(rawId);

      if (!existing) {
        return { statusCode: 404, error: 'Order not found.' };
      }
      if (existing.isSold || existing.rewardGranted || existing.status === 'Completed') {
        return { statusCode: 409, error: 'This order has already been marked as sold and rewarded.' };
      }
      if (existing.status === 'Pending') {
        return { statusCode: 400, error: 'Pending orders cannot be marked as sold until accepted by a Member or Staff.' };
      }
      if (existing.status === 'Cancelled') {
        return { statusCode: 400, error: 'Cancelled orders cannot be marked as sold.' };
      }

      // Reward must go strictly to the actual Member or Staff user who accepted the order
      const assigneeId = String(existing.acceptedById || '').trim();
      if (!assigneeId) {
        return { statusCode: 400, error: 'Unassigned orders cannot be marked as sold.' };
      }

      const assigneeAccount = await findDashboardAccountById(assigneeId);
      if (!assigneeAccount || (assigneeAccount.role !== 'member' && assigneeAccount.role !== 'staff')) {
        return { statusCode: 400, error: 'Order is not assigned to a valid Member or Staff account.' };
      }

      const liveSettings = await getLiveMemberSettings();
      const rewardAmount = Number(liveSettings.rewardPerOrder);
      if (!Number.isFinite(rewardAmount) || rewardAmount < 0) {
        return { statusCode: 400, error: 'Invalid Member Reward Rate configured in settings.' };
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const rewardMonth = getMonthKey(now);
      const assigneeName = assigneeAccount.name || existing.acceptedByName || existing.assignedMemberName || 'Member';
      const assigneeEmail = assigneeAccount.email || existing.acceptedByEmail || existing.assignedMemberEmail || '';

      const activity = {
        action: 'ORDER_MARKED_SOLD',
        status: existing.status, // Preserve original Accepted status
        actorId,
        actorName,
        actorRole,
        note: `Marked as Sold by ${actorName}. Credited ${rewardAmount.toLocaleString()} IQD to ${assigneeName}.`,
        timestamp: nowIso,
      };

      return await withMemberFinanceLock(assigneeId, async () => {
        let updated: any = null;

        if (isDbConnected()) {
          const alreadyRewarded = await MemberReward.exists({ orderId: String(existing._id) });
          if (alreadyRewarded) {
            return { statusCode: 409, error: 'Reward has already been credited for this order.' };
          }

          updated = await MemberOrder.findOneAndUpdate(
            {
              _id: existing._id,
              status: { $in: ['Accepted', 'Submitted'] },
              isSold: { $ne: true },
              rewardGranted: { $ne: true },
            },
            {
              $set: {
                isSold: true,
                soldAt: now,
                soldById: actorId,
                soldByName: actorName,
                soldRewardAmount: rewardAmount,
                rewardAmount,
                rewardGranted: true,
                rewardMonth,
              },
              $push: { activityLog: activity },
            },
            { new: true }
          ).lean();

          if (!updated) {
            return { statusCode: 409, error: 'This order was already marked as sold. Duplicate reward prevented.' };
          }

          try {
            await MemberReward.create({
              orderId: String(updated._id),
              orderCode: updated.orderCode,
              memberId: assigneeId,
              memberName: assigneeName,
              memberEmail: assigneeEmail,
              amount: rewardAmount,
              currency: 'IQD',
              month: rewardMonth,
              approvedById: actorId,
              approvedByName: actorName,
              approvedAt: now,
            });
          } catch (rewardErr: any) {
            // Atomic rollback: if financial reward credit fails, revert order's sold flag immediately
            await MemberOrder.findByIdAndUpdate(existing._id, {
              $set: {
                isSold: false,
                soldAt: null,
                soldById: '',
                soldByName: '',
                soldRewardAmount: 0,
                rewardAmount: 0,
                rewardGranted: false,
                rewardMonth: '',
              },
            }).catch(() => {});

            if (rewardErr?.code === 11000) {
              return { statusCode: 409, error: 'Reward has already been credited for this order.' };
            }
            throw rewardErr;
          }
        } else {
          if (memberStore.hasRewardForOrder(existing._id)) {
            return { statusCode: 409, error: 'Reward has already been credited for this order.' };
          }

          const createdReward = memberStore.addRewardOnce({
            orderId: existing._id,
            orderCode: existing.orderCode,
            memberId: assigneeId,
            memberName: assigneeName,
            memberEmail: assigneeEmail,
            amount: rewardAmount,
            currency: 'IQD',
            month: rewardMonth,
            approvedById: actorId,
            approvedByName: actorName,
            approvedAt: nowIso,
          });

          if (!createdReward) {
            return { statusCode: 409, error: 'Reward has already been credited for this order.' };
          }

          updated = memberStore.updateOrder(existing._id, (ord: MemberOrderData) => {
            if (ord.isSold || ord.rewardGranted || ord.status === 'Completed' || ord.status === 'Cancelled' || ord.status === 'Pending') {
              throw new Error('ALREADY_SOLD');
            }
            return {
              ...ord,
              // Preserve original status (e.g. Accepted) and assignment history
              isSold: true,
              soldAt: nowIso,
              soldById: actorId,
              soldByName: actorName,
              soldRewardAmount: rewardAmount,
              rewardAmount,
              rewardGranted: true,
              rewardMonth,
              activityLog: [...(ord.activityLog || []), activity],
            };
          });

          if (!updated) {
            return { statusCode: 409, error: 'Order could not be marked as sold in its current state.' };
          }
        }

        const [allRewards, allTransactions] = await Promise.all([
          fetchAllRewards(),
          fetchAllTransactions(),
        ]);
        const updatedFinance = computeMemberFinancialSummary(assigneeId, allRewards, allTransactions);

        return {
          statusCode: 200,
          updated,
          assigneeId,
          assigneeName,
          assigneePhone: assigneeAccount.phone || '',
          rewardAmount,
          nowIso,
          updatedFinance,
        };
      });
    });

    if ('error' in outcome && outcome.error) {
      return res.status(outcome.statusCode).json({ message: outcome.error });
    }

    const { updated, assigneeId, assigneeName, assigneePhone, rewardAmount, nowIso, updatedFinance } = outcome as any;

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [assigneeId], {
      type: 'MEMBER_ORDER_UPDATED',
      orderId: String(updated._id),
      order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status, isSold: true },
    });
    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [assigneeId], {
      type: 'MEMBER_FINANCE_UPDATED',
      memberId: assigneeId,
    });

    // MESSAGE A — Automatic Commission WhatsApp notification (non-blocking; failure never rolls back sale or reward)
    let whatsappNotification: MemberFinancialWhatsAppResult | undefined;
    try {
      whatsappNotification = await notifyMemberCommissionCredited({
        transactionId: `COM-${updated.orderCode || String(updated._id)}`,
        orderNumber: updated.orderCode,
        memberId: assigneeId,
        memberName: assigneeName,
        memberPhone: assigneePhone,
        amount: rewardAmount,
        currency: 'IQD',
        newBalance: updatedFinance.availableBalance,
        date: nowIso,
        triggeredBy: actorName,
      });
    } catch (waErr) {
      console.error('[MemberFinanceWhatsApp] Non-blocking mark-sold notification error:', waErr);
    }

    return res.json({
      ...updated,
      financialSummary: updatedFinance,
      ...(whatsappNotification ? { whatsappNotification } : {}),
    });
  } catch (err: any) {
    if (err?.message === 'ALREADY_SOLD') {
      return res.status(409).json({ message: 'This order has already been marked as sold and rewarded.' });
    }
    return res.status(500).json({ message: 'Failed to mark order as sold: ' + err.message });
  }
});

// 8. POST /api/member-orders/:id/complete - Admin confirms sale & credits commission ONCE (+ triggers Message A WhatsApp)
router.post('/:id/complete', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const actorRole = getEffectiveRole(req.user);
    const now = new Date();
    const nowIso = now.toISOString();
    const rewardMonth = getMonthKey(now);
    const liveSettings = await getLiveMemberSettings();
    const rewardAmount = liveSettings.rewardPerOrder;

    const activity = {
      action: 'ORDER_COMPLETED',
      status: 'Completed',
      actorId,
      actorName,
      actorRole,
      note: `Sale approved by ${actorName}. Commission: ${rewardAmount.toLocaleString()} IQD for ${rewardMonth}.`,
      timestamp: nowIso,
    };

    let updated: any = null;
    let rewardCreated = false;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.status === 'Completed' || existing.isSold || existing.rewardGranted) {
        return res.status(409).json({ message: 'This order is already completed and rewarded.' });
      }
      if (existing.status !== 'Submitted') {
        return res.status(400).json({ message: 'Only Submitted orders can be marked as Done.' });
      }

      // Atomic transition: only succeeds if status is still Submitted and rewardGranted is not true
      updated = await MemberOrder.findOneAndUpdate(
        {
          _id: existing._id,
          status: 'Submitted',
          rewardGranted: { $ne: true },
        },
        {
          $set: {
            status: 'Completed',
            completedAt: now,
            reviewedById: actorId,
            reviewedByName: actorName,
            reviewedAt: now,
            rewardAmount,
            rewardGranted: true,
            rewardMonth,
          },
          $push: { activityLog: activity },
        },
        { new: true }
      ).lean();

      if (!updated) {
        return res.status(409).json({ message: 'Order was already completed. Duplicate reward prevented.' });
      }

      const memberId = String(updated.acceptedById || updated.assignedMemberId);
      const memberName = updated.acceptedByName || updated.assignedMemberName;
      const memberEmail = updated.acceptedByEmail || updated.assignedMemberEmail;

      try {
        await MemberReward.create({
          orderId: String(updated._id),
          orderCode: updated.orderCode,
          memberId,
          memberName,
          memberEmail,
          amount: rewardAmount,
          currency: 'IQD',
          month: rewardMonth,
          approvedById: actorId,
          approvedByName: actorName,
          approvedAt: now,
        });
        rewardCreated = true;
      } catch (dupErr: any) {
        // Unique index on orderId prevents duplicate reward even under concurrency
        if (dupErr?.code !== 11000) throw dupErr;
      }
    } else {
      const existing = memberStore.getOrderById(rawId);
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.status === 'Completed' || existing.isSold || existing.rewardGranted || memberStore.hasRewardForOrder(existing._id)) {
        return res.status(409).json({ message: 'This order is already completed and rewarded.' });
      }
      if (existing.status !== 'Submitted') {
        return res.status(400).json({ message: 'Only Submitted orders can be marked as Done.' });
      }

      updated = memberStore.updateOrder(existing._id, (ord) => {
        if (ord.status !== 'Submitted' || ord.rewardGranted) {
          throw new Error('ALREADY_REWARDED');
        }
        return {
          ...ord,
          status: 'Completed',
          completedAt: nowIso,
          reviewedById: actorId,
          reviewedByName: actorName,
          reviewedAt: nowIso,
          rewardAmount,
          rewardGranted: true,
          rewardMonth,
          activityLog: [...(ord.activityLog || []), activity],
        };
      });

      if (updated) {
        const memberId = String(updated.acceptedById || updated.assignedMemberId);
        const createdReward = memberStore.addRewardOnce({
          orderId: updated._id,
          orderCode: updated.orderCode,
          memberId,
          memberName: updated.acceptedByName || updated.assignedMemberName,
          memberEmail: updated.acceptedByEmail || updated.assignedMemberEmail,
          amount: rewardAmount,
          currency: 'IQD',
          month: rewardMonth,
          approvedById: actorId,
          approvedByName: actorName,
          approvedAt: nowIso,
        });
        rewardCreated = Boolean(createdReward);
      }
    }

    const creditedUserId = String(updated.acceptedById || updated.assignedMemberId || '');
    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [creditedUserId], {
      type: 'MEMBER_ORDER_COMPLETED',
      orderId: String(updated._id),
      order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status },
    });
    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [creditedUserId], {
      type: 'MEMBER_FINANCE_UPDATED',
      memberId: creditedUserId,
    });

    // MESSAGE A — Commission Added After Successful Sale (ONLY when commission was newly credited)
    let whatsappNotification: MemberFinancialWhatsAppResult | undefined;
    if (rewardCreated && creditedUserId) {
      try {
        const [creditedAccount, allRewards, allTransactions] = await Promise.all([
          findDashboardAccountById(creditedUserId),
          fetchAllRewards(),
          fetchAllTransactions(),
        ]);
        const updatedFinance = computeMemberFinancialSummary(creditedUserId, allRewards, allTransactions);
        whatsappNotification = await notifyMemberCommissionCredited({
          transactionId: `COM-${updated.orderCode || String(updated._id)}`,
          orderNumber: updated.orderCode,
          memberId: creditedUserId,
          memberName: creditedAccount?.name || updated.acceptedByName || updated.assignedMemberName || 'Member',
          memberPhone: creditedAccount?.phone || '',
          amount: rewardAmount,
          currency: 'IQD',
          newBalance: updatedFinance.availableBalance,
          date: nowIso,
          triggeredBy: actorName,
        });
      } catch (waErr) {
        console.error('[MemberFinanceWhatsApp] Non-blocking commission notification error:', waErr);
      }
    }

    return res.json({
      ...updated,
      ...(whatsappNotification ? { whatsappNotification } : {}),
    });
  } catch (err: any) {
    if (err?.message === 'ALREADY_REWARDED') {
      return res.status(409).json({ message: 'This order is already completed and rewarded.' });
    }
    return res.status(500).json({ message: 'Failed to complete order: ' + err.message });
  }
});

// 9. POST /api/member-orders/:id/cancel - Admin/Staff cancels order (0 reward)
router.post('/:id/cancel', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const reason = String(req.body?.reason || '').trim();
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const actorRole = getEffectiveRole(req.user);
    const now = new Date();
    const nowIso = now.toISOString();

    const activity = {
      action: 'ORDER_CANCELLED',
      status: 'Cancelled',
      actorId,
      actorName,
      actorRole,
      note: reason ? `Cancelled by ${actorName}: ${reason}` : `Cancelled by ${actorName}`,
      timestamp: nowIso,
    };

    let updated: any = null;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.status === 'Completed') {
        return res.status(409).json({ message: 'Completed orders cannot be cancelled.' });
      }
      if (existing.status === 'Cancelled') {
        return res.status(409).json({ message: 'This order is already cancelled.' });
      }

      updated = await MemberOrder.findOneAndUpdate(
        { _id: existing._id, status: { $nin: ['Completed', 'Cancelled'] } },
        {
          $set: {
            status: 'Cancelled',
            cancelledAt: now,
            cancellationReason: reason,
            reviewedById: actorId,
            reviewedByName: actorName,
            reviewedAt: now,
            rewardAmount: 0,
            rewardGranted: false,
          },
          $push: { activityLog: activity },
        },
        { new: true }
      ).lean();

      if (!updated) {
        return res.status(409).json({ message: 'Order cannot be cancelled in its current status.' });
      }
    } else {
      const existing = memberStore.getOrderById(rawId);
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.status === 'Completed') {
        return res.status(409).json({ message: 'Completed orders cannot be cancelled.' });
      }
      if (existing.status === 'Cancelled') {
        return res.status(409).json({ message: 'This order is already cancelled.' });
      }

      updated = memberStore.updateOrder(existing._id, (ord) => ({
        ...ord,
        status: 'Cancelled',
        cancelledAt: nowIso,
        cancellationReason: reason,
        reviewedById: actorId,
        reviewedByName: actorName,
        reviewedAt: nowIso,
        rewardAmount: 0,
        rewardGranted: false,
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [String(updated.assignedMemberId)], {
      type: 'MEMBER_ORDER_CANCELLED',
      orderId: String(updated._id),
      order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status },
    });

    return res.json(updated);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to cancel order: ' + err.message });
  }
});

// 10. DELETE /api/member-orders/:id - Admin & Staff only (Members get 403; Staff cannot delete Completed/rewarded orders)
router.delete('/:id', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const actorRole = getEffectiveRole(req.user);
    const rawId = String(req.params.id || '').trim();
    let deleted: any = null;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      if (actorRole === 'staff' && (existing.status === 'Completed' || existing.rewardGranted)) {
        return res.status(403).json({ message: 'Staff cannot delete completed orders with credited financial rewards.' });
      }
      await MemberOrder.findByIdAndDelete(existing._id);
      await MemberReward.deleteMany({ orderId: String(existing._id) });
      deleted = existing;
    } else {
      const existing = memberStore.getOrderById(rawId);
      if (!existing) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      if (actorRole === 'staff' && (existing.status === 'Completed' || existing.rewardGranted)) {
        return res.status(403).json({ message: 'Staff cannot delete completed orders with credited financial rewards.' });
      }
      deleted = memberStore.deleteOrder(rawId);
      if (!deleted) {
        return res.status(404).json({ message: 'Order not found.' });
      }
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff', 'member'], [], {
      type: 'MEMBER_ORDER_UPDATED',
      orderId: String(deleted._id),
      order: { _id: deleted._id, orderCode: deleted.orderCode, status: deleted.status },
    });

    return res.json({ message: `Order ${deleted.orderCode} deleted successfully.` });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to delete order: ' + err.message });
  }
});

export default router;
