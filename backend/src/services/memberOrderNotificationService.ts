import { isFeatureOn } from '../utils/featureFlags';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import MemberOrderWhatsAppLog, {
  IMemberOrderWhatsAppLog,
  MemberOrderNotificationChannel,
  MemberOrderNotificationStatus,
} from '../models/MemberOrderWhatsAppLog';
import {
  formatCustomerWhatsAppPhone,
  getWhatsAppCloudConfig,
  isWhatsAppCloudConfigured,
} from './whatsappCloudService';
import {
  getLinkedWhatsAppStatus,
  isLinkedWhatsAppConnected,
  sendTextMessageViaLinkedWhatsApp,
} from './whatsappWebService';

const isDbConnected = () => mongoose.connection.readyState === 1;
const LOCAL_LOG_FILE = path.join(__dirname, '../../data/member_order_whatsapp_logs.json');
const SEND_TIMEOUT_MS = 10000;

export interface EligibleMemberRecipient {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  role?: string;
  isActive?: boolean;
  whatsappOptOut?: boolean;
  notificationsEnabled?: boolean;
}

/**
 * Normalizes member phone numbers (including Order Center's "+964 07XX XXX XXXX" format)
 * into clean E.164 digits (e.g. "9647508224432") using the existing WhatsApp phone validator.
 */
export function formatMemberWhatsAppPhone(
  rawPhone?: string,
  defaultCountryCode?: string
): { ok: true; e164Digits: string } | { ok: false; message: string } {
  const cc = (defaultCountryCode || getWhatsAppCloudConfig().defaultCountryCode || '964').replace(/\D/g, '') || '964';
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) {
    return { ok: false, message: 'Member does not have a registered WhatsApp phone number.' };
  }
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Handle stored "+964 07XX XXX XXXX" format where local trunk "0" follows the country code
  if (digits.startsWith(`${cc}0`) && digits.length === cc.length + 11) {
    digits = `${cc}${digits.slice(cc.length + 1)}`;
  }
  return formatCustomerWhatsAppPhone(digits, cc);
}

export function formatMemberOrderCreatedDate(raw?: string | Date): string {
  const d = raw instanceof Date ? raw : raw ? new Date(raw) : new Date();
  const safeDate = isNaN(d.getTime()) ? new Date() : d;
  try {
    const datePart = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Baghdad',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(safeDate);
    const timePart = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Baghdad',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(safeDate);
    return `${datePart} - ${timePart}`;
  } catch {
    return safeDate.toISOString().replace('T', ' ').slice(0, 16);
  }
}

export function buildNewMemberOrderWhatsAppMessage(params: {
  orderNumber: string;
  createdAt?: string | Date;
  memberOrderUrl: string;
}): string {
  const orderNumber = String(params.orderNumber || '').trim();
  const formattedDate = formatMemberOrderCreatedDate(params.createdAt);
  const url = String(params.memberOrderUrl || '').trim();

  return [
    '📦 *Order Center | ئۆردەری نوێ*',
    '',
    'سڵاو بەڕێز،',
    '',
    'ئۆردەرێکی نوێ لە سیستەمی Order Center زیاد کراوە.',
    '',
    `📋 ژمارەی ئۆردەر: ${orderNumber}`,
    '',
    `📅 بەروار: ${formattedDate}`,
    '',
    '📌 دۆخ: چاوەڕێی قبوڵکردن',
    '',
    'بۆ بینینی وردەکارییەکان و قبوڵکردنی ئۆردەرەکە، بچۆرە ناو هەژماری خۆت لە سیستەمی Order Center.',
    '',
    `🔗 ${url}`,
    '',
    '*تێبینی:* هەر کارمەندێک یەکەم جار ئۆردەرەکە قبوڵ بکات، ئۆردەرەکە دەبێتە بەرپرسیاریەتی ئەو.',
  ].join('\n');
}

