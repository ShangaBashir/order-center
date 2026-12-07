import { Router, Response } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import MemberOrder from '../models/MemberOrder';
import MemberReward from '../models/MemberReward';
import MemberSettings from '../models/MemberSettings';
import { AuthRequest, requireDashboardRoles, getEffectiveRole } from '../middleware/auth';
import { memberStore, MemberOrderData, MemberSettingsData } from '../memberStore';
import { memberRealtimeHub } from '../memberRealtime';
import { findDashboardAccountById, listDashboardAccounts } from './members';
import {
  sendNewMemberOrderNotifications,
  sendSenderVerificationCodeEmail,
  saveAndVerifySmtpPass,
  getSmtpConfig,
  MemberOrderEmailNotificationResult,
} from '../utils/mailer';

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
  if (role === 'admin' || role === 'staff') {
    return plain;
  }
  // Members must not see internal administrative or customer contact fields
  const {
    createdById,
    createdByName,
    createdByRole,
    reviewedById,
    reviewedByName,
    activityLog,
    contactName,
    contactPhone,
    socialMediaLink,
    ...memberSafe
  } = plain;
  return memberSafe;
};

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

    const [allOrders, allRewards, liveSettings] = await Promise.all([
      fetchAllOrders(),
      fetchAllRewards(),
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

      return res.json({
        role: 'member',
        currentMonth,
        selectedMonth,
        rewardPerOrder: currentRewardPerOrder,
        stats,
        monthlyEarnings: currentMonthEntry,
        selectedMonthEarnings: selectedMonthEntry,
        totalLifetimeEarnings,
        earningsHistory,
        orders: myOrders,
      });
    }

    // Admin sees Members & Staff overview; Staff sees Members overview
    const members = await listDashboardAccounts(role === 'admin' ? ['member', 'staff'] : ['member']);
    const monthSet = new Set<string>([currentMonth, selectedMonth]);
    allRewards.forEach(r => { if (r.month) monthSet.add(r.month); });
    allOrders.forEach(o => { if (o.createdAt) monthSet.add(getMonthKey(o.createdAt)); });

    const overallStats = {
      totalMembers: members.length,
      totalOrders: allOrders.length,
      pendingOrders: allOrders.filter(o => o.status === 'Pending').length,
      acceptedOrders: allOrders.filter(o => o.status === 'Accepted').length,
      submittedOrders: allOrders.filter(o => o.status === 'Submitted').length,
      completedOrders: allOrders.filter(o => o.status === 'Completed').length,
      cancelledOrders: allOrders.filter(o => o.status === 'Cancelled').length,
      totalRewardsPaid: allRewards.reduce((sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER), 0),
    };

    const membersOverview = members.map(m => {
      const mOrders = allOrders.filter(o => String(o.assignedMemberId) === m.id || String(o.acceptedById) === m.id);
      const mRewards = allRewards.filter(r => String(r.memberId) === m.id);
      const monthRewards = mRewards.filter(r => (r.month || getMonthKey(r.approvedAt)) === selectedMonth);
      const earningsHistory = buildMonthlyEarningsHistory(mRewards, m.id, selectedMonth);

      return {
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
        monthlyEarnings: monthRewards.reduce((sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER), 0),
        totalEarnings: mRewards.reduce((sum, r) => sum + Number(r.amount || REWARD_PER_COMPLETED_ORDER), 0),
        earningsHistory,
      };
    });

    return res.json({
      role,
      currentMonth,
      selectedMonth,
      availableMonths: Array.from(monthSet).sort((a, b) => b.localeCompare(a)),
      rewardPerOrder: currentRewardPerOrder,
      overallStats,
      membersOverview,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load members dashboard: ' + err.message });
  }
});

