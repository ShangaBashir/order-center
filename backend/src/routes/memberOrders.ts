import express, { Router, Response } from 'express';
import fs from 'fs';
import crypto from 'crypto';
import mongoose from 'mongoose';
import MemberOrder from '../models/MemberOrder';
import MemberReward from '../models/MemberReward';
import MemberSettings from '../models/MemberSettings';
import MemberTransaction from '../models/MemberTransaction';
import { AuthRequest, authMiddleware, requireAdminOrPermission, requireDashboardRoles, getEffectiveRole } from '../middleware/auth';
import { isFeatureOn, sendFeatureDisabled } from '../utils/featureFlags';
import { hasAnyPermission, normalizeAdminStaffPermissions } from '../constants/adminStaffPermissions';

// Switch: Admin -> Settings -> Website sections -> membersFinancials (gifts, cash payments, deductions, Mark as Sold)
const requireMembersFinancials = async (_req: any, res: any, next: any) => {
  if (!(await isFeatureOn('membersFinancials'))) return sendFeatureDisabled(res, 'membersFinancials');
  next();
};

// STRICT Reminder Permission: Main Admin OR Administrative Staff ('admin_staff') with explicit 'members.sendReminders' permission.
// Procurement Members ('member'), Procurement Staff ('staff'), unauthorized admin_staff, and customers are ALWAYS denied (403).
const requireMemberReminderAccess = async (req: AuthRequest, res: Response, next: any) => {
  if (!(await isFeatureOn('membersPortal'))) return sendFeatureDisabled(res, 'membersPortal');
  return requireAdminOrPermission('members.sendReminders')(req, res, next);
};

// Read-only Member Orders access for Main Admin, Procurement Staff/Members (existing), OR Administrative Staff with 'members.sendReminders'.
const requireMemberOrdersReadAccess = (req: AuthRequest, res: Response, next: any) => {
  authMiddleware(req, res, async () => {
    try {
      if (!(await isFeatureOn('membersPortal'))) return sendFeatureDisabled(res, 'membersPortal');
      const role = getEffectiveRole(req.user);
      if (role === 'admin' || role === 'staff' || role === 'member') {
        return requireDashboardRoles('admin', 'staff', 'member')(req, res, next);
      }
      if (role === 'admin_staff') {
        const livePerms = normalizeAdminStaffPermissions(req.user?.permissions);
        if (hasAnyPermission(livePerms, ['members.sendReminders'])) {
          return next();
        }
        return res.status(403).json({
          message: 'You do not have permission to view Member Orders. Contact the Main Admin to grant "Send Member Order Reminders".',
        });
      }
      return res.status(403).json({ message: 'Access denied.' });
    } catch {
      return res.status(500).json({ message: 'Authorization verification failed' });
    }
  });
};
import { memberStore, MemberOrderData, MemberOrderVoiceInstruction, MemberSettingsData, MemberTransactionData } from '../memberStore';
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
  notifyAssignedMemberOnVoiceInstructionsUpdated,
  notifyMemberOnTaskReassigned,
  notifyAdminOnTaskResponseSubmitted,
  notifyAdminOnTaskResponseUpdated,
  getRecentMemberActivityNotificationLogs,
  buildMemberTaskReminderMessage,
  formatElapsedTime,
  formatMemberWhatsAppPhone,
  getOrderNotificationHistory,
  retryMemberOrderNotification,
  sendManualMemberTaskReminder,
  MemberOrderWhatsAppSummary,
} from '../services/memberOrderNotificationService';
import {
  notifyMemberCommissionCredited,
  notifyMemberGiftAdded,
  notifyMemberManualDeduction,
  notifyMemberFullBalancePaid,
  MemberFinancialWhatsAppResult,
} from '../services/memberFinancialNotificationService';
import { enqueueWhatsAppJob } from '../services/whatsappQueue';

import {
  ALLOWED_VOICE_MIME_TYPES,
  buildSafeVoiceFilename,
  deleteVoiceFileSafe,
  MAX_VOICE_DURATION_SECONDS,
  MAX_VOICE_FILE_SIZE_MB,
  MAX_VOICE_SIZE_BYTES,
  normalizeVoiceMimeType,
  resolveVoiceFilePath,
  writeVoiceBuffer,
} from '../utils/voiceStorage';

