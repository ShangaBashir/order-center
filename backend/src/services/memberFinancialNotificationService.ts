import { isFeatureOn } from '../utils/featureFlags';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import MemberFinancialWhatsAppLog, {
  IMemberFinancialWhatsAppLog,
  MemberFinancialNotificationChannel,
  MemberFinancialNotificationType,
} from '../models/MemberFinancialWhatsAppLog';
import {
  formatMemberWhatsAppPhone,
  formatMemberOrderCreatedDate,
} from './memberOrderNotificationService';
import {
  KURDISH_COMPANY_NAME,
  formatKurdishCurrency,
  formatKurdishDateTime,
} from '../utils/kurdishWhatsApp';
import {
  getWhatsAppCloudConfig,
  isWhatsAppCloudConfigured,
} from './whatsappCloudService';
import {
  getLinkedWhatsAppStatus,
  isLinkedWhatsAppConnected,
  sendTextMessageViaLinkedWhatsApp,
} from './whatsappWebService';

const isDbConnected = () => mongoose.connection.readyState === 1;
const LOCAL_LOG_FILE = path.join(__dirname, '../../data/member_financial_whatsapp_logs.json');
const SEND_TIMEOUT_MS = 10000;

export function formatMoneyAmount(amount: number): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('en-US');
}

// ─── MESSAGE A: Commission Added After a Successful Sale ─────────────────────
export function buildCommissionWhatsAppMessage(params: {
  orderNumber: string;
  amount: number;
  currency: string;
  newBalance: number;
  date?: string | Date;
  memberName?: string;
}): string {
  const orderNumber = String(params.orderNumber || '').trim();
  const amount = formatMoneyAmount(params.amount);
  const currency = formatKurdishCurrency(params.currency);
  const newBalance = formatMoneyAmount(params.newBalance);
  const date = formatKurdishDateTime(params.date).dateTime;
  const greeting = params.memberName?.trim() ? `بەڕێز ${params.memberName.trim()}` : 'بەڕێز میمبەری خۆشەویست';

  return [
    `💰 *${KURDISH_COMPANY_NAME} | زیادکردنی پاداشت*`,
    '',
    greeting,
    '',
    `بڕی ${amount} ${currency} وەک پاداشتی داواکاریی ژمارە ${orderNumber} زیاد کرا بۆ باڵانسەکەت.`,
    '',
    `💳 باڵانسی ئێستات: ${newBalance} ${currency}`,
    `📅 بەروار: ${date}`,
    '',
    'سوپاس بۆ هەوڵ و ماندووبوونت.',
  ].join('\n');
}

// ─── MESSAGE B: Gift / Bonus ──────────────────────────────────────────────────
export function buildGiftWhatsAppMessage(params: {
  memberName: string;
  amount: number;
  currency: string;
  reason: string;
  newBalance: number;
  date?: string | Date;
}): string {
  const memberName = String(params.memberName || '').trim();
  const amount = formatMoneyAmount(params.amount);
  const currency = formatKurdishCurrency(params.currency);
  const reason = String(params.reason || '').trim();
  const newBalance = formatMoneyAmount(params.newBalance);
  const date = formatKurdishDateTime(params.date).dateTime;

  return [
    `🎁 *${KURDISH_COMPANY_NAME} | دیاری و پاداشت*`,
    '',
    `بەڕێز ${memberName}`,
    '',
    'دیارییەکی دارایی بۆ حسابەکەت زیاد کراوە.',
    '',
    `🎁 بڕی دیاری: ${amount} ${currency}`,
    `📝 هۆکار: ${reason}`,
    `💳 باڵانسی ئێستات: ${newBalance} ${currency}`,
    `📅 بەروار: ${date}`,
    '',
    'سوپاس بۆ هاوکاریت.',
  ].join('\n');
}

// MESSAGE C IS EXPLICITLY REMOVED — DO NOT SEND WHATSAPP FOR PARTIAL CASH PAYMENTS.

// ─── MESSAGE D: Manual Balance Deduction ─────────────────────────────────────
export function buildDeductionWhatsAppMessage(params: {
  memberName: string;
  amount: number;
  currency: string;
  reason: string;
  newBalance: number;
  date?: string | Date;
}): string {
  const memberName = String(params.memberName || '').trim();
  const amount = formatMoneyAmount(params.amount);
  const currency = formatKurdishCurrency(params.currency);
  const reason = String(params.reason || '').trim();
  const newBalance = formatMoneyAmount(params.newBalance);
  const date = formatKurdishDateTime(params.date).dateTime;

  return [
    `📋 *${KURDISH_COMPANY_NAME} | نوێکردنەوەی حساب*`,
    '',
    `بەڕێز ${memberName}`,
    '',
    'بڕە پارەیەک لە باڵانسی حسابەکەت کەم کراوەتەوە.',
    '',
    `➖ بڕی کەمکراوە: ${amount} ${currency}`,
    `📝 هۆکار: ${reason}`,
    `💳 باڵانسی ئێستا: ${newBalance} ${currency}`,
    `📅 بەروار: ${date}`,
  ].join('\n');
}