// 2. GET /api/member-orders/members/:memberId - Detailed Member / Staff View (Admin & Staff only)
router.get('/members/:memberId', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const actorRole = getEffectiveRole(req.user);
    const memberId = String(req.params.memberId || '').trim();
    const member = await findDashboardAccountById(memberId);
    const allowedTarget =
      member && (member.role === 'member' || (actorRole === 'admin' && member.role === 'staff'));
    if (!allowedTarget) {
      return res.status(404).json({ message: 'Member not found.' });
    }

    const currentMonth = getMonthKey();
    const requestedMonth = String(req.query.month || currentMonth).trim();
    const statusFilter = String(req.query.status || 'ALL').trim();

    const [allOrders, allRewards, liveSettings] = await Promise.all([
      fetchAllOrders(),
      fetchAllRewards(),
      getLiveMemberSettings(),
    ]);
    const memberOrders = allOrders.filter(o => String(o.assignedMemberId) === memberId || String(o.acceptedById) === memberId);
    const memberRewards = allRewards.filter(r => String(r.memberId) === memberId);
    const earningsHistory = buildMonthlyEarningsHistory(memberRewards, memberId, requestedMonth);

    const filteredOrders = memberOrders.filter(o => {
      const matchesStatus = statusFilter === 'ALL' || o.status === statusFilter;
      const orderMonth = o.rewardMonth || (o.completedAt ? getMonthKey(o.completedAt) : getMonthKey(o.createdAt));
      const matchesMonth = !requestedMonth || requestedMonth === 'ALL' || orderMonth === requestedMonth;
      return matchesStatus && matchesMonth;
    });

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
      earningsHistory,
      orders: filteredOrders,
      allOrdersCount: memberOrders.length,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load member details: ' + err.message });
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

// 2f. PUT /api/member-orders/settings/reward - Update member reward amount per completed order (Admin & Staff)
router.put('/settings/reward', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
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

    // Update current month completed orders & rewards to the new amount while keeping previous months untouched
    if (isDbConnected()) {
      await Promise.all([
        MemberReward.updateMany({ month: currentMonth }, { $set: { amount: rewardPerOrder } }),
        MemberOrder.updateMany(
          { status: 'Completed', rewardMonth: currentMonth },
          { $set: { rewardAmount: rewardPerOrder } }
        ),
      ]);
    } else {
      memberStore.updateCurrentMonthRewards(currentMonth, rewardPerOrder);
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff', 'member'], [], {
      type: 'MEMBER_SETTINGS_UPDATED',
    });

    return res.json({
      senderEmail: updated.senderEmail,
      senderEmailVerified: updated.senderEmailVerified,
      rewardPerOrder: updated.rewardPerOrder,
      currentMonth,
      message: `Member reward updated to ${updated.rewardPerOrder.toLocaleString()} IQD for ${currentMonth} and all upcoming orders (previous months unchanged).`,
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
    const { photo, link, note, assignedMemberId, contactName, contactPhone, socialMediaLink } = req.body;
    const cleanMemberId = String(assignedMemberId || '').trim();
    const cleanPhoto = String(photo || '').trim();
    const cleanLink = String(link || '').trim();
    const cleanNote = String(note || '').trim();
    const cleanContactName = String(contactName || '').trim();
    const cleanContactPhone = String(contactPhone || '').trim();
    const rawSocial = String(socialMediaLink || '').trim();
    const cleanSocialLink = rawSocial && !/^https?:\/\//i.test(rawSocial) ? `https://${rawSocial}` : rawSocial;

    if (!cleanPhoto) {
      return res.status(400).json({ message: 'Please upload a photo for the order.' });
    }
    if (!cleanLink) {
      return res.status(400).json({ message: 'Please provide a website link for the order.' });
    }
    if (!/^https?:\/\//i.test(cleanLink)) {
      return res.status(400).json({ message: 'Link must be a valid URL starting with http:// or https://' });
    }

    let member: { id: string; name: string; email: string } | null = null;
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
      created = (await doc.save()).toObject();
    } else {
      created = memberStore.createOrder({
        photo: cleanPhoto,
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

    return res.status(201).json({ ...created, emailNotification });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to create member order: ' + err.message });
  }
});

// 5. POST /api/member-orders/:id/accept - Member accepts an available Pending order (atomic single-accept)
router.post('/:id/accept', requireDashboardRoles('member'), async (req: AuthRequest, res: Response) => {
  try {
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
      actorRole: 'member',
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

    return res.json(sanitizeOrderForRole(updated, 'member'));
  } catch (err: any) {
    if (err?.message === 'ALREADY_ACCEPTED') {
      return res.status(409).json({ message: 'This order has already been accepted.' });
    }
    return res.status(500).json({ message: 'Failed to accept order: ' + err.message });
  }
});

// 5b. POST /api/member-orders/:id/release - Member cancels their acceptance so all other members can accept
router.post('/:id/release', requireDashboardRoles('member'), async (req: AuthRequest, res: Response) => {
  try {
    const memberId = String(req.user?.id || '');
    const memberName = String(req.user?.name || req.user?.email || 'Member');
    const rawId = String(req.params.id || '').trim();
    const now = new Date().toISOString();

    const activity = {
      action: 'ORDER_ACCEPTANCE_CANCELLED',
      status: 'Pending',
      actorId: memberId,
      actorName: memberName,
      actorRole: 'member',
      note: `${memberName} cancelled acceptance; order reopened to all members`,
      timestamp: now,
    };

    let updated: any = null;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      if (String(existing.acceptedById) !== memberId) {
        return res.status(403).json({ message: 'You can only cancel an order that you accepted.' });
      }
      if (existing.status !== 'Accepted') {
        return res.status(409).json({ message: 'Only Accepted orders (before submission) can be released.' });
      }

      updated = await MemberOrder.findOneAndUpdate(
        { _id: existing._id, acceptedById: memberId, status: 'Accepted' },
        {
          $set: {
            status: 'Pending',
            assignedMemberId: '',
            assignedMemberName: '',
            assignedMemberEmail: '',
            acceptedById: '',
            acceptedByName: '',
            acceptedByEmail: '',
            acceptedAt: null,
          },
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
      if (String(existing.acceptedById) !== memberId) {
        return res.status(403).json({ message: 'You can only cancel an order that you accepted.' });
      }
      if (existing.status !== 'Accepted') {
        return res.status(409).json({ message: 'Only Accepted orders (before submission) can be released.' });
      }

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
        activityLog: [...(ord.activityLog || []), activity],
      }));
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff', 'member'], [], {
      type: 'MEMBER_ORDER_UPDATED',
      orderId: String(updated._id),
      order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status },
    });

    return res.json(sanitizeOrderForRole(updated, 'member'));
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to release order: ' + err.message });
  }
});