export function buildMemberOrderEventKey(orderId: string, memberId: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${String(orderId).trim()}|${String(memberId).trim()}`)
    .digest('hex')
    .slice(0, 24);
  return `mon_${digest}`;
}

// ─── Persistent log storage (MongoDB + local JSON fallback) ──────────────────

let localLogsCache: IMemberOrderWhatsAppLog[] | null = null;

function readLocalLogs(): IMemberOrderWhatsAppLog[] {
  if (localLogsCache !== null) return localLogsCache;
  try {
    if (fs.existsSync(LOCAL_LOG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_LOG_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        localLogsCache = parsed;
        return localLogsCache;
      }
    }
  } catch {}
  localLogsCache = [];
  return localLogsCache;
}

function writeLocalLogs(list: IMemberOrderWhatsAppLog[]): void {
  localLogsCache = list;
  try {
    const dir = path.dirname(LOCAL_LOG_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_LOG_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist member order WhatsApp logs:', err);
  }
}

async function createPendingLog(
  entry: Omit<IMemberOrderWhatsAppLog, '_id' | 'createdAt' | 'updatedAt'>
): Promise<{ created: true; record: IMemberOrderWhatsAppLog } | { created: false; duplicate: true }> {
  if (isDbConnected()) {
    try {
      const doc = await new MemberOrderWhatsAppLog(entry).save();
      return { created: true, record: doc.toObject() };
    } catch (err: any) {
      if (err?.code === 11000) {
        return { created: false, duplicate: true };
      }
      throw err;
    }
  }

  const list = readLocalLogs();
  if (list.some((item) => item.eventKey === entry.eventKey)) {
    return { created: false, duplicate: true };
  }
  const nowIso = new Date().toISOString();
  const record: IMemberOrderWhatsAppLog = {
    _id: `monlog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...entry,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  writeLocalLogs([record, ...list.slice(0, 999)]);
  return { created: true, record };
}

async function updateLog(eventKey: string, patch: Partial<IMemberOrderWhatsAppLog>): Promise<void> {
  try {
    if (isDbConnected()) {
      await MemberOrderWhatsAppLog.updateOne({ eventKey }, { $set: patch });
      return;
    }
    const list = readLocalLogs();
    const idx = list.findIndex((item) => item.eventKey === eventKey);
    if (idx === -1) return;
    const next = [...list];
    next[idx] = {
      ...next[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    writeLocalLogs(next);
  } catch (err) {
    console.error('Failed to update member order WhatsApp log:', err);
  }
}

export async function getMemberOrderWhatsAppLogs(orderCode?: string): Promise<IMemberOrderWhatsAppLog[]> {
  if (isDbConnected()) {
    const filter = orderCode ? { orderCode } : {};
    return await MemberOrderWhatsAppLog.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  }
  const list = readLocalLogs();
  const filtered = orderCode ? list.filter((l) => l.orderCode === orderCode) : list;
  return filtered.slice(0, 100);
}

// ─── Secondary Meta WhatsApp Cloud API sender (only when configured & linked WA offline) ──

async function sendViaWhatsAppCloudApi(params: {
  recipientPhone: string;
  orderNumber: string;
  createdAtFormatted: string;
  memberOrderUrl: string;
  text: string;
}): Promise<
  | { ok: true; whatsappMessageId: string; templateName: string }
  | { ok: false; code: string; message: string }
> {
  const cfg = getWhatsAppCloudConfig();
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    return {
      ok: false,
      code: 'WHATSAPP_NOT_CONFIGURED',
      message: 'WhatsApp Cloud API is not configured.',
    };
  }

  const templateName = (process.env.WHATSAPP_MEMBER_ORDER_TEMPLATE_NAME || '').trim();
  const templateLang = (process.env.WHATSAPP_MEMBER_ORDER_TEMPLATE_LANG || cfg.templateLanguage || 'en_US').trim();
  const url = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;

  const body = templateName
    ? {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.recipientPhone,
        type: 'template',
        template: {
          name: templateName,
          language: { code: templateLang },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.orderNumber },
                { type: 'text', text: params.createdAtFormatted },
                { type: 'text', text: params.memberOrderUrl },
              ],
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.recipientPhone,
        type: 'text',
        text: { preview_url: false, body: params.text },
      };

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data: any = await resp.json().catch(() => null);
    const wamid = data?.messages?.[0]?.id;
    if (!resp.ok || !wamid) {
      const code = String(data?.error?.code || `HTTP_${resp.status}`);
      const msg = data?.error?.error_user_msg || data?.error?.message || `WhatsApp Cloud API failed (HTTP ${resp.status}).`;
      return { ok: false, code, message: msg };
    }
    return { ok: true, whatsappMessageId: String(wamid), templateName };
  } catch (err: any) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      message: err?.message || 'Network error reaching WhatsApp Cloud API.',
    };
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutResult: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(timeoutResult);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(timeoutResult);
        }
      });
  });
}