// ─── MESSAGE E: Full Balance Payment ─────────────────────────────────────────
export function buildFullPaymentWhatsAppMessage(params: {
  memberName: string;
  amount: number;
  currency: string;
  date?: string | Date;
}): string {
  const memberName = String(params.memberName || '').trim();
  const amount = formatMoneyAmount(params.amount);
  const currency = formatKurdishCurrency(params.currency);
  const date = formatKurdishDateTime(params.date).dateTime;

  return [
    `✅ *${KURDISH_COMPANY_NAME} | تەواوکردنی پارەدان*`,
    '',
    `بەڕێز ${memberName}`,
    '',
    'هەموو باڵانسی ماوەی حسابەکەت وەک پارەدان تۆمار کراوە.',
    '',
    `💵 بڕی پارەدان: ${amount} ${currency}`,
    `💳 باڵانسی ماوە: 0 ${currency}`,
    `📅 بەروار: ${date}`,
  ].join('\n');
}

export function buildFinancialEventKey(
  messageType: MemberFinancialNotificationType,
  transactionId: string,
  memberId: string
): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${messageType}|${String(transactionId).trim()}|${String(memberId).trim()}`)
    .digest('hex')
    .slice(0, 24);
  return `mfin_${digest}`;
}

// ─── Persistent log storage (MongoDB + local JSON fallback) ──────────────────

let localLogsCache: IMemberFinancialWhatsAppLog[] | null = null;

function readLocalLogs(): IMemberFinancialWhatsAppLog[] {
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

function writeLocalLogs(list: IMemberFinancialWhatsAppLog[]): void {
  localLogsCache = list;
  try {
    const dir = path.dirname(LOCAL_LOG_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_LOG_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist member financial WhatsApp logs:', err);
  }
}

async function createPendingLog(
  entry: Omit<IMemberFinancialWhatsAppLog, '_id' | 'createdAt' | 'updatedAt'>
): Promise<{ created: true; record: IMemberFinancialWhatsAppLog } | { created: false; duplicate: true }> {
  if (isDbConnected()) {
    try {
      const doc = await new MemberFinancialWhatsAppLog(entry).save();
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
  const record: IMemberFinancialWhatsAppLog = {
    _id: `mfinlog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...entry,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  writeLocalLogs([record, ...list.slice(0, 999)]);
  return { created: true, record };
}