// 6. POST /api/member-orders/:id/submit - Member submits completed order form (Price, Weight, CBM, optional Note)
router.post('/:id/submit', requireDashboardRoles('member'), async (req: AuthRequest, res: Response) => {
  try {
    const memberId = String(req.user?.id || '');
    const memberName = String(req.user?.name || req.user?.email || 'Member');
    const rawId = String(req.params.id || '').trim();

    const { price, weight, cbm, note } = req.body;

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

    const submittedForm = {
      price: numPrice,
      weight: numWeight,
      cbm: numCbm,
      note: String(note || '').trim(),
    };

    const now = new Date().toISOString();
    const activity = {
      action: 'ORDER_SUBMITTED',
      status: 'Submitted',
      actorId: memberId,
      actorName: memberName,
      actorRole: 'member',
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

    return res.json(sanitizeOrderForRole(updated, 'member'));
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to submit order form: ' + err.message });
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

// 8. POST /api/member-orders/:id/complete - Admin/Staff marks Submitted order Done (+dynamic reward IQD once!)
router.post('/:id/complete', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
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
      note: `Marked Done by ${actorName}. Reward: ${rewardAmount.toLocaleString()} IQD for ${rewardMonth}.`,
      timestamp: nowIso,
    };

    let updated: any = null;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.status === 'Completed' || existing.rewardGranted) {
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
      } catch (dupErr: any) {
        // Unique index on orderId prevents duplicate reward even under concurrency
        if (dupErr?.code !== 11000) throw dupErr;
      }
    } else {
      const existing = memberStore.getOrderById(rawId);
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.status === 'Completed' || existing.rewardGranted || memberStore.hasRewardForOrder(existing._id)) {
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
        memberStore.addRewardOnce({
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
      }
    }

    memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [String(updated.assignedMemberId)], {
      type: 'MEMBER_ORDER_COMPLETED',
      orderId: String(updated._id),
      order: { _id: updated._id, orderCode: updated.orderCode, status: updated.status },
    });

    return res.json(updated);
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

// 10. DELETE /api/member-orders/:id - Admin & Staff only (Members get 403)
router.delete('/:id', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    let deleted: any = null;

    if (isDbConnected()) {
      const existing: any = await MemberOrder.findOne(orderIdFilter(rawId)).lean();
      if (!existing) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      await MemberOrder.findByIdAndDelete(existing._id);
      await MemberReward.deleteMany({ orderId: String(existing._id) });
      deleted = existing;
    } else {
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