// In-process idempotency guard per newly created order ID
const inFlightOrderNotifications = new Set<string>();

export interface MemberOrderWhatsAppSummary {
  triggered: boolean;
  totalEligible: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  reason?: string;
}

/**
 * Automatically sends a Kurdish Sorani WhatsApp notification to every eligible active member
 * after a new Member Order is successfully created and published.
 *
 * Guarantees:
 * - Only runs for newly created Pending orders (never drafts, failed saves, or edits).
 * - Reuses the already-connected Order Center WhatsApp session (no second connection).
 * - Idempotent per (orderId, memberId) and deduplicates identical phone numbers per order.
 * - Never auto-assigns or accepts an order, and never fails or reverses order creation.
 */
export async function notifyActiveMembersOnNewOrder(params: {
  order: any;
  members: EligibleMemberRecipient[];
  memberOrderUrl: string;
  triggeredBy?: string;
}): Promise<MemberOrderWhatsAppSummary> {
  // Switch: whatsappMessaging (off: no message, no log row)
  if (!(await isFeatureOn('whatsappMessaging'))) {
    return { triggered: false, totalEligible: 0, sentCount: 0, failedCount: 0, skippedCount: 0, reason: 'FEATURE_DISABLED' };
  }
  try {
    const order = params.order;
    const orderId = String(order?._id || '').trim();
    const orderCode = String(order?.orderCode || '').trim();

    if (!order || !orderId || !orderCode || order.status !== 'Pending') {
      return {
        triggered: false,
        totalEligible: 0,
        sentCount: 0,
        failedCount: 0,
        skippedCount: 0,
        reason: 'ORDER_NOT_ELIGIBLE',
      };
    }

    if (inFlightOrderNotifications.has(orderId)) {
      return {
        triggered: false,
        totalEligible: 0,
        sentCount: 0,
        failedCount: 0,
        skippedCount: 0,
        reason: 'DUPLICATE_EVENT_IN_FLIGHT',
      };
    }

    // Filter strictly to active, non-opted-out member/staff accounts
    const eligibleMembers = (params.members || []).filter(
      (m) =>
        m &&
        m.id &&
        (m.role === undefined || m.role === 'member' || m.role === 'staff') &&
        m.isActive !== false &&
        m.whatsappOptOut !== true &&
        m.notificationsEnabled !== false
    );

    if (eligibleMembers.length === 0) {
      return {
        triggered: false,
        totalEligible: 0,
        sentCount: 0,
        failedCount: 0,
        skippedCount: 0,
        reason: 'NO_ACTIVE_MEMBERS',
      };
    }

    inFlightOrderNotifications.add(orderId);
    try {
      const createdAtIso = order.createdAt ? new Date(order.createdAt).toISOString() : new Date().toISOString();
      const messageText = buildNewMemberOrderWhatsAppMessage({
        orderNumber: orderCode,
        createdAt: createdAtIso,
        memberOrderUrl: params.memberOrderUrl,
      });
      const createdAtFormatted = formatMemberOrderCreatedDate(createdAtIso);

      let sentCount = 0;
      let failedCount = 0;
      let skippedCount = 0;
      const notifiedPhonesThisOrder = new Set<string>();

      for (const member of eligibleMembers) {
        const memberId = String(member.id).trim();
        const memberName = String(member.name || 'Member').trim();
        const eventKey = buildMemberOrderEventKey(orderId, memberId);
        const rawPhone = String(member.phone || '').trim();

        const phoneCheck = formatMemberWhatsAppPhone(rawPhone);
        if (!phoneCheck.ok) {
          const pending = await createPendingLog({
            eventKey,
            orderId,
            orderCode,
            memberId,
            memberName,
            recipientPhone: rawPhone,
            channel: 'none',
            status: 'skipped',
            whatsappMessageId: '',
            senderPhone: '',
            templateName: '',
            errorCode: 'INVALID_MEMBER_PHONE',
            errorMessage: phoneCheck.message,
            triggeredBy: String(params.triggeredBy || ''),
            sentAt: '',
          });
          if (pending.created) skippedCount += 1;
          continue;
        }

        // Prevent sending duplicate copies to the exact same WhatsApp phone for the same order event
        if (notifiedPhonesThisOrder.has(phoneCheck.e164Digits)) {
          const pending = await createPendingLog({
            eventKey,
            orderId,
            orderCode,
            memberId,
            memberName,
            recipientPhone: phoneCheck.e164Digits,
            channel: 'none',
            status: 'skipped',
            whatsappMessageId: '',
            senderPhone: '',
            templateName: '',
            errorCode: 'DUPLICATE_PHONE_FOR_ORDER',
            errorMessage: 'Notification already dispatched to this WhatsApp number for this order.',
            triggeredBy: String(params.triggeredBy || ''),
            sentAt: '',
          });
          if (pending.created) skippedCount += 1;
          continue;
        }

        const initialChannel: MemberOrderNotificationChannel = isLinkedWhatsAppConnected()
          ? 'linked_whatsapp'
          : isWhatsAppCloudConfigured()
            ? 'whatsapp_cloud'
            : 'none';

        const pending = await createPendingLog({
          eventKey,
          orderId,
          orderCode,
          memberId,
          memberName,
          recipientPhone: phoneCheck.e164Digits,
          channel: initialChannel,
          status: 'pending',
          whatsappMessageId: '',
          senderPhone: '',
          templateName: '',
          errorCode: '',
          errorMessage: '',
          triggeredBy: String(params.triggeredBy || ''),
          sentAt: '',
        });

        if (!pending.created) {
          // Idempotent duplicate guard: already processed for this (orderId, memberId)
          skippedCount += 1;
          continue;
        }

        let delivered = false;

        // Path 1: Existing connected Order Center linked WhatsApp account
        if (isLinkedWhatsAppConnected()) {
          const sendRes = await withTimeout(
            sendTextMessageViaLinkedWhatsApp({
              recipientPhone: phoneCheck.e164Digits,
              text: messageText,
            }),
            SEND_TIMEOUT_MS,
            {
              ok: false as const,
              code: 'WHATSAPP_SEND_TIMEOUT',
              message: 'WhatsApp notification timed out.',
            }
          );

          if (sendRes.ok) {
            delivered = true;
            notifiedPhonesThisOrder.add(phoneCheck.e164Digits);
            sentCount += 1;
            await updateLog(eventKey, {
              channel: 'linked_whatsapp',
              status: 'sent',
              whatsappMessageId: sendRes.whatsappMessageId,
              senderPhone: sendRes.senderPhone,
              sentAt: new Date().toISOString(),
              errorCode: '',
              errorMessage: '',
            });
            console.log(
              `[MemberOrderWhatsApp] Sent new order ${orderCode} alert to ${memberName} (+${phoneCheck.e164Digits}) via ${sendRes.senderPhone} (id=${sendRes.whatsappMessageId})`
            );
          } else {
            failedCount += 1;
            await updateLog(eventKey, {
              channel: 'linked_whatsapp',
              status: 'failed',
              errorCode: sendRes.code,
              errorMessage: sendRes.message,
            });
            console.warn(
              `[MemberOrderWhatsApp] Failed (${orderCode} -> ${memberName} +${phoneCheck.e164Digits}): ${sendRes.code} - ${sendRes.message}`
            );
          }
        } else if (isWhatsAppCloudConfigured()) {
          // Path 2: Official Meta WhatsApp Cloud API (if configured while linked WhatsApp is offline)
          const cloudRes = await withTimeout(
            sendViaWhatsAppCloudApi({
              recipientPhone: phoneCheck.e164Digits,
              orderNumber: orderCode,
              createdAtFormatted,
              memberOrderUrl: params.memberOrderUrl,
              text: messageText,
            }),
            SEND_TIMEOUT_MS,
            {
              ok: false as const,
              code: 'WHATSAPP_SEND_TIMEOUT',
              message: 'WhatsApp Cloud API notification timed out.',
            }
          );

          if (cloudRes.ok) {
            delivered = true;
            notifiedPhonesThisOrder.add(phoneCheck.e164Digits);
            sentCount += 1;
            await updateLog(eventKey, {
              channel: 'whatsapp_cloud',
              status: 'sent',
              whatsappMessageId: cloudRes.whatsappMessageId,
              templateName: cloudRes.templateName,
              sentAt: new Date().toISOString(),
              errorCode: '',
              errorMessage: '',
            });
          } else {
            failedCount += 1;
            await updateLog(eventKey, {
              channel: 'whatsapp_cloud',
              status: 'failed',
              errorCode: cloudRes.code,
              errorMessage: cloudRes.message,
            });
          }
        } else {
          // WhatsApp disconnected — explicitly log failed, never falsely claim sent
          const linkedStatus = getLinkedWhatsAppStatus();
          const msg = `WhatsApp (${linkedStatus.defaultSenderPhone}) is currently disconnected (state: ${linkedStatus.state}).`;
          failedCount += 1;
          await updateLog(eventKey, {
            channel: 'none',
            status: 'failed',
            errorCode: 'WHATSAPP_NOT_CONNECTED',
            errorMessage: msg,
          });
          console.warn(`[MemberOrderWhatsApp] Failed (${orderCode} -> ${memberName}): ${msg}`);
        }

        // Preserve type usage
        void delivered;
        if (delivered && eligibleMembers.length > 1) {
          await new Promise((r) => setTimeout(r, 300));
        }
      }

      return {
        triggered: true,
        totalEligible: eligibleMembers.length,
        sentCount,
        failedCount,
        skippedCount,
      };
    } finally {
      inFlightOrderNotifications.delete(orderId);
    }
  } catch (err: any) {
    console.error('[MemberOrderWhatsApp] Unexpected notification error (order remains created):', err);
    return {
      triggered: true,
      totalEligible: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      reason: 'NOTIFICATION_ERROR',
    };
  }
}

