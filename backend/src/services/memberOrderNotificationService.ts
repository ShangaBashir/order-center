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
  KURDISH_COMPANY_NAME,
  formatKurdishCurrency,
  formatKurdishDateTime,
  formatKurdishElapsedTime,
  formatKurdishRole,
  formatKurdishShippingMethod,
} from '../utils/kurdishWhatsApp';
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
  return formatKurdishDateTime(raw).dateTime;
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
    `📦 *${KURDISH_COMPANY_NAME} | داواکاریی نوێ*`,
    '',
    'سڵاو بەڕێز،',
    '',
    `داواکارییەکی نوێ لە سیستەمی ${KURDISH_COMPANY_NAME} زیاد کراوە.`,
    '',
    `📋 ژمارەی داواکاری: ${orderNumber}`,
    `📅 بەروار: ${formattedDate}`,
    '📌 دۆخ: چاوەڕێی قبوڵکردن',
    '',
    `بۆ بینینی وردەکارییەکان و قبوڵکردنی داواکارییەکە، بچۆرە ناو هەژمارەکەت لە ${KURDISH_COMPANY_NAME}.`,
    '',
    `🔗 ${url}`,
    '',
    '*تێبینی:* هەر ئەندامێک یەکەم جار داواکارییەکە قبوڵ بکات، بەرپرسیاریەتی داواکارییەکە دەکەوێتە سەر ئەندامەکە.',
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

async function findLogByEventKey(eventKey: string): Promise<IMemberOrderWhatsAppLog | null> {
  if (isDbConnected()) {
    return MemberOrderWhatsAppLog.findOne({ eventKey }).lean();
  }
  return readLocalLogs().find((item) => item.eventKey === eventKey) || null;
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
  eventKey?: string;
  status?: 'queued' | 'sent' | 'delivered' | 'failed';
  channel: MemberOrderNotificationChannel;
  recipientPhone?: string;
  messagePreview: string;
  error?: string;
}

const inFlightManualReminders = new Set<string>();

const FIELD_LABELS: Record<string, string> = {
  photo: 'وێنەی کاڵا',
  additionalPhotos: 'وێنە و هاوپێچە زیاترەکان',
  productName: 'ناوی کاڵا',
  specifications: 'تایبەتمەندییەکان',
  quantity: 'بڕ',
  link: 'بەستەری کاڵا',
  note: 'تێبینی و ڕێنماییەکان',
  shippingMethod: 'شێوازی گواستنەوە',
  deadline: 'وادەی کۆتایی',
};

export function formatElapsedTime(raw?: string | Date): string {
  return formatKurdishElapsedTime(raw);
}

export function buildMemberTaskReminderMessage(params: {
  companyName?: string;
  memberName: string;
  orderCode: string;
  productName?: string;
  specifications?: string;
  quantity?: number;
  productLink?: string;
  currentStatus?: string;
  senderName?: string;
  taskUrl: string;
  assignedAt?: string | Date;
  elapsedTime: string;
  instructions?: string;
  customMessage?: string;
}): string {
  const memberName = String(params.memberName || '').trim();
  const orderCode = String(params.orderCode || '').trim();
  const custom = String(params.customMessage || '').trim();

  const lines: string[] = [
    `🔔 *${KURDISH_COMPANY_NAME} | ئاگادارکردنەوە*`,
    '',
    `بەڕێز ${memberName}`,
    '',
    `ئۆردەری ${orderCode} هێشتا تەواو نەکراوە. تکایە هۆکاری دواکەوتنەکە ڕوون بکەرەوە و زووترین کات تەواوی بکە.`,
  ];

  if (custom) {
    lines.push('', `تێبینی: ${custom}`);
  }

  return lines.join('\n');
}

export function buildOrderRequestUpdatedWhatsAppMessage(params: {
  memberName: string;
  orderCode: string;
  productName?: string;
  adminName: string;
  updatedAt?: string | Date;
  modifiedFields: string[];
  previousValues?: Record<string, any>;
  updatedValues?: Record<string, any>;
  productLink?: string;
  taskUrl: string;
}): string {
  const safeFields = params.modifiedFields.filter((f) =>
    ['photo', 'additionalPhotos', 'productName', 'specifications', 'quantity', 'link', 'note', 'shippingMethod', 'deadline'].includes(f)
  );
  const lines: string[] = [
    `📝 *${KURDISH_COMPANY_NAME} | نوێکردنەوەی داواکاری*`,
    '',
    `بەڕێز ${params.memberName || 'میمبەر'}`,
    '',
    `داواکارییەکەت لەلایەن *${params.adminName || 'بەڕێوەبەر'}*ەوە نوێ کراوەتەوە.`,
    '',
    `📋 *ژمارەی داواکاری:* ${params.orderCode}`,
  ];
  if (params.productName && String(params.productName).trim()) {
    lines.push(`📦 *کاڵا:* ${String(params.productName).trim()}`);
  }
  lines.push(`📅 *کاتی نوێکردنەوە:* ${formatMemberOrderCreatedDate(params.updatedAt)}`);
  lines.push('', '*گۆڕانکارییەکان:*');

  for (const field of safeFields) {
    const label = FIELD_LABELS[field] || field;
    if (field === 'photo' || field === 'additionalPhotos') {
      lines.push(`• *${label}:* نوێ کرایەوە — تکایە پەڕەی داواکارییەکە بکەرەوە بۆ بینینی وێنە نوێکان.`);
      continue;
    }
    const prevVal = params.previousValues?.[field];
    const nextVal = params.updatedValues?.[field];
    const formatVal = (v: any) => {
      if (v === undefined || v === null || String(v).trim() === '') return '(بەتاڵ)';
      const s = String(v).trim();
      return field === 'shippingMethod' ? formatKurdishShippingMethod(s) : s;
    };
    lines.push(`• *${label}:* ${formatVal(prevVal)} ← ${formatVal(nextVal)}`);
  }

  if (params.productLink && String(params.productLink).trim()) {
    lines.push('', `🌐 *بەستەری ئێستای کاڵا:* ${String(params.productLink).trim()}`);
  }
  lines.push('', `🔗 *کردنەوەی داواکاری:* ${params.taskUrl}`);
  return lines.join('\n');
}