const rawAudioParser = express.raw({
  type: (req) => {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    return (
      ct.startsWith('audio/') ||
      ct.startsWith('video/webm') ||
      ct.startsWith('video/mp4') ||
      ct.startsWith('application/octet-stream')
    );
  },
  limit: `${MAX_VOICE_FILE_SIZE_MB + 2}mb`,
});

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
      reminderCooldownMinutes: normalizeCooldownMinutes(doc.reminderCooldownMinutes),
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
    if (patch.reminderCooldownMinutes !== undefined) updateDoc.reminderCooldownMinutes = normalizeCooldownMinutes(patch.reminderCooldownMinutes);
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
  if (role === 'admin_staff') {
    // Administrative Staff (e.g. with members.sendReminders) sees operational order fields only:
    // no customer contact info, no complete editHistory, and no internal reward/commission amounts.
    const {
      editHistory: _hiddenHistory,
      contactName: _cn,
      contactPhone: _cp,
      socialMediaLink: _sm,
      rewardAmount: _ra,
      soldRewardAmount: _sra,
      ...adminStaffSafe
    } = plain;
    return adminStaffSafe;
  }
  // Members must not see internal administrative, complete editHistory, or customer contact fields
  const {
    createdById,
    createdByName,
    createdByRole,
    reviewedById,
    reviewedByName,
    responseReviewedById,
    responseReviewedByName,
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

function buildDirectMemberOrderTaskUrl(req: AuthRequest, orderIdOrCode: string): string {
  const envBase = String(process.env.FRONTEND_URL || process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  const originHeader = String(req.get('origin') || '').trim().replace(/\/+$/, '');
  const base = envBase || originHeader || 'https://ordercenteriq.com';
  return `${base}/admin/members/orders/${encodeURIComponent(orderIdOrCode)}`;
}

function isOrderEligibleForReminder(order: any): boolean {
  if (!order) return false;
  const hasOwner = Boolean(order.acceptedById || order.assignedMemberId);
  if (!hasOwner) return false;
  if (order.submittedForm) return false;
  if (order.isSold || order.rewardGranted) return false;
  const status = String(order.status || '');
  return status === 'Pending' || status === 'Accepted';
}

function normalizeCooldownMinutes(raw: any): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(1440, Math.round(n));
}

async function loadOrderByIdOrCode(rawId: string): Promise<any> {
  return isDbConnected()
    ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
    : memberStore.getOrderById(rawId);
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

      // MESSAGE B — Gift / Bonus WhatsApp notification (queued in background, idempotent by transactionId)
      const giftTxId = String(result.transaction?.transactionId || result.transaction?._id || '');
      const giftQueued = enqueueWhatsAppJob({
        key: `mfin_gift_${giftTxId}_${memberId}`,
        label: `member-gift:${memberId}:${giftTxId}`,
        run: () =>
          notifyMemberGiftAdded({
            transactionId: giftTxId,
            memberId,
            memberName: member.name,
            memberPhone: member.phone,
            amount,
            currency,
            reason: note,
            newBalance: result.financialSummary.availableBalance,
            date: result.transaction?.createdAt,
            triggeredBy: adminName,
          }),
      });
      whatsappNotification = {
        triggered: true,
        messageType: 'GIFT',
        status: giftQueued.duplicate ? 'duplicate' : 'queued',
        eventKey: `mfin_gift_${giftTxId}`,
      } as any;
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

      // MESSAGE E — Full Balance Payment ONLY (queued in background; MESSAGE C intentionally REMOVED)
      if (mode === 'full') {
        const payTxId = String(result.transaction?.transactionId || result.transaction?._id || '');
        const payQueued = enqueueWhatsAppJob({
          key: `mfin_full_${payTxId}_${memberId}`,
          label: `member-full-payment:${memberId}:${payTxId}`,
          run: () =>
            notifyMemberFullBalancePaid({
              transactionId: payTxId,
              memberId,
              memberName: member.name,
              memberPhone: member.phone,
              amount: paidAmount,
              currency,
              date: result.transaction?.createdAt,
              triggeredBy: adminName,
            }),
        });
        whatsappNotification = {
          triggered: true,
          messageType: 'FULL_PAYMENT',
          status: payQueued.duplicate ? 'duplicate' : 'queued',
          eventKey: `mfin_full_${payTxId}`,
        } as any;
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

      // MESSAGE D — Manual Balance Deduction WhatsApp notification (queued in background; NEVER sent for cash payments)
      const dedTxId = String(result.transaction?.transactionId || result.transaction?._id || '');
      const dedQueued = enqueueWhatsAppJob({
        key: `mfin_ded_${dedTxId}_${memberId}`,
        label: `member-deduction:${memberId}:${dedTxId}`,
        run: () =>
          notifyMemberManualDeduction({
            transactionId: dedTxId,
            memberId,
            memberName: member.name,
            memberPhone: member.phone,
            amount,
            currency,
            reason: note,
            newBalance: Number(result.financialSummary?.availableBalance ?? 0),
            date: result.transaction?.createdAt,
            triggeredBy: adminName,
          }),
      });
      whatsappNotification = {
        triggered: true,
        messageType: 'DEDUCTION',
        status: dedQueued.duplicate ? 'duplicate' : 'queued',
        eventKey: `mfin_ded_${dedTxId}`,
      } as any;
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

// 2b. GET /api/member-orders/voice-config - Voice recording/upload limits (Admin, Staff, Member)
router.get('/voice-config', requireDashboardRoles('admin', 'staff', 'member'), (_req: AuthRequest, res: Response) => {
  return res.json({
    maxDurationSeconds: MAX_VOICE_DURATION_SECONDS,
    maxSizeMb: MAX_VOICE_FILE_SIZE_MB,
    maxSizeBytes: MAX_VOICE_SIZE_BYTES,
    allowedMimeTypes: ALLOWED_VOICE_MIME_TYPES,
  });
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
      reminderCooldownMinutes: normalizeCooldownMinutes(settings.reminderCooldownMinutes),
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

// 2j. PUT /api/member-orders/settings/reminder-cooldown - Configure per-task reminder cooldown (Admin ONLY)
router.put('/settings/reminder-cooldown', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const minutes = Number(req.body?.reminderCooldownMinutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
      return res.status(400).json({ message: 'Reminder cooldown must be between 1 and 1440 minutes.' });
    }
    const cleanMinutes = Math.round(minutes);
    const updated = await persistMemberSettings({
      reminderCooldownMinutes: cleanMinutes,
      updatedBy: String(req.user?.name || req.user?.email || 'Admin'),
    });
    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [], {
      type: 'MEMBER_SETTINGS_UPDATED',
    });
    return res.json({
      reminderCooldownMinutes: normalizeCooldownMinutes(updated.reminderCooldownMinutes),
      message: `Reminder cooldown updated to ${cleanMinutes} minute${cleanMinutes === 1 ? '' : 's'}.`,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to update reminder cooldown: ' + err.message });
  }
});

// 3. GET /api/member-orders - List Member Orders (RBAC scoped; read-only allowed for authorized admin_staff)
router.get('/', requireMemberOrdersReadAccess, async (req: AuthRequest, res: Response) => {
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

    return res.json(
    role === 'member'
      ? [...scoped]
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
          .map(o => sanitizeOrderForRole(o, role))
      : scoped.map(o => sanitizeOrderForRole(o, role))
  );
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
      const queuedCount = eligibleWaMembers.length;
      if (queuedCount > 0) {
        enqueueWhatsAppJob({
          key: `mon_create_${String(created._id || created.orderCode)}`,
          label: `new-member-order:${created.orderCode}`,
          run: () =>
            notifyActiveMembersOnNewOrder({
              order: created,
              members: eligibleWaMembers,
              memberOrderUrl: `${waOrigin}/admin/members/orders`,
              triggeredBy: actorName,
            }),
        });
      }
      whatsappNotification = {
        triggered: queuedCount > 0,
        status: queuedCount > 0 ? 'queued' : 'skipped',
        totalEligible: queuedCount,
        sentCount: 0,
        failedCount: 0,
        skippedCount: 0,
      } as any;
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
      order: {
        _id: updated._id,
        orderCode: updated.orderCode,
        status: updated.status,
        acceptedById: updated.acceptedById,
        acceptedByName: updated.acceptedByName,
      },
    });

    // Member Order Acceptance WhatsApp notifications are intentionally disabled.
    // Acceptance still saves status, accepting Member, timestamp, SSE sync, and internal activityLog.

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

    // Notify previous and newly assigned members on actual reassignment (non-blocking)
    if (currentOwnerId !== (targetAccount?.id || '')) {
      const prevAcc = currentOwnerId ? await findDashboardAccountById(currentOwnerId) : null;
      const newAcc = targetAccount?.id ? await findDashboardAccountById(targetAccount.id) : null;
      notifyMemberOnTaskReassigned({
        orderId: String(updated._id),
        orderCode: String(updated.orderCode),
        productName: String(updated.productName || ''),
        adminId: actorId,
        adminName: actorName,
        reassignedAt: now,
        taskUrl: buildDirectMemberOrderTaskUrl(req, String(updated._id)),
        previousMember: currentOwnerId
          ? { id: currentOwnerId, name: currentOwnerName || prevAcc?.name || 'Member', phone: prevAcc?.phone || '' }
          : null,
        newMember: targetAccount
          ? { id: targetAccount.id, name: targetAccount.name, phone: newAcc?.phone || '' }
          : null,
      }).catch((e) => console.error('Reassignment notification error:', e));
    }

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

      const wasAlreadySubmitted = Boolean(existing.submittedForm || existing.responseSubmittedAt || existing.submittedAt);
      const nextReviewState = wasAlreadySubmitted ? 'updated' : 'submitted';
      const firstSubmittedAtDate = existing.responseSubmittedAt
        ? new Date(existing.responseSubmittedAt)
        : existing.submittedAt
          ? new Date(existing.submittedAt)
          : new Date(now);

      updated = await MemberOrder.findOneAndUpdate(
        { _id: existing._id },
        {
          $set: {
            submittedForm,
            submittedAt: new Date(now),
            status: 'Submitted',
            allowResubmit: false,
            responseReviewState: nextReviewState,
            responseSubmittedAt: firstSubmittedAtDate,
            ...(wasAlreadySubmitted
              ? {
                  responseUpdatedAt: new Date(now),
                  submissionUpdatedFlag: true,
                  submissionUpdatedAt: new Date(now),
                }
              : {}),
            responseReviewedAt: null,
            responseReviewedById: '',
            responseReviewedByName: '',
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

      const wasAlreadySubmitted = Boolean(existing.submittedForm || existing.responseSubmittedAt || existing.submittedAt);
      const nextReviewState = wasAlreadySubmitted ? 'updated' : 'submitted';
      const firstSubmittedAtIso = existing.responseSubmittedAt || existing.submittedAt || now;

      updated = memberStore.updateOrder(existing._id, (ord) => ({
        ...ord,
        submittedForm,
        submittedAt: now,
        status: 'Submitted',
        allowResubmit: false,
        responseReviewState: nextReviewState,
        responseSubmittedAt: firstSubmittedAtIso,
        ...(wasAlreadySubmitted
          ? {
              responseUpdatedAt: now,
              submissionUpdatedFlag: true,
              submissionUpdatedAt: now,
            }
          : {}),
        responseReviewedAt: null,
        responseReviewedById: '',
        responseReviewedByName: '',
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
        (existing.status === 'Pending' || existing.status === 'Accepted' || existing.status === 'Submitted') &&
        !isFinalized;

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

    // Queue WhatsApp notification to assigned/accepting member in background so edit responds immediately
    let notificationResult: any = null;
    if (result.shouldNotifyMember && assignedId) {
      const updatedAtIso = String(updatedOrder.lastEditedAt || new Date().toISOString());
      const prevVals = result.editEntry?.previousValues || {};
      const nextVals = result.editEntry?.updatedValues || {};
      const orderMongoId = String(updatedOrder._id);
      const orderCodeVal = String(updatedOrder.orderCode);
      const modFields = [...result.modifiedFields];
      const editVer = result.editVersion!;
      const taskUrlVal = buildDirectMemberOrderTaskUrl(req, orderMongoId);
      const recipientFallbackName = updatedOrder.acceptedByName || updatedOrder.assignedMemberName || 'Member';
      const productNameVal = String(updatedOrder.productName || '');
      const productLinkVal = String(updatedOrder.link || '');

      const q = enqueueWhatsAppJob({
        key: `mreq_${orderMongoId}_${assignedId}_v${editVer}`,
        label: `order-request-updated:${orderCodeVal}:v${editVer}`,
        run: async () => {
          const assignedAcc = await findDashboardAccountById(assignedId);
          const sentRes = await notifyAssignedMemberOnOrderRequestUpdated({
            orderId: orderMongoId,
            orderCode: orderCodeVal,
            editVersion: editVer,
            memberId: assignedId,
            memberName: recipientFallbackName !== 'Member' ? recipientFallbackName : assignedAcc?.name || 'Member',
            memberPhone: assignedAcc?.phone || '',
            adminId: actorId,
            adminName: actorName,
            productName: productNameVal,
            productLink: productLinkVal,
            modifiedFields: modFields,
            previousValues: prevVals,
            updatedValues: nextVals,
            updatedAt: updatedAtIso,
            memberOrderUrl: taskUrlVal,
          });
          const notifActivity = {
            action: sentRes.sent
              ? 'ORDER_UPDATE_NOTIFIED'
              : sentRes.duplicate
                ? 'ORDER_UPDATE_NOTIFICATION_DEDUPED'
                : 'ORDER_UPDATE_NOTIFICATION_FAILED',
            status: updatedOrder.status,
            actorId,
            actorName,
            actorRole,
            note: sentRes.sent
              ? `WhatsApp update notification sent to ${recipientFallbackName} (${modFields.join(', ')})`
              : sentRes.error || 'Update notification could not be delivered.',
            timestamp: new Date().toISOString(),
          };
          if (isDbConnected()) {
            await MemberOrder.updateOne({ _id: updatedOrder._id }, { $push: { activityLog: notifActivity } });
          } else {
            memberStore.updateOrder(updatedOrder._id, (ord: MemberOrderData) => ({
              ...ord,
              activityLog: [...(ord.activityLog || []), notifActivity],
            }));
          }
        },
      });
      notificationResult = {
        triggered: true,
        sent: false,
        duplicate: q.duplicate,
        status: q.duplicate ? 'queued' : 'queued',
        channel: 'none',
        messagePreview: '',
      };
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
        ...(flagForAdminReview
          ? {
              submissionUpdatedFlag: true,
              submissionUpdatedAt: nowIso,
              responseReviewState: 'updated',
              responseUpdatedAt: nowIso,
              responseReviewedAt: null,
              responseReviewedById: '',
              responseReviewedByName: '',
            }
          : {}),
      };

      let updated: any;
      if (isDbConnected()) {
        updated = await MemberOrder.findOneAndUpdate(
          { _id: existing._id },
          {
            $set: {
              ...patch,
              lastEditedAt: new Date(nowIso),
              ...(flagForAdminReview
                ? {
                    submissionUpdatedAt: new Date(nowIso),
                    responseUpdatedAt: new Date(nowIso),
                    responseReviewedAt: null,
                  }
                : {}),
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

    // Notify Main Admin via WhatsApp in background when a member/staff updates their submission (respects admin toggle)
    let notificationResult: any = null;
    if (result.notifyAdmin) {
      const updOrderId = String(updatedOrder._id);
      const updOrderCode = String(updatedOrder.orderCode);
      const updVer = result.editVersion!;
      const updEmail = String(req.user?.email || '');
      const updFields = [...result.modifiedFields];
      const updPrev = result.previousValues;
      const updNext = result.updatedValues;
      const updAt = result.updatedAt || new Date().toISOString();
      const updTaskUrl = buildPublicMemberOrderUrl(req, updOrderCode);

      const q = enqueueWhatsAppJob({
        key: `mact_upd_${updOrderId}_${actorId}_v${updVer}`,
        label: `task-response-updated:${updOrderCode}:v${updVer}`,
        run: async () => {
          const s = await getLiveMemberSettings();
          if (s.notifyOnTaskResponseUpdated !== false) {
            await notifyAdminOnTaskResponseUpdated({
              orderId: updOrderId,
              orderCode: updOrderCode,
              editVersion: updVer,
              employeeId: actorId,
              employeeName: actorName,
              employeeEmail: updEmail,
              modifiedFields: updFields,
              previousValues: updPrev,
              updatedValues: updNext,
              updatedAt: updAt,
              taskUrl: updTaskUrl,
            });
          }
        },
      });
      notificationResult = {
        triggered: true,
        sent: false,
        duplicate: q.duplicate,
        status: 'queued',
      };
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

    // MESSAGE A — Automatic Commission WhatsApp notification (queued in background; failure never rolls back sale or reward)
    const saleTxId = `COM-${updated.orderCode || String(updated._id)}`;
    const saleQueued = enqueueWhatsAppJob({
      key: `mfin_com_${saleTxId}_${assigneeId}`,
      label: `commission-sold:${updated.orderCode}`,
      run: () =>
        notifyMemberCommissionCredited({
          transactionId: saleTxId,
          orderNumber: updated.orderCode,
          memberId: assigneeId,
          memberName: assigneeName,
          memberPhone: assigneePhone,
          amount: rewardAmount,
          currency: 'IQD',
          newBalance: updatedFinance.availableBalance,
          date: nowIso,
          triggeredBy: actorName,
        }),
    });
    const whatsappNotification: any = {
      triggered: true,
      messageType: 'COMMISSION',
      status: saleQueued.duplicate ? 'duplicate' : 'queued',
      eventKey: `mfin_com_${saleTxId}`,
    };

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
      const compTxId = `COM-${updated.orderCode || String(updated._id)}`;
      const compQueued = enqueueWhatsAppJob({
        key: `mfin_com_${compTxId}_${creditedUserId}`,
        label: `commission-complete:${updated.orderCode}`,
        run: async () => {
          const [creditedAccount, allRewards, allTransactions] = await Promise.all([
            findDashboardAccountById(creditedUserId),
            fetchAllRewards(),
            fetchAllTransactions(),
          ]);
          const updatedFinance = computeMemberFinancialSummary(creditedUserId, allRewards, allTransactions);
          await notifyMemberCommissionCredited({
            transactionId: compTxId,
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
        },
      });
      whatsappNotification = {
        triggered: true,
        messageType: 'COMMISSION',
        status: compQueued.duplicate ? 'duplicate' : 'queued',
        eventKey: `mfin_com_${compTxId}`,
      } as any;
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

// GET /api/member-orders/:id/reminders - Reminder eligibility, preview, cooldown, and notification history
// STRICT: Main Admin OR Administrative Staff ('admin_staff') with explicit 'members.sendReminders' permission ONLY.
router.get('/:id/reminders', requireMemberReminderAccess, async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Order Center Admin');
    const actorRole = getEffectiveRole(req.user);
    const order: any = await loadOrderByIdOrCode(rawId);
    if (!order) {
      return res.status(404).json({ message: 'Member order not found.' });
    }

    const settings = await getLiveMemberSettings();
    const cooldownMinutes = normalizeCooldownMinutes(settings.reminderCooldownMinutes);
    const ownerId = String(order.acceptedById || order.assignedMemberId || '');
    const ownerAcc = ownerId ? await findDashboardAccountById(ownerId) : null;
    const ownerRole = String(ownerAcc?.role || '').toLowerCase();
    const validRecipientRole = ownerRole === 'member' || ownerRole === 'staff';
    const isSelf = Boolean(ownerId && actorId && ownerId === actorId);
    const eligible = isOrderEligibleForReminder(order) && Boolean(ownerAcc) && validRecipientRole && !isSelf;

    const memberName = String(order.acceptedByName || order.assignedMemberName || ownerAcc?.name || 'Member');
    const rawPhone = String(ownerAcc?.phone || '');
    const phoneCheck = formatMemberWhatsAppPhone(rawPhone);
    const assignedAt = order.acceptedAt || order.createdAt;
    const elapsedTime = formatElapsedTime(assignedAt);
    const taskUrl = buildDirectMemberOrderTaskUrl(req, String(order._id));

    const messagePreview = buildMemberTaskReminderMessage({
      companyName: 'Order Center',
      memberName,
      orderCode: String(order.orderCode),
      productName: String(order.productName || ''),
      specifications: String(order.specifications || ''),
      quantity: Number(order.quantity || 1),
      productLink: String(order.link || ''),
      currentStatus: String(order.status || 'Pending'),
      senderName: actorName,
      taskUrl,
      assignedAt,
      elapsedTime,
      instructions: String(order.note || ''),
    });

    const allHistory = await getOrderNotificationHistory(String(order._id), String(order.orderCode));
    const history =
      actorRole === 'admin'
        ? allHistory
        : allHistory.filter((l) => (l.notificationType || '') === 'task_reminder');
    const reminderLogs = allHistory.filter((l) => (l.notificationType || '') === 'task_reminder');
    const sentReminders = reminderLogs.filter((l) => l.status === 'sent' || l.status === 'delivered');
    const lastReminder = sentReminders[0] || reminderLogs[0] || null;

    let cooldownRemainingSeconds = 0;
    if (sentReminders.length > 0) {
      const lastSentMs = new Date(sentReminders[0].sentAt || sentReminders[0].createdAt || 0).getTime();
      if (Number.isFinite(lastSentMs) && lastSentMs > 0) {
        const expiresAtMs = lastSentMs + cooldownMinutes * 60 * 1000;
        cooldownRemainingSeconds = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000));
      }
    }

    return res.json({
      orderId: String(order._id),
      orderCode: String(order.orderCode),
      eligible,
      member: {
        id: ownerId,
        name: memberName,
        phone: rawPhone,
        phoneValid: phoneCheck.ok,
        phoneError: phoneCheck.ok ? '' : phoneCheck.message,
      },
      productName: String(order.productName || ''),
      quantity: Number(order.quantity || 1),
      currentStatus: String(order.status || 'Pending'),
      assignedAt,
      elapsedTime,
      taskUrl,
      messagePreview,
      cooldownMinutes,
      cooldownRemainingSeconds,
      canSendNow: eligible && cooldownRemainingSeconds === 0 && phoneCheck.ok,
      totalRemindersSent: sentReminders.length,
      lastReminderAt: lastReminder ? (lastReminder.sentAt || lastReminder.createdAt || null) : null,
      lastReminderByName: lastReminder?.adminName || '',
      history,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load reminder info: ' + err.message });
  }
});

// POST /api/member-orders/:id/send-reminder - Manually send WhatsApp task reminder TO THE ASSIGNED MEMBER ONLY.
// STRICT: Main Admin OR Administrative Staff ('admin_staff') with explicit 'members.sendReminders' permission ONLY.
// Members, Procurement Staff, and unauthorized users are ALWAYS blocked (403).
router.post('/:id/send-reminder', requireMemberReminderAccess, async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Order Center Admin');
    const actorRole = getEffectiveRole(req.user);
    const customMessage = String(req.body?.customMessage || '').trim().slice(0, 800);
    const clientRequestId = String(req.body?.clientRequestId || '').trim();

    const order: any = await loadOrderByIdOrCode(rawId);
    if (!order) {
      return res.status(404).json({ message: 'Member order not found.' });
    }
    if (!isOrderEligibleForReminder(order)) {
      return res.status(400).json({
        message: 'Reminders can only be sent for active assigned/accepted orders that have not been submitted yet.',
      });
    }

    // Recipient is ALWAYS resolved strictly from the database order assignment — never from request body or current user.
    const ownerId = String(order.acceptedById || order.assignedMemberId || '');
    const ownerAcc = ownerId ? await findDashboardAccountById(ownerId) : null;
    if (!ownerId || !ownerAcc) {
      return res.status(400).json({ message: 'Responsible member account could not be found.' });
    }
    const ownerRole = String(ownerAcc.role || '').toLowerCase();
    if (ownerRole !== 'member' && ownerRole !== 'staff') {
      return res.status(400).json({
        message: 'Task reminders can only be sent to an assigned Member account, never to Admin or Administrative Staff.',
      });
    }
    if (ownerId === actorId) {
      return res.status(400).json({
        message: 'You cannot send a pending-order reminder to yourself.',
      });
    }

    const settings = await getLiveMemberSettings();
    const cooldownMinutes = normalizeCooldownMinutes(settings.reminderCooldownMinutes);
    const history = await getOrderNotificationHistory(String(order._id), String(order.orderCode));
    const sentReminders = history.filter(
      (l) => (l.notificationType || '') === 'task_reminder' && (l.status === 'sent' || l.status === 'delivered')
    );
    if (sentReminders.length > 0) {
      const lastSentMs = new Date(sentReminders[0].sentAt || sentReminders[0].createdAt || 0).getTime();
      if (Number.isFinite(lastSentMs) && lastSentMs > 0) {
        const remainingSec = Math.ceil((lastSentMs + cooldownMinutes * 60 * 1000 - Date.now()) / 1000);
        if (remainingSec > 0) {
          const remainingMin = Math.ceil(remainingSec / 60);
          return res.status(429).json({
            code: 'REMINDER_COOLDOWN',
            cooldownRemainingSeconds: remainingSec,
            message: `Reminder cooldown active. Please wait ${remainingMin} more minute${remainingMin === 1 ? '' : 's'} before reminding again.`,
          });
        }
      }
    }

    const assignedAt = order.acceptedAt || order.createdAt;
    const elapsedTime = formatElapsedTime(assignedAt);
    const taskUrl = buildDirectMemberOrderTaskUrl(req, String(order._id));
    const memberName = String(order.acceptedByName || order.assignedMemberName || ownerAcc.name || 'Member');
    const messageText = buildMemberTaskReminderMessage({
      companyName: 'Order Center',
      memberName,
      orderCode: String(order.orderCode),
      productName: String(order.productName || ''),
      specifications: String(order.specifications || ''),
      quantity: Number(order.quantity || 1),
      productLink: String(order.link || ''),
      currentStatus: String(order.status || 'Pending'),
      senderName: actorName,
      taskUrl,
      assignedAt,
      elapsedTime,
      instructions: String(order.note || ''),
      customMessage,
    });

    const result = await sendManualMemberTaskReminder({
      orderId: String(order._id),
      orderCode: String(order.orderCode),
      memberId: ownerId,
      memberName,
      memberPhone: ownerAcc.phone || '',
      adminId: actorId,
      adminName: actorName,
      senderRole: actorRole,
      messageText,
      clientRequestId,
    });

    if (result.duplicate) {
      return res.status(409).json({
        code: 'DUPLICATE_REMINDER',
        message: 'This reminder request has already been processed or is currently sending.',
        result,
      });
    }

    const activity = {
      action: result.sent ? 'REMINDER_SENT' : 'REMINDER_FAILED',
      status: String(order.status),
      actorId,
      actorName,
      actorRole,
      note: result.sent
        ? `WhatsApp reminder sent to ${memberName}${customMessage ? ` — "${customMessage}"` : ''}`
        : `WhatsApp reminder to ${memberName} failed: ${result.error || 'Unknown error'}`,
      timestamp: new Date().toISOString(),
    };

    if (isDbConnected()) {
      await MemberOrder.updateOne({ _id: order._id }, { $push: { activityLog: activity } });
    } else {
      memberStore.updateOrder(order._id, (ord: MemberOrderData) => ({
        ...ord,
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [], {
      type: 'MEMBER_ORDER_UPDATED',
      orderId: String(order._id),
    });

    if (!result.sent) {
      return res.status(503).json({
        code: 'WHATSAPP_DELIVERY_FAILED',
        message: result.error || 'WhatsApp reminder could not be delivered.',
        result,
      });
    }

    return res.json({
      message: `Reminder sent to ${memberName} via WhatsApp.`,
      result,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to send reminder: ' + err.message });
  }
});

// POST /api/member-orders/:id/notifications/:eventKey/retry - Retry failed notification
// STRICT: Main Admin OR Administrative Staff ('admin_staff') with explicit 'members.sendReminders' (task_reminder logs only).
router.post('/:id/notifications/:eventKey/retry', requireMemberReminderAccess, async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const eventKey = String(req.params.eventKey || '').trim();
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Order Center Admin');
    const actorRole = getEffectiveRole(req.user);

    const order: any = await loadOrderByIdOrCode(rawId);
    if (!order) {
      return res.status(404).json({ message: 'Member order not found.' });
    }

    if (actorRole === 'admin_staff') {
      const orderLogs = await getOrderNotificationHistory(String(order._id), String(order.orderCode));
      const targetLog = orderLogs.find((l) => l.eventKey === eventKey);
      if (!targetLog || (targetLog.notificationType || '') !== 'task_reminder') {
        return res.status(403).json({ message: 'Administrative Staff may only retry manual Member Order reminders.' });
      }
    }

    const result = await retryMemberOrderNotification({
      eventKey,
      orderId: String(order._id),
      orderCode: String(order.orderCode),
      adminId: actorId,
      adminName: actorName,
      senderRole: actorRole,
    });
    if (!result) {
      return res.status(404).json({ message: 'Notification log entry not found.' });
    }

    const activity = {
      action: result.sent ? 'NOTIFICATION_RETRY_SENT' : 'NOTIFICATION_RETRY_FAILED',
      status: String(order.status),
      actorId,
      actorName,
      actorRole,
      note: result.sent
        ? `Retried WhatsApp notification (${eventKey}) — sent successfully.`
        : `Retried WhatsApp notification (${eventKey}) — failed: ${result.error || 'Unknown error'}`,
      timestamp: new Date().toISOString(),
    };
    if (isDbConnected()) {
      await MemberOrder.updateOne({ _id: order._id }, { $push: { activityLog: activity } });
    } else {
      memberStore.updateOrder(order._id, (ord: MemberOrderData) => ({
        ...ord,
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [], {
      type: 'MEMBER_ORDER_UPDATED',
      orderId: String(order._id),
    });

    if (!result.sent) {
      return res.status(503).json({
        code: 'WHATSAPP_DELIVERY_FAILED',
        message: result.error || 'Retry failed: WhatsApp is unavailable.',
        result,
      });
    }

    return res.json({
      message: 'Notification retried and sent successfully.',
      result,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to retry notification: ' + err.message });
  }
});

// ─── Voice Instructions Routes (Authenticated file storage, NEVER Base64 in DB) ───

// POST /api/member-orders/:id/voice-notes - Upload or record a voice instruction (Admin & Staff only)
router.post('/:id/voice-notes', requireDashboardRoles('admin', 'staff'), rawAudioParser, async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const actorRole = getEffectiveRole(req.user);
    const silent = String(req.query.silent || '') === '1';

    const order: any = await loadOrderByIdOrCode(rawId);
    if (!order) {
      return res.status(404).json({ message: 'Member order not found.' });
    }

    const buffer: Buffer | null = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buffer || buffer.length === 0) {
      return res.status(400).json({ message: 'Empty audio recording or unsupported Content-Type.' });
    }
    if (buffer.length > MAX_VOICE_SIZE_BYTES) {
      return res.status(413).json({
        message: `Audio file exceeds the maximum allowed size of ${MAX_VOICE_FILE_SIZE_MB} MB.`,
      });
    }

    const originalName = decodeURIComponent(String(req.headers['x-audio-filename'] || req.query.filename || 'voice-note'));
    const mimeCheck = normalizeVoiceMimeType(String(req.headers['content-type'] || ''), originalName);
    if (!mimeCheck) {
      return res.status(400).json({
        message: 'Unsupported audio format. Allowed formats: MP4/M4A, WebM, MP3, OGG, WAV, AAC, 3GP, FLAC.',
      });
    }

    const rawDuration = Number(req.headers['x-audio-duration'] || req.query.duration || 0);
    const durationSeconds = Number.isFinite(rawDuration) && rawDuration >= 0 ? Math.round(rawDuration * 10) / 10 : 0;
    if (durationSeconds > MAX_VOICE_DURATION_SECONDS + 2) {
      return res.status(400).json({
        message: `Recording exceeds the maximum allowed duration of ${Math.round(MAX_VOICE_DURATION_SECONDS / 60)} minutes.`,
      });
    }

    const { noteId, filename } = buildSafeVoiceFilename(String(order.orderCode || order._id), mimeCheck.extension);
    writeVoiceBuffer(filename, buffer);

    const nowIso = new Date().toISOString();
    const voiceNote: MemberOrderVoiceInstruction = {
      id: noteId,
      orderId: String(order._id),
      orderCode: String(order.orderCode || ''),
      filename,
      originalName: originalName.slice(0, 120),
      mimeType: mimeCheck.mimeType,
      extension: mimeCheck.extension,
      sizeBytes: buffer.length,
      durationSeconds,
      uploadedById: actorId,
      uploadedByName: actorName,
      uploadedByRole: actorRole,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const activity = {
      action: 'VOICE_INSTRUCTION_ADDED',
      status: String(order.status),
      actorId,
      actorName,
      actorRole,
      note: `Voice instruction added (${Math.round(durationSeconds)}s, ${(buffer.length / 1024).toFixed(0)} KB) by ${actorName}`,
      timestamp: nowIso,
    };

    let updated: any;
    if (isDbConnected()) {
      updated = await MemberOrder.findOneAndUpdate(
        { _id: order._id },
        { $push: { voiceInstructions: voiceNote, activityLog: activity } },
        { new: true }
      ).lean();
    } else {
      updated = memberStore.updateOrder(order._id, (ord: MemberOrderData) => ({
        ...ord,
        voiceInstructions: [...(ord.voiceInstructions || []), voiceNote],
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    memberRealtimeHub.sendToRolesAndUsers(
      ['admin', 'staff'],
      [String(order.acceptedById || ''), String(order.assignedMemberId || '')].filter(Boolean),
      {
        type: 'MEMBER_ORDER_UPDATED',
        orderId: String(order._id),
        order: { _id: order._id, orderCode: order.orderCode, status: order.status },
      }
    );

    // Notify assigned/accepting member in background via existing WhatsApp integration (unless batch-uploading during brand-new creation)
    const assignedId = String(order.acceptedById || order.assignedMemberId || '');
    let notification: any = null;
    if (!silent && assignedId && order.status !== 'Completed' && order.status !== 'Cancelled') {
      const vOrderId = String(order._id);
      const vOrderCode = String(order.orderCode);
      const vName = order.acceptedByName || order.assignedMemberName || '';
      const vProduct = String(order.productName || '');
      const vUrl = buildDirectMemberOrderTaskUrl(req, vOrderId);
      const q = enqueueWhatsAppJob({
        key: `mvoice_${vOrderId}_${noteId}_added`,
        label: `voice-added:${vOrderCode}:${noteId}`,
        run: async () => {
          const assignedAcc = await findDashboardAccountById(assignedId);
          await notifyAssignedMemberOnVoiceInstructionsUpdated({
            orderId: vOrderId,
            orderCode: vOrderCode,
            voiceNoteId: noteId,
            action: 'added',
            memberId: assignedId,
            memberName: vName || assignedAcc?.name || 'Member',
            memberPhone: assignedAcc?.phone || '',
            adminId: actorId,
            adminName: actorName,
            productName: vProduct,
            taskUrl: vUrl,
          });
        },
      });
      notification = { triggered: true, sent: false, duplicate: q.duplicate, status: 'queued' };
    }

    return res.status(201).json({
      message: 'Voice instruction saved.',
      voiceNote,
      notification,
      order: sanitizeOrderForRole(updated, actorRole),
    });
  } catch (err: any) {
    console.error('Error uploading voice instruction:', err);
    return res.status(500).json({ message: 'Failed to save voice instruction: ' + err.message });
  }
});

// PUT /api/member-orders/:id/voice-notes/:noteId - Replace an existing voice instruction (Admin & Staff only)
router.put('/:id/voice-notes/:noteId', requireDashboardRoles('admin', 'staff'), rawAudioParser, async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const noteId = String(req.params.noteId || '').trim();
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const actorRole = getEffectiveRole(req.user);

    const order: any = await loadOrderByIdOrCode(rawId);
    if (!order) return res.status(404).json({ message: 'Member order not found.' });

    const existingList: MemberOrderVoiceInstruction[] = Array.isArray(order.voiceInstructions) ? order.voiceInstructions : [];
    const oldNote = existingList.find((v) => v.id === noteId);
    if (!oldNote) return res.status(404).json({ message: 'Voice instruction not found.' });

    const buffer: Buffer | null = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buffer || buffer.length === 0) {
      return res.status(400).json({ message: 'Empty audio recording or unsupported Content-Type.' });
    }
    if (buffer.length > MAX_VOICE_SIZE_BYTES) {
      return res.status(413).json({
        message: `Audio file exceeds the maximum allowed size of ${MAX_VOICE_FILE_SIZE_MB} MB.`,
      });
    }

    const originalName = decodeURIComponent(String(req.headers['x-audio-filename'] || req.query.filename || oldNote.originalName || 'voice-note'));
    const mimeCheck = normalizeVoiceMimeType(String(req.headers['content-type'] || ''), originalName);
    if (!mimeCheck) {
      return res.status(400).json({ message: 'Unsupported audio format.' });
    }

    const rawDuration = Number(req.headers['x-audio-duration'] || req.query.duration || 0);
    const durationSeconds = Number.isFinite(rawDuration) && rawDuration >= 0 ? Math.round(rawDuration * 10) / 10 : 0;
    if (durationSeconds > MAX_VOICE_DURATION_SECONDS + 2) {
      return res.status(400).json({
        message: `Recording exceeds the maximum allowed duration of ${Math.round(MAX_VOICE_DURATION_SECONDS / 60)} minutes.`,
      });
    }

    const { filename: newFilename } = buildSafeVoiceFilename(String(order.orderCode || order._id), mimeCheck.extension);
    writeVoiceBuffer(newFilename, buffer);

    const nowIso = new Date().toISOString();
    const replacedNote: MemberOrderVoiceInstruction = {
      ...oldNote,
      filename: newFilename,
      originalName: originalName.slice(0, 120),
      mimeType: mimeCheck.mimeType,
      extension: mimeCheck.extension,
      sizeBytes: buffer.length,
      durationSeconds,
      uploadedById: actorId,
      uploadedByName: actorName,
      uploadedByRole: actorRole,
      updatedAt: nowIso,
    };

    const nextList = existingList.map((v) => (v.id === noteId ? replacedNote : v));
    const activity = {
      action: 'VOICE_INSTRUCTION_REPLACED',
      status: String(order.status),
      actorId,
      actorName,
      actorRole,
      note: `Voice instruction replaced (${Math.round(durationSeconds)}s) by ${actorName}`,
      timestamp: nowIso,
    };

    let updated: any;
    if (isDbConnected()) {
      updated = await MemberOrder.findOneAndUpdate(
        { _id: order._id },
        { $set: { voiceInstructions: nextList }, $push: { activityLog: activity } },
        { new: true }
      ).lean();
    } else {
      updated = memberStore.updateOrder(order._id, (ord: MemberOrderData) => ({
        ...ord,
        voiceInstructions: nextList,
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    deleteVoiceFileSafe(oldNote.filename);

    memberRealtimeHub.sendToRolesAndUsers(
      ['admin', 'staff'],
      [String(order.acceptedById || ''), String(order.assignedMemberId || '')].filter(Boolean),
      { type: 'MEMBER_ORDER_UPDATED', orderId: String(order._id) }
    );

    const assignedId = String(order.acceptedById || order.assignedMemberId || '');
    let notification: any = null;
    if (assignedId && order.status !== 'Completed' && order.status !== 'Cancelled') {
      const vOrderId = String(order._id);
      const vOrderCode = String(order.orderCode);
      const vName = order.acceptedByName || order.assignedMemberName || '';
      const vProduct = String(order.productName || '');
      const vUrl = buildDirectMemberOrderTaskUrl(req, vOrderId);
      const q = enqueueWhatsAppJob({
        key: `mvoice_${vOrderId}_${noteId}_replaced`,
        label: `voice-replaced:${vOrderCode}:${noteId}`,
        run: async () => {
          const assignedAcc = await findDashboardAccountById(assignedId);
          await notifyAssignedMemberOnVoiceInstructionsUpdated({
            orderId: vOrderId,
            orderCode: vOrderCode,
            voiceNoteId: noteId,
            action: 'replaced',
            memberId: assignedId,
            memberName: vName || assignedAcc?.name || 'Member',
            memberPhone: assignedAcc?.phone || '',
            adminId: actorId,
            adminName: actorName,
            productName: vProduct,
            taskUrl: vUrl,
          });
        },
      });
      notification = { triggered: true, sent: false, duplicate: q.duplicate, status: 'queued' };
    }

    return res.json({
      message: 'Voice instruction replaced.',
      voiceNote: replacedNote,
      notification,
      order: sanitizeOrderForRole(updated, actorRole),
    });
  } catch (err: any) {
    console.error('Error replacing voice instruction:', err);
    return res.status(500).json({ message: 'Failed to replace voice instruction: ' + err.message });
  }
});

// DELETE /api/member-orders/:id/voice-notes/:noteId - Remove a voice instruction (Admin & Staff only)
router.delete('/:id/voice-notes/:noteId', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const noteId = String(req.params.noteId || '').trim();
    const actorId = String(req.user?.id || '');
    const actorName = String(req.user?.name || req.user?.email || 'Admin');
    const actorRole = getEffectiveRole(req.user);

    const order: any = await loadOrderByIdOrCode(rawId);
    if (!order) return res.status(404).json({ message: 'Member order not found.' });

    const existingList: MemberOrderVoiceInstruction[] = Array.isArray(order.voiceInstructions) ? order.voiceInstructions : [];
    const target = existingList.find((v) => v.id === noteId);
    if (!target) return res.status(404).json({ message: 'Voice instruction not found.' });

    const nextList = existingList.filter((v) => v.id !== noteId);
    const nowIso = new Date().toISOString();
    const activity = {
      action: 'VOICE_INSTRUCTION_REMOVED',
      status: String(order.status),
      actorId,
      actorName,
      actorRole,
      note: `Voice instruction removed by ${actorName}`,
      timestamp: nowIso,
    };

    let updated: any;
    if (isDbConnected()) {
      updated = await MemberOrder.findOneAndUpdate(
        { _id: order._id },
        { $set: { voiceInstructions: nextList }, $push: { activityLog: activity } },
        { new: true }
      ).lean();
    } else {
      updated = memberStore.updateOrder(order._id, (ord: MemberOrderData) => ({
        ...ord,
        voiceInstructions: nextList,
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    deleteVoiceFileSafe(target.filename);

    memberRealtimeHub.sendToRolesAndUsers(
      ['admin', 'staff'],
      [String(order.acceptedById || ''), String(order.assignedMemberId || '')].filter(Boolean),
      { type: 'MEMBER_ORDER_UPDATED', orderId: String(order._id) }
    );

    const assignedId = String(order.acceptedById || order.assignedMemberId || '');
    let notification: any = null;
    if (assignedId && order.status !== 'Completed' && order.status !== 'Cancelled') {
      const vOrderId = String(order._id);
      const vOrderCode = String(order.orderCode);
      const vName = order.acceptedByName || order.assignedMemberName || '';
      const vProduct = String(order.productName || '');
      const vUrl = buildDirectMemberOrderTaskUrl(req, vOrderId);
      const q = enqueueWhatsAppJob({
        key: `mvoice_${vOrderId}_${noteId}_removed`,
        label: `voice-removed:${vOrderCode}:${noteId}`,
        run: async () => {
          const assignedAcc = await findDashboardAccountById(assignedId);
          await notifyAssignedMemberOnVoiceInstructionsUpdated({
            orderId: vOrderId,
            orderCode: vOrderCode,
            voiceNoteId: noteId,
            action: 'removed',
            memberId: assignedId,
            memberName: vName || assignedAcc?.name || 'Member',
            memberPhone: assignedAcc?.phone || '',
            adminId: actorId,
            adminName: actorName,
            productName: vProduct,
            taskUrl: vUrl,
          });
        },
      });
      notification = { triggered: true, sent: false, duplicate: q.duplicate, status: 'queued' };
    }

    return res.json({
      message: 'Voice instruction removed.',
      notification,
      order: sanitizeOrderForRole(updated, actorRole),
    });
  } catch (err: any) {
    console.error('Error removing voice instruction:', err);
    return res.status(500).json({ message: 'Failed to remove voice instruction: ' + err.message });
  }
});

// GET /api/member-orders/:id/voice-notes/:noteId/audio - Authenticated audio streaming with HTTP Range support (Safari seeking!)
router.get('/:id/voice-notes/:noteId/audio', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const role = getEffectiveRole(req.user);
    const userId = String(req.user?.id || '');
    const rawId = String(req.params.id || '').trim();
    const noteId = String(req.params.noteId || '').trim();

    const order: any = await loadOrderByIdOrCode(rawId);
    if (!order) return res.status(404).json({ message: 'Order not found.' });

    if (role === 'member') {
      const isMine =
        String(order.assignedMemberId) === userId ||
        String(order.acceptedById) === userId ||
        (order.status === 'Pending' && !order.assignedMemberId && !order.acceptedById);
      if (!isMine) {
        return res.status(403).json({ message: 'You do not have permission to access this voice instruction.' });
      }
    }

    const list: MemberOrderVoiceInstruction[] = Array.isArray(order.voiceInstructions) ? order.voiceInstructions : [];
    const note = list.find((v) => v.id === noteId);
    if (!note) return res.status(404).json({ message: 'Voice instruction not found.' });

    const filePath = resolveVoiceFilePath(note.filename);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Voice audio file is missing on disk.' });
    }

    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const contentType = note.mimeType || 'audio/webm';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');

    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      const start = match && match[1] ? parseInt(match[1], 10) : 0;
      const end = match && match[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1;
      if (isNaN(start) || isNaN(end) || start > end || start >= totalSize) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`);
        return res.end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(filePath).pipe(res);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to stream voice instruction: ' + err.message });
  }
});

// 3B. GET /api/member-orders/:id - Dedicated Member Order Details (RBAC scoped; read-only allowed for authorized admin_staff)
router.get('/:id', requireMemberOrdersReadAccess, async (req: AuthRequest, res: Response) => {
  try {
    const role = getEffectiveRole(req.user);
    const userId = String(req.user?.id || '');
    const rawId = String(req.params.id || '').trim();
    if (!rawId) return res.status(400).json({ message: 'Order ID is required.' });

    const existing: any = isDbConnected()
      ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
      : memberStore.getOrderById(rawId);

    if (!existing) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    if (role === 'member') {
      const isMine =
        String(existing.assignedMemberId) === userId ||
        String(existing.acceptedById) === userId ||
        (existing.status === 'Pending' && !existing.assignedMemberId && !existing.acceptedById);
      if (!isMine) {
        return res.status(403).json({ message: 'You do not have permission to view this order.' });
      }
    }

    return res.json(sanitizeOrderForRole(existing, role));
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load order details: ' + err.message });
  }
});

// 8B. POST /api/member-orders/:id/mark-reviewed - Explicitly mark a submitted/updated member response as Reviewed (Main Admin ONLY)
// Keeps review state strictly independent of order status, Completed/Sold state, and member commission!
router.post('/:id/mark-reviewed', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    const actorId = String(req.user?.id || 'admin_1');
    const actorName = String(req.user?.name || req.user?.email || 'OrderCenter Admin');
    const nowIso = new Date().toISOString();

    const existing: any = isDbConnected()
      ? await MemberOrder.findOne(orderIdFilter(rawId)).lean()
      : memberStore.getOrderById(rawId);

    if (!existing) {
      return res.status(404).json({ message: 'Order not found.' });
    }
    if (!existing.submittedForm) {
      return res.status(400).json({ message: 'No member response has been submitted for this order yet.' });
    }

    const activity = {
      action: 'RESPONSE_REVIEWED',
      status: existing.status,
      actorId,
      actorName,
      actorRole: 'admin',
      note: `Member response marked as reviewed by ${actorName}`,
      timestamp: nowIso,
    };

    const updated: any = isDbConnected()
      ? await MemberOrder.findOneAndUpdate(
          { _id: existing._id },
          {
            $set: {
              responseReviewState: 'reviewed',
              responseReviewedAt: new Date(nowIso),
              responseReviewedById: actorId,
              responseReviewedByName: actorName,
              submissionUpdatedFlag: false,
            },
            $push: { activityLog: activity },
          },
          { new: true }
        ).lean()
      : memberStore.updateOrder(existing._id, (ord) => ({
          ...ord,
          responseReviewState: 'reviewed',
          responseReviewedAt: nowIso,
          responseReviewedById: actorId,
          responseReviewedByName: actorName,
          submissionUpdatedFlag: false,
          activityLog: [...(ord.activityLog || []), activity],
        }));

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [], {
      type: 'MEMBER_ORDER_REVIEWED',
      orderId: String(updated._id),
      order: {
        _id: updated._id,
        orderCode: updated.orderCode,
        status: updated.status,
        responseReviewState: 'reviewed',
        responseReviewedAt: nowIso,
        responseReviewedByName: actorName,
      },
    });

    return res.json({
      message: `Response for ${updated.orderCode} marked as reviewed.`,
      order: sanitizeOrderForRole(updated, 'admin'),
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to mark response as reviewed: ' + err.message });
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

    // Delete associated voice instruction files cleanly from disk
    if (Array.isArray(deleted.voiceInstructions)) {
      for (const vn of deleted.voiceInstructions) {
        deleteVoiceFileSafe(vn?.filename);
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
