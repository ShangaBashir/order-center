import { isFeatureOn } from '../utils/featureFlags';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Customer from '../models/Customer';
import OrderStatusNotificationLog, {
  IOrderStatusNotificationLog,
  OrderNotificationChannel,
  OrderNotificationStatus,
} from '../models/OrderStatusNotificationLog';
import { memoryStore } from '../memoryStore';
import { normId, phoneKey } from '../utils/orderAccess';
import {
  formatCustomerWhatsAppPhone,
  getWhatsAppCloudConfig,
  isWhatsAppCloudConfigured,
} from './whatsappCloudService';
import {
  KURDISH_COMPANY_NAME,
  formatKurdishDateTime,
  formatKurdishOrderStatus,
} from '../utils/kurdishWhatsApp';
import {
  getLinkedWhatsAppStatus,
  isLinkedWhatsAppConnected,
  sendTextMessageViaLinkedWhatsApp,
} from './whatsappWebService';

const isDbConnected = () => mongoose.connection.readyState === 1;
const LOCAL_LOG_FILE = path.join(__dirname, '../../data/order_status_whatsapp_logs.json');
const SEND_TIMEOUT_MS = 10000;
const DUPLICATE_TRANSITION_WINDOW_MS = 5000;

export const SUPPORTED_ORDER_NOTIFICATION_STATUSES = [
  'Purchased',
  'Received in Warehouse',
  'Dispatched from Warehouse',
  'Arrived',
  'Done',
] as const;

export type SupportedOrderNotificationStatus = (typeof SUPPORTED_ORDER_NOTIFICATION_STATUSES)[number];

const SUPPORTED_STATUS_SET = new Set<string>(SUPPORTED_ORDER_NOTIFICATION_STATUSES);

const STATUS_KURDISH_LABELS: Record<SupportedOrderNotificationStatus, string> = {
  Purchased: 'کڕدرا',
  'Received in Warehouse': 'گەیشتە کۆگا',
  'Dispatched from Warehouse': 'لە کۆگاوە نێردرا',
  Arrived: 'گەیشت',
  Done: 'تەواو بوو',
};

export function normalizeOrderNotificationStatus(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'purchased' || lower === 'pending') return 'Purchased';
  if (lower === 'received in warehouse' || lower === 'in office' || lower === 'in warehouse') {
    return 'Received in Warehouse';
  }
  if (lower === 'dispatched from warehouse' || lower === 'dispatched' || lower === 'in transit' || lower === 'shipped') {
    return 'Dispatched from Warehouse';
  }
  if (lower === 'arrived') return 'Arrived';
  if (lower === 'done' || lower === 'delivered' || lower === 'completed') return 'Done';
  if (lower === 'canceled' || lower === 'cancelled') return 'Canceled';
  return trimmed;
}

export function isSupportedNotificationStatus(status: string): status is SupportedOrderNotificationStatus {
  return SUPPORTED_STATUS_SET.has(status);
}

export function formatOrderStatusUpdateDate(raw?: string | Date): string {
  return formatKurdishDateTime(raw).dateTime;
}

export function buildOrderStatusWhatsAppMessage(params: {
  orderNumber: string;
  newStatus: SupportedOrderNotificationStatus;
  updatedAt?: string | Date;
  customerName?: string;
}): string {
  const orderNumber = String(params.orderNumber || '').trim();
  const kuStatus = STATUS_KURDISH_LABELS[params.newStatus] || formatKurdishOrderStatus(params.newStatus);
  const formattedDate = formatOrderStatusUpdateDate(params.updatedAt);
  const greetingName = String(params.customerName || '').trim();
  const greetingLine = greetingName ? `بەڕێز ${greetingName}` : 'بەڕێز کڕیاری خۆشەویست';

  if (params.newStatus === 'Arrived') {
    return [
      `📦 *${KURDISH_COMPANY_NAME} | گەیشتنی کاڵا*`,
      '',
      greetingLine,
      '',
      `کاڵاکەی داواکاریی ژمارە ${orderNumber} گەیشتووە.`,
      '',
      `📅 بەروار: ${formattedDate}`,
      '',
      'سوپاس بۆ متمانەتان.',
    ].join('\n');
  }

  return [
    `📦 *${KURDISH_COMPANY_NAME} | نوێکردنەوەی دۆخی داواکاری*`,
    '',
    greetingLine,
    '',
    'ئاگادارتان دەکەینەوە کە دۆخی داواکارییەکەتان نوێ کرایەوە.',
    '',
    `📋 ژمارەی داواکاری: ${orderNumber}`,
    `📍 دۆخی نوێ: ${kuStatus}`,
    `📅 بەرواری نوێکردنەوە: ${formattedDate}`,
    '',
    'سوپاس بۆ متمانەتان.',
  ].join('\n');
}