async function sendSingleUpdateWhatsAppMessage(params: {
  eventKey: string;
  orderId: string;
  orderCode: string;
  recipientId: string;
  recipientName: string;
  recipientPhoneRaw?: string;
  messageText: string;
  notificationType?: string;
  adminId?: string;
  adminName?: string;
  senderRole?: string;
  triggeredBy?: string;
  isRetry?: boolean;
}): Promise<MemberOrderUpdateNotificationResult> {
  const phoneCheck = formatMemberWhatsAppPhone(params.recipientPhoneRaw);
  const nowIso = new Date().toISOString();
  const notifType = params.notificationType || 'order_request_updated';
  const trigBy = params.triggeredBy || 'member_activity';

  if (!phoneCheck.ok) {
    if (!params.isRetry) {
      await createPendingLog({
        eventKey: params.eventKey,
        orderId: params.orderId,
        orderCode: params.orderCode,
        memberId: params.recipientId,
        memberName: params.recipientName,
        recipientPhone: String(params.recipientPhoneRaw || ''),
        channel: 'none',
        status: 'failed',
        notificationType: notifType,
        messageContent: params.messageText,
        adminId: params.adminId || '',
        adminName: params.adminName || '',
        senderRole: params.senderRole || '',
        failureReason: phoneCheck.message,
        whatsappMessageId: '',
        senderPhone: '',
        templateName: '',
        errorCode: 'INVALID_PHONE',
        errorMessage: phoneCheck.message,
        triggeredBy: trigBy,
        sentAt: '',
      });
    } else {
      await updateLog(params.eventKey, {
        status: 'failed',
        errorCode: 'INVALID_PHONE',
        errorMessage: phoneCheck.message,
        failureReason: phoneCheck.message,
      });
    }
    return {
      triggered: true,
      sent: false,
      eventKey: params.eventKey,
      status: 'failed',
      channel: 'none',
      messagePreview: params.messageText,
      error: phoneCheck.message,
    };
  }

  const linkedStatusForSender = getLinkedWhatsAppStatus();
  const senderPhone =
    String(linkedStatusForSender.connectedPhone || '').trim() ||
    String(linkedStatusForSender.defaultSenderPhone || '').trim();

  if (!params.isRetry) {
    const created = await createPendingLog({
      eventKey: params.eventKey,
      orderId: params.orderId,
      orderCode: params.orderCode,
      memberId: params.recipientId,
      memberName: params.recipientName,
      recipientPhone: phoneCheck.e164Digits,
      channel: 'none',
      status: 'queued',
      notificationType: notifType,
      messageContent: params.messageText,
      adminId: params.adminId || '',
      adminName: params.adminName || '',
      senderRole: params.senderRole || '',
      failureReason: '',
      retryCount: 0,
      whatsappMessageId: '',
      senderPhone,
      templateName: '',
      errorCode: '',
      errorMessage: '',
      triggeredBy: trigBy,
      sentAt: '',
    });

    if (!created.created) {
      return {
        triggered: true,
        sent: false,
        duplicate: true,
        eventKey: params.eventKey,
        status: 'queued',
        channel: 'none',
        recipientPhone: phoneCheck.e164Digits,
        messagePreview: params.messageText,
      };
    }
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
          failureReason: '',
        });
        return {
          triggered: true,
          sent: true,
          eventKey: params.eventKey,
          status: 'sent',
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
        failureReason: linkedRes.message,
      });
      return {
        triggered: true,
        sent: false,
        eventKey: params.eventKey,
        status: 'failed',
        channel: 'linked_whatsapp',
        recipientPhone: phoneCheck.e164Digits,
        messagePreview: params.messageText,
        error: linkedRes.message,
      };
    }

    if (isWhatsAppCloudConfigured()) {
      const cloudRes = await withTimeout(
        sendViaWhatsAppCloudApi({
          recipientPhone: phoneCheck.e164Digits,
          orderNumber: params.orderCode,
          createdAtFormatted: formatMemberOrderCreatedDate(nowIso),
          memberOrderUrl: '',
          text: params.messageText,
        }),
        SEND_TIMEOUT_MS,
        {
          ok: false as const,
          code: 'WHATSAPP_SEND_TIMEOUT',
          message: 'WhatsApp Cloud API notification timed out.',
        }
      );

      if (cloudRes.ok) {
        await updateLog(params.eventKey, {
          channel: 'whatsapp_cloud',
          status: 'sent',
          whatsappMessageId: cloudRes.whatsappMessageId,
          templateName: cloudRes.templateName,
          sentAt: new Date().toISOString(),
          errorCode: '',
          errorMessage: '',
          failureReason: '',
        });
        return {
          triggered: true,
          sent: true,
          eventKey: params.eventKey,
          status: 'sent',
          channel: 'whatsapp_cloud',
          recipientPhone: phoneCheck.e164Digits,
          messagePreview: params.messageText,
        };
      }

      await updateLog(params.eventKey, {
        channel: 'whatsapp_cloud',
        status: 'failed',
        errorCode: cloudRes.code,
        errorMessage: cloudRes.message,
        failureReason: cloudRes.message,
      });
      return {
        triggered: true,
        sent: false,
        eventKey: params.eventKey,
        status: 'failed',
        channel: 'whatsapp_cloud',
        recipientPhone: phoneCheck.e164Digits,
        messagePreview: params.messageText,
        error: cloudRes.message,
      };
    }

    const linkedStatus = getLinkedWhatsAppStatus();
    const msg = `WhatsApp (${linkedStatus.defaultSenderPhone}) is currently disconnected (state: ${linkedStatus.state}).`;
    await updateLog(params.eventKey, {
      channel: 'none',
      status: 'failed',
      errorCode: 'WHATSAPP_NOT_CONNECTED',
      errorMessage: msg,
      failureReason: msg,
    });
    return {
      triggered: true,
      sent: false,
      eventKey: params.eventKey,
      status: 'failed',
      channel: 'none',
      recipientPhone: phoneCheck.e164Digits,
      messagePreview: params.messageText,
      error: msg,
    };
  } catch (err: any) {
    const errMsg = err?.message || 'Unexpected notification error.';
    await updateLog(params.eventKey, {
      channel: 'none',
      status: 'failed',
      errorCode: 'UNEXPECTED_ERROR',
      errorMessage: errMsg,
      failureReason: errMsg,
      sentAt: '',
    });
    return {
      triggered: true,
      sent: false,
      eventKey: params.eventKey,
      status: 'failed',
      channel: 'none',
      recipientPhone: phoneCheck.e164Digits,
      messagePreview: params.messageText,
      error: errMsg,
    };
  }
}