export interface MemberOrderUpdateNotificationResult {
  triggered: boolean;
  sent: boolean;
  duplicate?: boolean;
  channel: MemberOrderNotificationChannel;
  recipientPhone?: string;
  messagePreview: string;
  error?: string;
}

async function sendSingleUpdateWhatsAppMessage(params: {
  eventKey: string;
  orderId: string;
  orderCode: string;
  recipientId: string;
  recipientName: string;
  recipientPhoneRaw?: string;
  messageText: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  const phoneCheck = formatMemberWhatsAppPhone(params.recipientPhoneRaw);
  const nowIso = new Date().toISOString();

  if (!phoneCheck.ok) {
    return {
      triggered: false,
      sent: false,
      channel: 'none',
      messagePreview: params.messageText,
      error: phoneCheck.message,
    };
  }

  const linkedStatusForSender = getLinkedWhatsAppStatus();
  const senderPhone =
    String(linkedStatusForSender.connectedPhone || '').trim() ||
    String(linkedStatusForSender.defaultSenderPhone || '').trim();

  const created = await createPendingLog({
    eventKey: params.eventKey,
    orderId: params.orderId,
    orderCode: params.orderCode,
    memberId: params.recipientId,
    memberName: params.recipientName,
    recipientPhone: phoneCheck.e164Digits,
    channel: 'none',
    status: 'pending',
    whatsappMessageId: '',
    senderPhone,
    templateName: '',
    errorCode: '',
    errorMessage: '',
    triggeredBy: 'order_edit_update',
    sentAt: '',
  });

  if (!created.created) {
    return {
      triggered: true,
      sent: false,
      duplicate: true,
      channel: 'none',
      recipientPhone: phoneCheck.e164Digits,
      messagePreview: params.messageText,
    };
  }

  try {
    if (isLinkedWhatsAppConnected()) {
      const linkedRes = await withTimeout(
        sendTextMessageViaLinkedWhatsApp({
          recipientPhone: phoneCheck.e164Digits,
          text: params.messageText,
        }),
        SEND_TIMEOUT_MS,
        {
          ok: false as const,
          code: 'WHATSAPP_SEND_TIMEOUT',
          message: 'Linked WhatsApp notification timed out.',
        }
      );

      if (linkedRes.ok) {
        await updateLog(params.eventKey, {
          channel: 'linked_whatsapp',
          status: 'sent',
          whatsappMessageId: linkedRes.whatsappMessageId,
          sentAt: new Date().toISOString(),
          errorCode: '',
          errorMessage: '',
        });
        return {
          triggered: true,
          sent: true,
          channel: 'linked_whatsapp',
          recipientPhone: phoneCheck.e164Digits,
          messagePreview: params.messageText,
        };
      }

      await updateLog(params.eventKey, {
        channel: 'linked_whatsapp',
        status: 'failed',
        errorCode: linkedRes.code,
        errorMessage: linkedRes.message,
      });
      return {
        triggered: true,
        sent: false,
        channel: 'linked_whatsapp',
        recipientPhone: phoneCheck.e164Digits,
        messagePreview: params.messageText,
        error: linkedRes.message,
      };
    }

    const linkedStatus = getLinkedWhatsAppStatus();
    const msg = `WhatsApp (${linkedStatus.defaultSenderPhone}) is currently disconnected (state: ${linkedStatus.state}).`;
    await updateLog(params.eventKey, {
      channel: 'none',
      status: 'failed',
      errorCode: 'WHATSAPP_NOT_CONNECTED',
      errorMessage: msg,
    });
    return {
      triggered: true,
      sent: false,
      channel: 'none',
      recipientPhone: phoneCheck.e164Digits,
      messagePreview: params.messageText,
      error: msg,
    };
  } catch (err: any) {
    await updateLog(params.eventKey, {
      channel: 'none',
      status: 'failed',
      errorCode: 'UNEXPECTED_ERROR',
      errorMessage: err?.message || 'Unexpected notification error.',
      sentAt: nowIso,
    });
    return {
      triggered: true,
      sent: false,
      channel: 'none',
      recipientPhone: phoneCheck.e164Digits,
      messagePreview: params.messageText,
      error: err?.message || 'Unexpected notification error.',
    };
  }
}

/**
 * Notifies the assigned member when the original order creator / Super Admin materially updates an accepted order request.
 * Idempotent per (orderId, editVersion) to prevent duplicate notifications.
 */
export async function notifyAssignedMemberOnOrderRequestUpdated(params: {
  orderId: string;
  orderCode: string;
  editVersion: number;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  modifiedFields: string[];
  memberOrderUrl: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  const eventKey = `mreq_${crypto
    .createHash('sha256')
    .update(`${params.orderId}|${params.memberId}|v${params.editVersion}`)
    .digest('hex')
    .slice(0, 22)}`;

  const fieldsSummary = params.modifiedFields.length > 0 ? params.modifiedFields.join(', ') : 'request details';
  const messageText = [
    `Order ${params.orderCode} has been updated. Please review the latest request details.`,
    '',
    `📋 Updated fields: ${fieldsSummary}`,
    `🔗 ${params.memberOrderUrl}`,
  ].join('\n');

  return sendSingleUpdateWhatsAppMessage({
    eventKey,
    orderId: params.orderId,
    orderCode: params.orderCode,
    recipientId: params.memberId,
    recipientName: params.memberName,
    recipientPhoneRaw: params.memberPhone,
    messageText,
  });
}

/**
 * Notifies the Super Admin when a member or staff user edits their previously submitted order form.
 * Idempotent per (orderId, editVersion) to prevent duplicate notifications.
 */
export async function notifyAdminOnMemberSubmissionUpdated(params: {
  orderId: string;
  orderCode: string;
  editVersion: number;
  memberName: string;
  adminPhone?: string;
  modifiedFields: string[];
  memberOrderUrl: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  const linkedStatus = getLinkedWhatsAppStatus();
  const targetAdminPhone =
    String(params.adminPhone || '').trim() ||
    String(linkedStatus.connectedPhone || '').trim() ||
    String(linkedStatus.defaultSenderPhone || '').trim();

  const eventKey = `msub_${crypto
    .createHash('sha256')
    .update(`${params.orderId}|admin|v${params.editVersion}`)
    .digest('hex')
    .slice(0, 22)}`;

  const fieldsSummary = params.modifiedFields.length > 0 ? params.modifiedFields.join(', ') : 'submission details';
  const messageText = [
    `Member submission for ${params.orderCode} has been updated. Please review the revised information.`,
    '',
    `👤 Updated by: ${params.memberName}`,
    `📋 Updated fields: ${fieldsSummary}`,
    `🔗 ${params.memberOrderUrl}`,
  ].join('\n');

  return sendSingleUpdateWhatsAppMessage({
    eventKey,
    orderId: params.orderId,
    orderCode: params.orderCode,
    recipientId: 'admin_1',
    recipientName: 'Super Admin',
    recipientPhoneRaw: targetAdminPhone,
    messageText,
  });
}