// ─── Local JSON fallback storage (for local/in-memory mode) ──────────────────

let localLogsCache: IOrderStatusNotificationLog[] | null = null;

function readLocalLogs(): IOrderStatusNotificationLog[] {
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

function writeLocalLogs(list: IOrderStatusNotificationLog[]): void {
  localLogsCache = list;
  try {
    const dir = path.dirname(LOCAL_LOG_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_LOG_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist order status WhatsApp notification logs:', err);
  }
}

// In-process duplicate protection
const inFlightTransitionKeys = new Set<string>();
const recentTransitionTimestamps = new Map<string, number>();

function cleanupRecentTransitions(now: number): void {
  if (recentTransitionTimestamps.size < 200) return;
  for (const [k, ts] of recentTransitionTimestamps.entries()) {
    if (now - ts > DUPLICATE_TRANSITION_WINDOW_MS * 4) {
      recentTransitionTimestamps.delete(k);
    }
  }
}

export function buildStatusChangeEventId(params: {
  orderId: string;
  previousStatus: string;
  newStatus: string;
  statusUpdatedAt: string;
  explicitEventId?: string;
}): string {
  const explicit = String(params.explicitEventId || '').trim();
  if (explicit) {
    const digest = crypto
      .createHash('sha256')
      .update(`${params.orderId}|${params.previousStatus}|${params.newStatus}|${explicit}`)
      .digest('hex')
      .slice(0, 24);
    return `osn_${digest}`;
  }
  const digest = crypto
    .createHash('sha256')
    .update(`${params.orderId}|${params.previousStatus}|${params.newStatus}|${params.statusUpdatedAt}`)
    .digest('hex')
    .slice(0, 24);
  return `osn_${digest}`;
}

async function createPendingNotificationLog(
  entry: Omit<IOrderStatusNotificationLog, '_id' | 'createdAt' | 'updatedAt'>
): Promise<{ created: true; record: IOrderStatusNotificationLog } | { created: false; duplicate: true }> {
  if (isDbConnected()) {
    try {
      const doc = await new OrderStatusNotificationLog(entry).save();
      return { created: true, record: doc.toObject() };
    } catch (err: any) {
      if (err?.code === 11000) {
        return { created: false, duplicate: true };
      }
      throw err;
    }
  }

  const list = readLocalLogs();
  if (list.some((item) => item.eventId === entry.eventId)) {
    return { created: false, duplicate: true };
  }
  const nowIso = new Date().toISOString();
  const record: IOrderStatusNotificationLog = {
    _id: `osnlog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...entry,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  writeLocalLogs([record, ...list.slice(0, 999)]);
  return { created: true, record };
}

async function updateNotificationLog(
  eventId: string,
  patch: Partial<IOrderStatusNotificationLog>
): Promise<void> {
  try {
    if (isDbConnected()) {
      await OrderStatusNotificationLog.updateOne({ eventId }, { $set: patch });
      return;
    }
    const list = readLocalLogs();
    const idx = list.findIndex((item) => item.eventId === eventId);
    if (idx === -1) return;
    const next = [...list];
    next[idx] = {
      ...next[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    writeLocalLogs(next);
  } catch (err) {
    console.error('Failed to update order status WhatsApp notification log:', err);
  }
}

export async function getOrderStatusNotificationLogs(orderId?: string): Promise<IOrderStatusNotificationLog[]> {
  if (isDbConnected()) {
    const filter = orderId ? { orderId } : {};
    return await OrderStatusNotificationLog.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  }
  const list = readLocalLogs();
  const filtered = orderId ? list.filter((l) => l.orderId === orderId) : list;
  return filtered.slice(0, 100);
}

// ─── Customer resolution from the existing customer database ─────────────────

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function resolveCustomerForOrder(order: any): Promise<any | null> {
  const cid = normId(order?.customerId);
  if (cid) {
    if (isDbConnected()) {
      const exact = new RegExp(`^${escapeRegex(cid)}$`, 'i');
      const byCid = await Customer.findOne({ customerId: exact }).lean();
      if (byCid) return byCid;
      if (mongoose.Types.ObjectId.isValid(cid)) {
        const byObjId = await Customer.findById(cid).lean();
        if (byObjId) return byObjId;
      }
    } else {
      const mem = memoryStore.findCustomerById(cid);
      if (mem) return mem;
    }
  }

  // Fallback only when order has no customerId: unambiguous match by phone or email in customer directory
  const ordPhoneKey = phoneKey(order?.phone);
  const ordEmail = String(order?.email || '').trim().toLowerCase();
  if (ordPhoneKey.length < 7 && !ordEmail) return null;

  let candidateCustomers: any[] = [];
  if (isDbConnected()) {
    const orClauses: any[] = [];
    if (ordEmail) {
      orClauses.push({ email: new RegExp(`^${escapeRegex(ordEmail)}$`, 'i') });
    }
    if (ordPhoneKey.length >= 7) {
      const tailRegex = new RegExp(`${escapeRegex(ordPhoneKey.slice(-7))}\\D*$`);
      orClauses.push({ phone: tailRegex }, { secondaryPhone: tailRegex });
    }
    candidateCustomers = orClauses.length > 0 ? await Customer.find({ $or: orClauses }).limit(10).lean() : [];
  } else {
    candidateCustomers = memoryStore.getAllCustomers();
  }

  const matches = candidateCustomers.filter((c: any) => {
    const custPhones = [c.phone, c.secondaryPhone].map(phoneKey).filter((p) => p.length >= 7);
    const custEmail = String(c.email || '').trim().toLowerCase();
    return (
      (ordPhoneKey.length >= 7 && custPhones.includes(ordPhoneKey)) ||
      (Boolean(ordEmail) && custEmail === ordEmail)
    );
  });

  return matches.length === 1 ? matches[0] : null;
}

// ─── Secondary Meta WhatsApp Cloud API sender (used only if configured & linked WA is offline) ──

async function sendViaWhatsAppCloudApi(params: {
  recipientPhone: string;
  orderNumber: string;
  newStatus: SupportedOrderNotificationStatus;
  updatedAtFormatted: string;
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

  const templateName = (process.env.WHATSAPP_ORDER_STATUS_TEMPLATE_NAME || '').trim();
  const templateLang = (process.env.WHATSAPP_ORDER_STATUS_TEMPLATE_LANG || cfg.templateLanguage || 'en_US').trim();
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
                { type: 'text', text: params.newStatus },
                { type: 'text', text: params.updatedAtFormatted },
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

export interface OrderStatusNotificationResult {
  triggered: boolean;
  status: 'skipped' | 'duplicate' | OrderNotificationStatus;
  eventId?: string;
  reason?: string;
  whatsappMessageId?: string;
}

/**
 * Triggers an automatic Kurdish Sorani WhatsApp notification to the customer associated with an order
 * after a genuine, successfully saved status change.
 *
 * Guarantees:
 * - Never throws or reverses a saved order status.
 * - Sends at most once per unique status-change event.
 * - Reuses the existing authenticated WhatsApp session (+964 751 194 6651) without creating a second connection.
 * - Explicitly logs pending -> sent / failed (never silently claims sent when disconnected).
 */
export async function notifyCustomerOnOrderStatusChange(params: {
  order: any;
  previousStatus: string;
  newStatus: string;
  updatedAt?: string | Date;
  triggeredBy?: string;
  explicitEventId?: string;
}): Promise<OrderStatusNotificationResult> {
  try {
    // Switch: whatsappMessaging (off: no message, no log row)
    if (!(await isFeatureOn('whatsappMessaging'))) {
      return { triggered: false, status: 'skipped', reason: 'FEATURE_DISABLED' };
    }
    const order = params.order;
    const orderId = String(order?.orderId || '').trim();
    if (!order || !orderId) {
      return { triggered: false, status: 'skipped', reason: 'MISSING_ORDER' };
    }

    const prevNorm = normalizeOrderNotificationStatus(params.previousStatus);
    const nextNorm = normalizeOrderNotificationStatus(params.newStatus);

    // Must be an actual change to one of the 5 supported statuses
    if (!nextNorm || prevNorm === nextNorm) {
      return { triggered: false, status: 'skipped', reason: 'STATUS_UNCHANGED' };
    }
    if (!isSupportedNotificationStatus(nextNorm)) {
      return { triggered: false, status: 'skipped', reason: 'UNSUPPORTED_STATUS' };
    }

    const nowMs = Date.now();
    cleanupRecentTransitions(nowMs);
    const transitionKey = `${orderId.toLowerCase()}|${prevNorm}|${nextNorm}`;

    // Prevent concurrent or back-to-back duplicate backend requests for the exact same transition
    if (inFlightTransitionKeys.has(transitionKey)) {
      return { triggered: false, status: 'duplicate', reason: 'TRANSITION_IN_FLIGHT' };
    }
    const lastSentAt = recentTransitionTimestamps.get(transitionKey);
    if (lastSentAt && nowMs - lastSentAt < DUPLICATE_TRANSITION_WINDOW_MS) {
      return { triggered: false, status: 'duplicate', reason: 'DUPLICATE_REQUEST_WINDOW' };
    }

    const latestHistoryEntry = Array.isArray(order.statusHistory) && order.statusHistory.length > 0
      ? order.statusHistory[order.statusHistory.length - 1]
      : null;
    const updatedAtDate = params.updatedAt || latestHistoryEntry?.date || order.updatedAt || new Date();
    const statusUpdatedAtIso =
      updatedAtDate instanceof Date
        ? updatedAtDate.toISOString()
        : new Date(updatedAtDate).toISOString();

    const eventId = buildStatusChangeEventId({
      orderId,
      previousStatus: prevNorm,
      newStatus: nextNorm,
      statusUpdatedAt: statusUpdatedAtIso,
      explicitEventId: params.explicitEventId,
    });

    // Resolve customer profile associated with this order
    const customer = await resolveCustomerForOrder(order);
    if (!customer) {
      return { triggered: false, status: 'skipped', eventId, reason: 'NO_ASSOCIATED_CUSTOMER' };
    }

    // Check customer eligibility (archived or explicitly opted out customers do not receive notifications)
    if (
      customer.archived === true ||
      customer.whatsappOptOut === true ||
      customer.notificationsEnabled === false
    ) {
      return { triggered: false, status: 'skipped', eventId, reason: 'CUSTOMER_INELIGIBLE' };
    }

    const rawCustomerPhone = String(customer.phone || customer.secondaryPhone || '').trim();
    const phoneCheck = formatCustomerWhatsAppPhone(rawCustomerPhone);
    if (!phoneCheck.ok) {
      await createPendingNotificationLog({
        eventId,
        orderId,
        orderDbId: String(order._id || ''),
        customerId: String(customer.customerId || order.customerId || ''),
        customerName: String(customer.name || order.customerName || ''),
        recipientPhone: rawCustomerPhone,
        previousStatus: prevNorm,
        newStatus: nextNorm,
        channel: 'none',
        status: 'failed',
        whatsappMessageId: '',
        senderPhone: '',
        templateName: '',
        errorCode: 'INVALID_CUSTOMER_PHONE',
        errorMessage: phoneCheck.message,
        triggeredBy: String(params.triggeredBy || ''),
        statusUpdatedAt: statusUpdatedAtIso,
        sentAt: '',
      });
      return { triggered: true, status: 'failed', eventId, reason: 'INVALID_CUSTOMER_PHONE' };
    }

    inFlightTransitionKeys.add(transitionKey);
    try {
      // Create persistent pending log record first — unique eventId guarantees <= 1 send per event
      const pending = await createPendingNotificationLog({
        eventId,
        orderId,
        orderDbId: String(order._id || ''),
        customerId: String(customer.customerId || order.customerId || ''),
        customerName: String(customer.name || order.customerName || ''),
        recipientPhone: phoneCheck.e164Digits,
        previousStatus: prevNorm,
        newStatus: nextNorm,
        channel: isLinkedWhatsAppConnected()
          ? 'linked_whatsapp'
          : isWhatsAppCloudConfigured()
            ? 'whatsapp_cloud'
            : 'none',
        status: 'pending',
        whatsappMessageId: '',
        senderPhone: '',
        templateName: '',
        errorCode: '',
        errorMessage: '',
        triggeredBy: String(params.triggeredBy || ''),
        statusUpdatedAt: statusUpdatedAtIso,
        sentAt: '',
      });

      if (!pending.created) {
        return { triggered: false, status: 'duplicate', eventId, reason: 'EVENT_ALREADY_PROCESSED' };
      }

      const messageText = buildOrderStatusWhatsAppMessage({
        orderNumber: orderId,
        newStatus: nextNorm,
        updatedAt: statusUpdatedAtIso,
        customerName: String(customer.name || order.customerName || ''),
      });

      let channel: OrderNotificationChannel = 'none';

      // Path 1: Existing connected Order Center linked WhatsApp number (+964 751 194 6651)
      if (isLinkedWhatsAppConnected()) {
        channel = 'linked_whatsapp';
        const sendResult = await withTimeout(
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

        if (sendResult.ok) {
          recentTransitionTimestamps.set(transitionKey, Date.now());
          await updateNotificationLog(eventId, {
            channel,
            status: 'sent',
            whatsappMessageId: sendResult.whatsappMessageId,
            senderPhone: sendResult.senderPhone,
            sentAt: new Date().toISOString(),
            errorCode: '',
            errorMessage: '',
          });
          console.log(
            `[OrderStatusWhatsApp] Sent (${orderId}: ${prevNorm} -> ${nextNorm}) to +${phoneCheck.e164Digits} via ${sendResult.senderPhone} (id=${sendResult.whatsappMessageId})`
          );
          return {
            triggered: true,
            status: 'sent',
            eventId,
            whatsappMessageId: sendResult.whatsappMessageId,
          };
        }

        await updateNotificationLog(eventId, {
          channel,
          status: 'failed',
          errorCode: sendResult.code,
          errorMessage: sendResult.message,
        });
        console.warn(
          `[OrderStatusWhatsApp] Failed (${orderId}: ${prevNorm} -> ${nextNorm}) to +${phoneCheck.e164Digits}: ${sendResult.code} - ${sendResult.message}`
        );
        return {
          triggered: true,
          status: 'failed',
          eventId,
          reason: sendResult.code,
        };
      }

      // Path 2: Official Meta WhatsApp Cloud API (when configured and linked WhatsApp is offline)
      if (isWhatsAppCloudConfigured()) {
        channel = 'whatsapp_cloud';
        const cloudResult = await withTimeout(
          sendViaWhatsAppCloudApi({
            recipientPhone: phoneCheck.e164Digits,
            orderNumber: orderId,
            newStatus: nextNorm,
            updatedAtFormatted: formatOrderStatusUpdateDate(statusUpdatedAtIso),
            text: messageText,
          }),
          SEND_TIMEOUT_MS,
          {
            ok: false as const,
            code: 'WHATSAPP_SEND_TIMEOUT',
            message: 'WhatsApp Cloud API notification timed out.',
          }
        );

        if (cloudResult.ok) {
          recentTransitionTimestamps.set(transitionKey, Date.now());
          await updateNotificationLog(eventId, {
            channel,
            status: 'sent',
            whatsappMessageId: cloudResult.whatsappMessageId,
            templateName: cloudResult.templateName,
            sentAt: new Date().toISOString(),
            errorCode: '',
            errorMessage: '',
          });
          return {
            triggered: true,
            status: 'sent',
            eventId,
            whatsappMessageId: cloudResult.whatsappMessageId,
          };
        }

        await updateNotificationLog(eventId, {
          channel,
          status: 'failed',
          errorCode: cloudResult.code,
          errorMessage: cloudResult.message,
        });
        return {
          triggered: true,
          status: 'failed',
          eventId,
          reason: cloudResult.code,
        };
      }

      // Disconnected: explicitly record failed — never silently claim sent
      const linkedStatus = getLinkedWhatsAppStatus();
      const disconnectMsg = `WhatsApp (${linkedStatus.defaultSenderPhone}) is currently disconnected (state: ${linkedStatus.state}).`;
      await updateNotificationLog(eventId, {
        channel: 'none',
        status: 'failed',
        errorCode: 'WHATSAPP_NOT_CONNECTED',
        errorMessage: disconnectMsg,
      });
      console.warn(`[OrderStatusWhatsApp] Skipped/Failed (${orderId}: ${prevNorm} -> ${nextNorm}): ${disconnectMsg}`);
      return {
        triggered: true,
        status: 'failed',
        eventId,
        reason: 'WHATSAPP_NOT_CONNECTED',
      };
    } finally {
      inFlightTransitionKeys.delete(transitionKey);
    }
  } catch (err: any) {
    console.error('[OrderStatusWhatsApp] Unexpected notification error (order status remains saved):', err);
    return {
      triggered: true,
      status: 'failed',
      reason: 'NOTIFICATION_ERROR',
    };
  }
}