/**
 * Notifies the assigned member when the original order creator / Super Admin materially updates an assigned/accepted order request.
 * Idempotent per (orderId, memberId, editVersion) to prevent duplicate notifications.
 */
export async function notifyAssignedMemberOnOrderRequestUpdated(params: {
  orderId: string;
  orderCode: string;
  editVersion: number;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  adminId?: string;
  adminName?: string;
  productName?: string;
  productLink?: string;
  modifiedFields: string[];
  previousValues?: Record<string, any>;
  updatedValues?: Record<string, any>;
  updatedAt?: string | Date;
  memberOrderUrl: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  const eventKey = `mreq_${crypto
    .createHash('sha256')
    .update(`${params.orderId}|${params.memberId}|v${params.editVersion}`)
    .digest('hex')
    .slice(0, 22)}`;

  const messageText = buildOrderRequestUpdatedWhatsAppMessage({
    memberName: params.memberName,
    orderCode: params.orderCode,
    productName: params.productName,
    adminName: params.adminName || 'Admin',
    updatedAt: params.updatedAt || new Date(),
    modifiedFields: params.modifiedFields,
    previousValues: params.previousValues,
    updatedValues: params.updatedValues,
    productLink: params.productLink,
    taskUrl: params.memberOrderUrl,
  });

  return sendSingleUpdateWhatsAppMessage({
    eventKey,
    orderId: params.orderId,
    orderCode: params.orderCode,
    recipientId: params.memberId,
    recipientName: params.memberName,
    recipientPhoneRaw: params.memberPhone,
    messageText,
    notificationType: 'order_request_updated',
    adminId: params.adminId || '',
    adminName: params.adminName || 'Admin',
    triggeredBy: 'admin_order_update',
  });
}

export function buildVoiceInstructionsUpdatedMessage(params: {
  memberName: string;
  orderCode: string;
  productName?: string;
  adminName?: string;
  action: 'added' | 'replaced' | 'removed';
  taskUrl: string;
}): string {
  const heading =
    params.action === 'added'
      ? `${KURDISH_COMPANY_NAME} | ڕێنمایی دەنگیی نوێ`
      : params.action === 'replaced'
        ? `${KURDISH_COMPANY_NAME} | نوێکردنەوەی ڕێنمایی دەنگی`
        : `${KURDISH_COMPANY_NAME} | سڕینەوەی ڕێنمایی دەنگی`;
  const bodyLine =
    params.action === 'added'
      ? 'بەڕێوەبەر ڕێنمایی دەنگیی نوێی بۆ داواکارییەکەت زیاد کرد.'
      : params.action === 'replaced'
        ? 'بەڕێوەبەر ڕێنمایی دەنگیی داواکارییەکەی نوێ کردەوە.'
        : 'بەڕێوەبەر ڕێنماییەکی دەنگی لە داواکارییەکەت سڕییەوە.';

  const lines: string[] = [
    `🎙️ *${heading}*`,
    '',
    `بەڕێز ${params.memberName || 'میمبەر'}`,
    '',
    bodyLine,
    '',
    `📋 *ژمارەی داواکاری:* ${params.orderCode}`,
  ];
  if (params.productName && String(params.productName).trim()) {
    lines.push(`📦 *کاڵا:* ${String(params.productName).trim()}`);
  }
  if (params.adminName && String(params.adminName).trim()) {
    lines.push(`👤 *نوێکرایەوە لەلایەن:* ${String(params.adminName).trim()}`);
  }
  lines.push(
    '',
    params.action === 'removed'
      ? 'تکایە پێش بەردەوامبوون وردەکارییە نوێکراوەکانی داواکارییەکە ببینە.'
      : 'تکایە پێش بەردەوامبوون گوێ لە ڕێنماییە دەنگییە نوێیەکان بگرە.',
    '',
    `🔗 *کردنەوەی داواکاری:* ${params.taskUrl}`
  );
  return lines.join('\n');
}

export async function notifyAssignedMemberOnVoiceInstructionsUpdated(params: {
  orderId: string;
  orderCode: string;
  voiceNoteId: string;
  action: 'added' | 'replaced' | 'removed';
  memberId: string;
  memberName: string;
  memberPhone?: string;
  adminId?: string;
  adminName?: string;
  productName?: string;
  taskUrl: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  const eventKey = `mvoice_${crypto
    .createHash('sha256')
    .update(`${params.orderId}|${params.voiceNoteId}|${params.action}|${Date.now().toString().slice(0, -4)}`)
    .digest('hex')
    .slice(0, 22)}`;

  const messageText = buildVoiceInstructionsUpdatedMessage({
    memberName: params.memberName,
    orderCode: params.orderCode,
    productName: params.productName,
    adminName: params.adminName || 'Admin',
    action: params.action,
    taskUrl: params.taskUrl,
  });

  return sendSingleUpdateWhatsAppMessage({
    eventKey,
    orderId: params.orderId,
    orderCode: params.orderCode,
    recipientId: params.memberId,
    recipientName: params.memberName,
    recipientPhoneRaw: params.memberPhone,
    messageText,
    notificationType: 'order_request_updated',
    adminId: params.adminId || '',
    adminName: params.adminName || 'Admin',
    triggeredBy: `voice_${params.action}`,
  });
}

export async function notifyMemberOnTaskReassigned(params: {
  orderId: string;
  orderCode: string;
  productName?: string;
  adminId: string;
  adminName: string;
  reassignedAt: string;
  taskUrl: string;
  previousMember?: { id: string; name: string; phone?: string } | null;
  newMember?: { id: string; name: string; phone?: string } | null;
}): Promise<{
  previousNotification: MemberOrderUpdateNotificationResult | null;
  newNotification: MemberOrderUpdateNotificationResult | null;
}> {
  let previousNotification: MemberOrderUpdateNotificationResult | null = null;
  let newNotification: MemberOrderUpdateNotificationResult | null = null;

  const stamp = String(params.reassignedAt || new Date().toISOString());

  if (params.previousMember?.id && params.previousMember.id !== params.newMember?.id) {
    const prevKey = `mreprev_${crypto
      .createHash('sha256')
      .update(`${params.orderId}|${params.previousMember.id}|${stamp}`)
      .digest('hex')
      .slice(0, 20)}`;
    const prevMsg = [
      `ℹ️ *${KURDISH_COMPANY_NAME} | گۆڕینی بەرپرسی داواکاری*`,
      '',
      `بەڕێز ${params.previousMember.name || 'میمبەر'}`,
      '',
      `داواکاریی ژمارە *${params.orderCode}* لەلایەن *${params.adminName}*ەوە سپێردرا بە ئەندامێکی تر و چیتر لای تۆ نییە.`,
      `📅 *کاتی نوێکردنەوە:* ${formatMemberOrderCreatedDate(stamp)}`,
      '',
      'هیچ کارێکی زیاتر لەسەر ئەم داواکارییە پێویست نییە.',
    ].join('\n');

    previousNotification = await sendSingleUpdateWhatsAppMessage({
      eventKey: prevKey,
      orderId: params.orderId,
      orderCode: params.orderCode,
      recipientId: params.previousMember.id,
      recipientName: params.previousMember.name,
      recipientPhoneRaw: params.previousMember.phone,
      messageText: prevMsg,
      notificationType: 'task_reassigned_previous',
      adminId: params.adminId,
      adminName: params.adminName,
      triggeredBy: 'task_reassignment',
    });
  }

  if (params.newMember?.id && params.newMember.id !== params.previousMember?.id) {
    const newKey = `mrenew_${crypto
      .createHash('sha256')
      .update(`${params.orderId}|${params.newMember.id}|${stamp}`)
      .digest('hex')
      .slice(0, 20)}`;
    const newLines = [
      `📌 *${KURDISH_COMPANY_NAME} | سپاردنی داواکاری*`,
      '',
      `بەڕێز ${params.newMember.name || 'میمبەر'}`,
      '',
      `داواکاریی ژمارە *${params.orderCode}* لەلایەن *${params.adminName}*ەوە سپێردرا بە تۆ.`,
    ];
    if (params.productName && params.productName.trim()) {
      newLines.push(`📦 *کاڵا:* ${params.productName.trim()}`);
    }
    newLines.push(
      `📅 *کاتی سپاردن:* ${formatMemberOrderCreatedDate(stamp)}`,
      '',
      'تکایە پەڕەی داواکارییەکە بکەرەوە بۆ بینینی داواکارییەکان و ناردنی وردەکارییەکان.',
      '',
      `🔗 *کردنەوەی داواکاری:* ${params.taskUrl}`
    );

    newNotification = await sendSingleUpdateWhatsAppMessage({
      eventKey: newKey,
      orderId: params.orderId,
      orderCode: params.orderCode,
      recipientId: params.newMember.id,
      recipientName: params.newMember.name,
      recipientPhoneRaw: params.newMember.phone,
      messageText: newLines.join('\n'),
      notificationType: 'task_reassigned_new',
      adminId: params.adminId,
      adminName: params.adminName,
      triggeredBy: 'task_reassignment',
    });
  }

  return { previousNotification, newNotification };
}

export async function sendManualMemberTaskReminder(params: {
  orderId: string;
  orderCode: string;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  adminId: string;
  adminName: string;
  senderRole: string;
  messageText: string;
  clientRequestId?: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  const lockKey = `${params.orderId}`;
  if (inFlightManualReminders.has(lockKey)) {
    return {
      triggered: true,
      sent: false,
      duplicate: true,
      status: 'queued',
      channel: 'none',
      messagePreview: params.messageText,
      error: 'A reminder is already being sent for this task.',
    };
  }
  inFlightManualReminders.add(lockKey);
  try {
    const reqSeed =
      params.clientRequestId && params.clientRequestId.trim()
        ? params.clientRequestId.trim()
        : `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const eventKey = `mrem_${crypto
      .createHash('sha256')
      .update(`${params.orderId}|${params.memberId}|${reqSeed}`)
      .digest('hex')
      .slice(0, 22)}`;

    return await sendSingleUpdateWhatsAppMessage({
      eventKey,
      orderId: params.orderId,
      orderCode: params.orderCode,
      recipientId: params.memberId,
      recipientName: params.memberName,
      recipientPhoneRaw: params.memberPhone,
      messageText: params.messageText,
      notificationType: 'task_reminder',
      adminId: params.adminId,
      adminName: params.adminName,
      senderRole: params.senderRole,
      triggeredBy: 'manual_reminder',
    });
  } finally {
    inFlightManualReminders.delete(lockKey);
  }
}

export async function getOrderNotificationHistory(
  orderId: string,
  orderCode: string
): Promise<IMemberOrderWhatsAppLog[]> {
  if (isDbConnected()) {
    return await MemberOrderWhatsAppLog.find({
      $or: [{ orderId }, { orderCode }],
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
  }
  return readLocalLogs()
    .filter((l) => l.orderId === orderId || l.orderCode === orderCode)
    .slice(0, 100);
}

export async function retryMemberOrderNotification(params: {
  eventKey: string;
  orderId: string;
  orderCode: string;
  adminId: string;
  adminName: string;
  senderRole?: string;
}): Promise<MemberOrderUpdateNotificationResult | null> {
  const existing = await findLogByEventKey(params.eventKey);
  if (!existing) return null;
  if (existing.orderId !== params.orderId && existing.orderCode !== params.orderCode) return null;
  if (existing.status === 'sent' || existing.status === 'delivered') {
    return {
      triggered: true,
      sent: true,
      duplicate: true,
      eventKey: existing.eventKey,
      status: existing.status,
      channel: existing.channel,
      recipientPhone: existing.recipientPhone,
      messagePreview: existing.messageContent || '',
    };
  }
  const msgText = String(existing.messageContent || '').trim();
  if (!msgText) {
    return {
      triggered: true,
      sent: false,
      eventKey: existing.eventKey,
      status: 'failed',
      channel: 'none',
      messagePreview: '',
      error: 'Original message content was not recorded for this notification.',
    };
  }
  await updateLog(existing.eventKey, {
    retryCount: Number(existing.retryCount || 0) + 1,
    status: 'queued',
    adminId: params.adminId,
    adminName: params.adminName,
    senderRole: params.senderRole || existing.senderRole || '',
  });
  return sendSingleUpdateWhatsAppMessage({
    eventKey: existing.eventKey,
    orderId: existing.orderId,
    orderCode: existing.orderCode,
    recipientId: existing.memberId,
    recipientName: existing.memberName,
    recipientPhoneRaw: existing.recipientPhone,
    messageText: msgText,
    notificationType: existing.notificationType || 'task_reminder',
    adminId: params.adminId,
    adminName: params.adminName,
    senderRole: params.senderRole || existing.senderRole || '',
    triggeredBy: existing.triggeredBy || 'retry',
    isRetry: true,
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

  const fieldsSummary =
    params.modifiedFields.length > 0
      ? params.modifiedFields.map((f) => SUBMITTED_FIELD_LABELS[f] || f).join('، ')
      : 'وردەکارییەکانی وەڵام';
  const messageText = [
    `📝 *${KURDISH_COMPANY_NAME} | نوێکردنەوەی وەڵامی داواکاری*`,
    '',
    `وەڵامی داواکاریی ژمارە ${params.orderCode} نوێ کراوەتەوە. تکایە زانیارییە نوێیەکان بپشکنە.`,
    '',
    `👤 نوێکرایەوە لەلایەن: ${params.memberName}`,
    `📋 بوارە نوێکراوەکان: ${fieldsSummary}`,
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

// ─── Automated Admin WhatsApp Notifications for Member Task Activities ────────

export function formatActivityDateTime(raw?: string | Date): { date: string; time: string; dateTime: string } {
  return formatKurdishDateTime(raw);
}

async function resolveMainAdminWhatsAppRecipient(): Promise<{ phone: string; recipientId: string; recipientName: string }> {
  const envPhone = String(process.env.ADMIN_WHATSAPP_PHONE || process.env.SUPER_ADMIN_WHATSAPP_PHONE || '').trim();
  if (envPhone) {
    return { phone: envPhone, recipientId: 'admin_env', recipientName: 'Main Admin' };
  }
  try {
    if (isDbConnected()) {
      const MemberAccount = (await import('../models/MemberAccount')).default;
      const User = (await import('../models/User')).default;
      const adminMember: any = await MemberAccount.findOne({ role: 'admin', isActive: { $ne: false } })
        .select('_id name phone')
        .lean();
      if (adminMember?.phone && String(adminMember.phone).trim()) {
        return {
          phone: String(adminMember.phone).trim(),
          recipientId: String(adminMember._id || 'admin_1'),
          recipientName: String(adminMember.name || 'Main Admin'),
        };
      }
      const adminUser: any = await User.findOne({ role: 'admin' }).select('_id name phone').lean();
      if (adminUser?.phone && String(adminUser.phone).trim()) {
        return {
          phone: String(adminUser.phone).trim(),
          recipientId: String(adminUser._id || 'admin_1'),
          recipientName: String(adminUser.name || 'Main Admin'),
        };
      }
    } else {
      const { memberStore } = await import('../memberStore');
      const { memoryStore } = await import('../memoryStore');
      const adminMember = memberStore.getAllAccounts().find((a) => a.role === 'admin' && a.isActive !== false && a.phone?.trim());
      if (adminMember?.phone) {
        return { phone: adminMember.phone.trim(), recipientId: adminMember._id, recipientName: adminMember.name || 'Main Admin' };
      }
      const adminUser = memoryStore.getAllUsers().find((u) => u.role === 'admin' && u.phone?.trim());
      if (adminUser?.phone) {
        return { phone: adminUser.phone.trim(), recipientId: adminUser._id || 'admin_1', recipientName: adminUser.name || 'Main Admin' };
      }
    }
  } catch (err) {
    console.warn('[MemberActivityWhatsApp] Could not resolve admin record phone:', err);
  }
  const linkedStatus = getLinkedWhatsAppStatus();
  return {
    phone: String(linkedStatus.connectedPhone || linkedStatus.defaultSenderPhone || '').trim(),
    recipientId: 'admin_1',
    recipientName: 'Main Admin',
  };
}

async function resolveEmployeePhone(actorId?: string, actorEmail?: string): Promise<string> {
  const cleanId = String(actorId || '').trim();
  const cleanEmail = String(actorEmail || '').trim().toLowerCase();
  try {
    if (isDbConnected()) {
      const MemberAccount = (await import('../models/MemberAccount')).default;
      const User = (await import('../models/User')).default;
      let acc: any = null;
      if (cleanId && mongoose.Types.ObjectId.isValid(cleanId)) {
        acc = await MemberAccount.findById(cleanId).select('phone').lean();
      }
      if (!acc && cleanEmail) {
        acc = await MemberAccount.findOne({ email: cleanEmail }).select('phone').lean();
      }
      if (acc?.phone) return String(acc.phone).trim();
      if (cleanId && mongoose.Types.ObjectId.isValid(cleanId)) {
        const u: any = await User.findById(cleanId).select('phone').lean();
        if (u?.phone) return String(u.phone).trim();
      }
      if (cleanEmail) {
        const u: any = await User.findOne({ email: cleanEmail }).select('phone').lean();
        if (u?.phone) return String(u.phone).trim();
      }
    } else {
      const { memberStore } = await import('../memberStore');
      const { memoryStore } = await import('../memoryStore');
      const acc = memberStore.getAllAccounts().find(
        (a) => (cleanId && a._id === cleanId) || (cleanEmail && a.email?.toLowerCase() === cleanEmail)
      );
      if (acc?.phone) return String(acc.phone).trim();
      const u = memoryStore.getAllUsers().find(
        (x) => (cleanId && x._id === cleanId) || (cleanEmail && x.email?.toLowerCase() === cleanEmail)
      );
      if (u?.phone) return String(u.phone).trim();
    }
  } catch {}
  return '';
}

const SUBMITTED_FIELD_LABELS: Record<string, string> = {
  productTitle: 'ناوی کاڵا',
  price: 'نرخی کاڵا',
  amount: 'بڕی پارە',
  currency: 'دراو',
  weight: 'کێش (کیلۆگرام)',
  cbm: 'قەبارە (مەتر سێجا)',
  quantity: 'بڕ',
  supplierName: 'ناوی دابینکەر',
  supplierLink: 'بەستەری دابینکەر / کاڵا',
  shippingInfo: 'زانیاری گواستنەوە',
  specifications: 'تایبەتمەندییەکان',
  trackingCode: 'کۆدی شوێنکەوتن',
  customerName: 'ناوی کڕیار',
  customerPhone: 'ژمارەی تەلەفۆنی کڕیار',
  deliveryAddress: 'ناونیشانی گەیاندن',
  proofImage: 'وێنە / هاوپێچ',
  note: 'تێبینی',
  completionNotes: 'تێبینی تەواوکردن',
};

const formatRoleLabel = (role?: string): string => formatKurdishRole(role);

export function buildTaskAcceptedWhatsAppMessage(params: {
  employeeName: string;
  employeePhone?: string;
  employeeRole: string;
  taskId: string;
  acceptedAt?: string | Date;
}): string {
  const { date, time } = formatActivityDateTime(params.acceptedAt);
  const phoneLine = params.employeePhone?.trim() || 'تۆمار نەکراوە';
  return [
    `📋 *${KURDISH_COMPANY_NAME} | قبوڵکردنی داواکاری*`,
    '',
    `میمبەر: ${params.employeeName}`,
    `ژمارەی تەلەفۆن: ${phoneLine}`,
    `ڕۆڵ: ${formatRoleLabel(params.employeeRole)}`,
    `ژمارەی داواکاری: ${params.taskId}`,
    'دۆخ: قبوڵکرا',
    `بەروار: ${date}`,
    `کات: ${time}`,
  ].join('\n');
}

export function buildTaskResponseSubmittedWhatsAppMessage(params: {
  employeeName: string;
  employeePhone?: string;
  taskId: string;
  submittedForm: Record<string, any>;
  orderProductName?: string;
  orderQuantity?: number;
  orderLink?: string;
  submittedAt?: string | Date;
  taskUrl?: string;
}): string {
  const { dateTime } = formatActivityDateTime(params.submittedAt);
  const phoneLine = params.employeePhone?.trim() || 'تۆمار نەکراوە';
  const f = params.submittedForm || {};

  const fieldLines: string[] = [];
  const pushIfPresent = (label: string, val: unknown) => {
    if (val === undefined || val === null) return;
    const str = String(val).trim();
    if (!str) return;
    fieldLines.push(`${label}: ${str}`);
  };

  pushIfPresent('ناوی کاڵا', f.productTitle || params.orderProductName);
  if (f.price !== undefined && f.price !== null && String(f.price).trim() !== '') {
    fieldLines.push(`نرخی کاڵا: ${Number(f.price).toLocaleString('en-US')}`);
  }
  if (f.weight !== undefined && f.weight !== null && String(f.weight).trim() !== '') {
    fieldLines.push(`کێش: ${f.weight} کیلۆگرام`);
  }
  if (f.cbm !== undefined && f.cbm !== null && String(f.cbm).trim() !== '') {
    fieldLines.push(`قەبارە: ${f.cbm} مەتر سێجا`);
  }
  if (f.amount !== undefined && f.amount !== null && Number(f.amount) > 0) {
    fieldLines.push(
      `بڕی پارە: ${Number(f.amount).toLocaleString('en-US')}${f.currency ? ` ${formatKurdishCurrency(f.currency)}` : ''}`
    );
  } else if (f.currency && String(f.currency).trim()) {
    fieldLines.push(`دراو: ${formatKurdishCurrency(String(f.currency).trim())}`);
  }
  if (f.quantity !== undefined && f.quantity !== null && Number(f.quantity) > 0) {
    fieldLines.push(`بڕ: ${f.quantity}`);
  } else if (params.orderQuantity && Number(params.orderQuantity) > 0) {
    fieldLines.push(`بڕ: ${params.orderQuantity}`);
  }
  pushIfPresent('ناوی دابینکەر', f.supplierName);
  pushIfPresent('بەستەری دابینکەر', f.supplierLink);
  pushIfPresent('بەستەری کاڵا', params.orderLink && params.orderLink !== f.supplierLink ? params.orderLink : '');
  pushIfPresent('زانیاری گواستنەوە', f.shippingInfo);
  pushIfPresent('تایبەتمەندییەکان', f.specifications);
  pushIfPresent('کۆدی شوێنکەوتن', f.trackingCode);
  pushIfPresent('ناوی کڕیار', f.customerName);
  pushIfPresent('تەلەفۆنی کڕیار', f.customerPhone);
  pushIfPresent('ناونیشانی گەیاندن', f.deliveryAddress);

  if (f.proofImage && String(f.proofImage).trim()) {
    const imgStr = String(f.proofImage).trim();
    if (/^https?:\/\//i.test(imgStr)) {
      fieldLines.push(`بەستەری هاوپێچ: ${imgStr}`);
    } else if (/^data:image\//i.test(imgStr)) {
      fieldLines.push('هاوپێچ: وێنە بارکراوە (لە پانێڵی بەڕێوەبەرەوە بیبینە)');
    }
  }

  const notesParts = [String(f.note || '').trim(), String(f.completionNotes || '').trim()].filter(Boolean);
  const lines = [
    `✅ *${KURDISH_COMPANY_NAME} | تەواوکردنی داواکاری*`,
    '',
    `میمبەر: ${params.employeeName}`,
    `ژمارەی تەلەفۆن: ${phoneLine}`,
    `ژمارەی داواکاری: ${params.taskId}`,
    '',
    '*زانیارییە نێردراوەکان:*',
    '',
    ...(fieldLines.length > 0 ? fieldLines : ['(وەڵام پاشەکەوت کرا)']),
  ];

  if (notesParts.length > 0) {
    lines.push('', '*تێبینی:*', notesParts.join('\n'));
  }

  lines.push('', `کاتی ناردن: ${dateTime}`);
  if (params.taskUrl) {
    lines.push(`بەستەر: ${params.taskUrl}`);
  }

  return lines.join('\n');
}

export function buildTaskResponseUpdatedWhatsAppMessage(params: {
  employeeName: string;
  employeePhone?: string;
  taskId: string;
  modifiedFields: string[];
  previousValues?: Record<string, any>;
  updatedValues?: Record<string, any>;
  updatedAt?: string | Date;
  taskUrl?: string;
}): string {
  const { dateTime } = formatActivityDateTime(params.updatedAt);
  const changedLines = params.modifiedFields
    .map((key) => {
      const label = SUBMITTED_FIELD_LABELS[key] || key;
      const prevRaw = params.previousValues?.[key];
      const nextRaw = params.updatedValues?.[key];
      const prevStr = prevRaw !== undefined && prevRaw !== null && String(prevRaw).trim() !== '' ? String(prevRaw).trim() : '(بەتاڵ)';
      const nextStr = nextRaw !== undefined && nextRaw !== null && String(nextRaw).trim() !== '' ? String(nextRaw).trim() : '(بەتاڵ)';
      if (key === 'proofImage') {
        return `${label}: نوێ کرایەوە (لە پانێڵی بەڕێوەبەرەوە بیبینە)`;
      }
      if (key === 'currency') {
        return `${label}: ${formatKurdishCurrency(prevStr)} ← ${formatKurdishCurrency(nextStr)}`;
      }
      return `${label}: ${prevStr} ← ${nextStr}`;
    })
    .filter(Boolean);

  const lines = [
    `📝 *${KURDISH_COMPANY_NAME} | نوێکردنەوەی وەڵام*`,
    '',
    `میمبەر: ${params.employeeName}`,
    ...(params.employeePhone?.trim() ? [`ژمارەی تەلەفۆن: ${params.employeePhone.trim()}`] : []),
    `ژمارەی داواکاری: ${params.taskId}`,
    '',
    '*زانیارییە نوێکراوەکان:*',
    '',
    ...(changedLines.length > 0 ? changedLines : ['وردەکارییەکانی وەڵام نوێ کرانەوە']),
    '',
    `کاتی نوێکردنەوە: ${dateTime}`,
  ];
  if (params.taskUrl) {
    lines.push(`بەستەر: ${params.taskUrl}`);
  }
  return lines.join('\n');
}

// Controlled in-process retry queue for temporary WhatsApp disconnections (never blocks task actions)
const ACTIVITY_RETRY_DELAYS_MS = [15000, 45000];
const activeActivityRetries = new Set<string>();
const TRANSIENT_WHATSAPP_CODES = new Set(['WHATSAPP_NOT_CONNECTED', 'TIMEOUT', 'NETWORK', 'SEND_FAILED']);

function scheduleActivityRetry(params: {
  eventKey: string;
  orderId: string;
  orderCode: string;
  recipientId: string;
  recipientName: string;
  recipientPhoneRaw: string;
  messageText: string;
  attempt: number;
}) {
  // Never auto-retry manual reminders or disabled task-acceptance notifications
  if (
    String(params.eventKey || '').startsWith('mact_acc_') ||
    String(params.eventKey || '').startsWith('mrem_')
  ) {
    return;
  }
  if (params.attempt > ACTIVITY_RETRY_DELAYS_MS.length) return;
  if (activeActivityRetries.has(params.eventKey)) return;
  activeActivityRetries.add(params.eventKey);
  const delayMs = ACTIVITY_RETRY_DELAYS_MS[params.attempt - 1];
  setTimeout(async () => {
    try {
      const existing = await findLogByEventKey(params.eventKey);
      if (existing && existing.status === 'sent') return;
      const result = await sendSingleUpdateWhatsAppMessage({
        eventKey: params.eventKey,
        orderId: params.orderId,
        orderCode: params.orderCode,
        recipientId: params.recipientId,
        recipientName: params.recipientName,
        recipientPhoneRaw: params.recipientPhoneRaw,
        messageText: params.messageText,
        isRetry: true,
      });
      if (!result.sent && params.attempt < ACTIVITY_RETRY_DELAYS_MS.length) {
        activeActivityRetries.delete(params.eventKey);
        scheduleActivityRetry({ ...params, attempt: params.attempt + 1 });
        return;
      }
    } catch {}
    activeActivityRetries.delete(params.eventKey);
  }, delayMs).unref?.();
}

async function dispatchAdminActivityNotification(params: {
  eventKey: string;
  orderId: string;
  orderCode: string;
  messageText: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  // Check idempotency BEFORE calling WhatsApp — duplicates & refreshes never re-send
  const existing = await findLogByEventKey(params.eventKey);
  if (existing && existing.status === 'sent') {
    return {
      triggered: false,
      sent: true,
      duplicate: true,
      channel: existing.channel,
      recipientPhone: existing.recipientPhone,
      messagePreview: params.messageText,
    };
  }

  const adminTarget = await resolveMainAdminWhatsAppRecipient();
  const result = await sendSingleUpdateWhatsAppMessage({
    eventKey: params.eventKey,
    orderId: params.orderId,
    orderCode: params.orderCode,
    recipientId: adminTarget.recipientId,
    recipientName: adminTarget.recipientName,
    recipientPhoneRaw: adminTarget.phone,
    messageText: params.messageText,
  });

  if (!result.sent && !result.duplicate) {
    const logAfter = await findLogByEventKey(params.eventKey);
    const code = String(logAfter?.errorCode || '');
    if (TRANSIENT_WHATSAPP_CODES.has(code)) {
      await updateLog(params.eventKey, { status: 'pending' });
      scheduleActivityRetry({
        eventKey: params.eventKey,
        orderId: params.orderId,
        orderCode: params.orderCode,
        recipientId: adminTarget.recipientId,
        recipientName: adminTarget.recipientName,
        recipientPhoneRaw: adminTarget.phone,
        messageText: params.messageText,
        attempt: 1,
      });
    }
  }
  return result;
}

export async function notifyAdminOnTaskAccepted(_params: {
  orderId: string;
  orderCode: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  employeeRole: string;
  acceptedAt: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  // Intentionally disabled: Member Order acceptance must NOT send WhatsApp notifications or queue pending logs.
  return {
    triggered: false,
    sent: false,
    channel: 'none',
    messagePreview: '',
  };
}

export async function notifyAdminOnTaskResponseSubmitted(params: {
  orderId: string;
  orderCode: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  submittedForm: Record<string, any>;
  orderProductName?: string;
  orderQuantity?: number;
  orderLink?: string;
  submittedAt: string;
  taskUrl?: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  const employeePhone = await resolveEmployeePhone(params.employeeId, params.employeeEmail);
  const eventKey = `mact_sub_${crypto
    .createHash('sha256')
    .update(`${params.orderId}|${params.employeeId}|${params.submittedAt}`)
    .digest('hex')
    .slice(0, 22)}`;
  const messageText = buildTaskResponseSubmittedWhatsAppMessage({
    employeeName: params.employeeName,
    employeePhone,
    taskId: params.orderCode,
    submittedForm: params.submittedForm,
    orderProductName: params.orderProductName,
    orderQuantity: params.orderQuantity,
    orderLink: params.orderLink,
    submittedAt: params.submittedAt,
    taskUrl: params.taskUrl,
  });
  return dispatchAdminActivityNotification({
    eventKey,
    orderId: params.orderId,
    orderCode: params.orderCode,
    messageText,
  });
}

export async function notifyAdminOnTaskResponseUpdated(params: {
  orderId: string;
  orderCode: string;
  editVersion: number;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  modifiedFields: string[];
  previousValues?: Record<string, any>;
  updatedValues?: Record<string, any>;
  updatedAt: string;
  taskUrl?: string;
}): Promise<MemberOrderUpdateNotificationResult> {
  const employeePhone = await resolveEmployeePhone(params.employeeId, params.employeeEmail);
  const eventKey = `mact_upd_${crypto
    .createHash('sha256')
    .update(`${params.orderId}|${params.employeeId}|v${params.editVersion}`)
    .digest('hex')
    .slice(0, 22)}`;
  const messageText = buildTaskResponseUpdatedWhatsAppMessage({
    employeeName: params.employeeName,
    employeePhone,
    taskId: params.orderCode,
    modifiedFields: params.modifiedFields,
    previousValues: params.previousValues,
    updatedValues: params.updatedValues,
    updatedAt: params.updatedAt,
    taskUrl: params.taskUrl,
  });
  return dispatchAdminActivityNotification({
    eventKey,
    orderId: params.orderId,
    orderCode: params.orderCode,
    messageText,
  });
}

export async function getRecentMemberActivityNotificationLogs(limit = 20): Promise<IMemberOrderWhatsAppLog[]> {
  const max = Math.max(1, Math.min(100, Number(limit) || 20));
  if (isDbConnected()) {
    return MemberOrderWhatsAppLog.find({ eventKey: /^mact_/ })
      .sort({ createdAt: -1 })
      .limit(max)
      .lean();
  }
  return readLocalLogs()
    .filter((l) => String(l.eventKey || '').startsWith('mact_'))
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, max);
}