async function updateLog(eventKey: string, patch: Partial<IMemberFinancialWhatsAppLog>): Promise<void> {
  try {
    if (isDbConnected()) {
      await MemberFinancialWhatsAppLog.updateOne({ eventKey }, { $set: patch });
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
    console.error('Failed to update member financial WhatsApp log:', err);
  }
}

export async function getMemberFinancialWhatsAppLogs(memberId?: string): Promise<IMemberFinancialWhatsAppLog[]> {
  if (isDbConnected()) {
    const filter = memberId ? { memberId } : {};
    return await MemberFinancialWhatsAppLog.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  }
  const list = readLocalLogs();
  const filtered = memberId ? list.filter((l) => l.memberId === memberId) : list;
  return filtered.slice(0, 100);
}

async function sendTextViaWhatsAppCloudApi(params: {
  recipientPhone: string;
  text: string;
}): Promise<{ ok: true; whatsappMessageId: string; templateName: string } | { ok: false; code: string; message: string }> {
  const cfg = getWhatsAppCloudConfig();
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    return { ok: false, code: 'WHATSAPP_NOT_CONFIGURED', message: 'WhatsApp Cloud API is not configured.' };
  }

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
  const body = {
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
    return { ok: true, whatsappMessageId: String(wamid), templateName: '' };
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

const inFlightFinancialEvents = new Set<string>();

export interface MemberFinancialWhatsAppResult {
  triggered: boolean;
  messageType: MemberFinancialNotificationType;
  status: 'sent' | 'failed' | 'skipped' | 'duplicate';
  eventKey: string;
  whatsappMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
}

async function dispatchMemberFinancialNotification(params: {
  messageType: MemberFinancialNotificationType;
  transactionId: string;
  orderCode?: string;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  text: string;
  triggeredBy?: string;
}): Promise<MemberFinancialWhatsAppResult> {
  const eventKey = buildFinancialEventKey(params.messageType, params.transactionId, params.memberId);

  // Switch: whatsappMessaging (off: no message, no log row)
  if (!(await isFeatureOn('whatsappMessaging'))) {
    return { triggered: false, messageType: params.messageType, status: 'skipped', eventKey, errorCode: 'FEATURE_DISABLED' };
  }

  if (inFlightFinancialEvents.has(eventKey)) {
    return {
      triggered: false,
      messageType: params.messageType,
      status: 'duplicate',
      eventKey,
    };
  }

  inFlightFinancialEvents.add(eventKey);
  try {
    const rawPhone = String(params.memberPhone || '').trim();
    const phoneCheck = formatMemberWhatsAppPhone(rawPhone);

    if (!phoneCheck.ok) {
      const pending = await createPendingLog({
        eventKey,
        messageType: params.messageType,
        transactionId: params.transactionId,
        orderCode: String(params.orderCode || ''),
        memberId: params.memberId,
        memberName: params.memberName,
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
      return {
        triggered: pending.created,
        messageType: params.messageType,
        status: pending.created ? 'skipped' : 'duplicate',
        eventKey,
        errorCode: 'INVALID_MEMBER_PHONE',
        errorMessage: phoneCheck.message,
      };
    }

    const initialChannel: MemberFinancialNotificationChannel = isLinkedWhatsAppConnected()
      ? 'linked_whatsapp'
      : isWhatsAppCloudConfigured()
        ? 'whatsapp_cloud'
        : 'none';

    const pending = await createPendingLog({
      eventKey,
      messageType: params.messageType,
      transactionId: params.transactionId,
      orderCode: String(params.orderCode || ''),
      memberId: params.memberId,
      memberName: params.memberName,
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
      return {
        triggered: false,
        messageType: params.messageType,
        status: 'duplicate',
        eventKey,
      };
    }

    if (isLinkedWhatsAppConnected()) {
      const sendRes = await withTimeout(
        sendTextMessageViaLinkedWhatsApp({
          recipientPhone: phoneCheck.e164Digits,
          text: params.text,
        }),
        SEND_TIMEOUT_MS,
        {
          ok: false as const,
          code: 'WHATSAPP_SEND_TIMEOUT',
          message: 'WhatsApp financial notification timed out.',
        }
      );

      if (sendRes.ok) {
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
          `[MemberFinanceWhatsApp] Sent ${params.messageType} (${params.transactionId}) to ${params.memberName} (+${phoneCheck.e164Digits}) via ${sendRes.senderPhone} (id=${sendRes.whatsappMessageId})`
        );
        return {
          triggered: true,
          messageType: params.messageType,
          status: 'sent',
          eventKey,
          whatsappMessageId: sendRes.whatsappMessageId,
        };
      }

      await updateLog(eventKey, {
        channel: 'linked_whatsapp',
        status: 'failed',
        errorCode: sendRes.code,
        errorMessage: sendRes.message,
      });
      console.warn(
        `[MemberFinanceWhatsApp] Failed ${params.messageType} (${params.transactionId} -> ${params.memberName}): ${sendRes.code} - ${sendRes.message}`
      );
      return {
        triggered: true,
        messageType: params.messageType,
        status: 'failed',
        eventKey,
        errorCode: sendRes.code,
        errorMessage: sendRes.message,
      };
    }

    if (isWhatsAppCloudConfigured()) {
      const cloudRes = await withTimeout(
        sendTextViaWhatsAppCloudApi({
          recipientPhone: phoneCheck.e164Digits,
          text: params.text,
        }),
        SEND_TIMEOUT_MS,
        {
          ok: false as const,
          code: 'WHATSAPP_SEND_TIMEOUT',
          message: 'WhatsApp Cloud API financial notification timed out.',
        }
      );

      if (cloudRes.ok) {
        await updateLog(eventKey, {
          channel: 'whatsapp_cloud',
          status: 'sent',
          whatsappMessageId: cloudRes.whatsappMessageId,
          templateName: cloudRes.templateName,
          sentAt: new Date().toISOString(),
          errorCode: '',
          errorMessage: '',
        });
        return {
          triggered: true,
          messageType: params.messageType,
          status: 'sent',
          eventKey,
          whatsappMessageId: cloudRes.whatsappMessageId,
        };
      }

      await updateLog(eventKey, {
        channel: 'whatsapp_cloud',
        status: 'failed',
        errorCode: cloudRes.code,
        errorMessage: cloudRes.message,
      });
      return {
        triggered: true,
        messageType: params.messageType,
        status: 'failed',
        eventKey,
        errorCode: cloudRes.code,
        errorMessage: cloudRes.message,
      };
    }

    const linkedStatus = getLinkedWhatsAppStatus();
    const msg = `WhatsApp (${linkedStatus.defaultSenderPhone}) is currently disconnected (state: ${linkedStatus.state}).`;
    await updateLog(eventKey, {
      channel: 'none',
      status: 'failed',
      errorCode: 'WHATSAPP_NOT_CONNECTED',
      errorMessage: msg,
    });
    console.warn(`[MemberFinanceWhatsApp] Failed ${params.messageType} (${params.transactionId}): ${msg}`);
    return {
      triggered: true,
      messageType: params.messageType,
      status: 'failed',
      eventKey,
      errorCode: 'WHATSAPP_NOT_CONNECTED',
      errorMessage: msg,
    };
  } catch (err: any) {
    console.error(`[MemberFinanceWhatsApp] Unexpected error (${params.messageType}):`, err);
    return {
      triggered: true,
      messageType: params.messageType,
      status: 'failed',
      eventKey,
      errorCode: 'NOTIFICATION_ERROR',
      errorMessage: err?.message || 'Unexpected notification error.',
    };
  } finally {
    inFlightFinancialEvents.delete(eventKey);
  }
}

// ─── Public Triggers (A, B, D, E ONLY — Message C intentionally absent) ──────

export async function notifyMemberCommissionCredited(params: {
  transactionId: string;
  orderNumber: string;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  amount: number;
  currency?: string;
  newBalance: number;
  date?: string | Date;
  triggeredBy?: string;
}): Promise<MemberFinancialWhatsAppResult> {
  const text = buildCommissionWhatsAppMessage({
    orderNumber: params.orderNumber,
    amount: params.amount,
    currency: params.currency || 'IQD',
    newBalance: params.newBalance,
    date: params.date,
    memberName: params.memberName,
  });
  return dispatchMemberFinancialNotification({
    messageType: 'COMMISSION',
    transactionId: params.transactionId,
    orderCode: params.orderNumber,
    memberId: params.memberId,
    memberName: params.memberName,
    memberPhone: params.memberPhone,
    text,
    triggeredBy: params.triggeredBy,
  });
}

export async function notifyMemberGiftAdded(params: {
  transactionId: string;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  amount: number;
  currency?: string;
  reason: string;
  newBalance: number;
  date?: string | Date;
  triggeredBy?: string;
}): Promise<MemberFinancialWhatsAppResult> {
  const text = buildGiftWhatsAppMessage({
    memberName: params.memberName,
    amount: params.amount,
    currency: params.currency || 'IQD',
    reason: params.reason,
    newBalance: params.newBalance,
    date: params.date,
  });
  return dispatchMemberFinancialNotification({
    messageType: 'GIFT',
    transactionId: params.transactionId,
    memberId: params.memberId,
    memberName: params.memberName,
    memberPhone: params.memberPhone,
    text,
    triggeredBy: params.triggeredBy,
  });
}

export async function notifyMemberManualDeduction(params: {
  transactionId: string;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  amount: number;
  currency?: string;
  reason: string;
  newBalance: number;
  date?: string | Date;
  triggeredBy?: string;
}): Promise<MemberFinancialWhatsAppResult> {
  const text = buildDeductionWhatsAppMessage({
    memberName: params.memberName,
    amount: params.amount,
    currency: params.currency || 'IQD',
    reason: params.reason,
    newBalance: params.newBalance,
    date: params.date,
  });
  return dispatchMemberFinancialNotification({
    messageType: 'DEDUCTION',
    transactionId: params.transactionId,
    memberId: params.memberId,
    memberName: params.memberName,
    memberPhone: params.memberPhone,
    text,
    triggeredBy: params.triggeredBy,
  });
}

export async function notifyMemberFullBalancePaid(params: {
  transactionId: string;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  amount: number;
  currency?: string;
  date?: string | Date;
  triggeredBy?: string;
}): Promise<MemberFinancialWhatsAppResult> {
  const text = buildFullPaymentWhatsAppMessage({
    memberName: params.memberName,
    amount: params.amount,
    currency: params.currency || 'IQD',
    date: params.date,
  });
  return dispatchMemberFinancialNotification({
    messageType: 'FULL_PAYMENT',
    transactionId: params.transactionId,
    memberId: params.memberId,
    memberName: params.memberName,
    memberPhone: params.memberPhone,
    text,
    triggeredBy: params.triggeredBy,
  });
}
