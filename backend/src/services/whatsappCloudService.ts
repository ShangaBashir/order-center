import { isFeatureOn } from '../utils/featureFlags';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import WhatsAppLog, { IWhatsAppLog, WhatsAppDeliveryStatus } from '../models/WhatsAppLog';

const isDbConnected = () => mongoose.connection.readyState === 1;
const LOCAL_LOGS_FILE = path.join(__dirname, '../../data/whatsapp_logs.json');

let localLogsCache: IWhatsAppLog[] | null = null;

function readLocalLogs(): IWhatsAppLog[] {
  if (localLogsCache !== null) return localLogsCache;
  try {
    if (fs.existsSync(LOCAL_LOGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_LOGS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        localLogsCache = parsed;
        return localLogsCache;
      }
    }
  } catch {}
  localLogsCache = [];
  return localLogsCache;
}

function writeLocalLogs(list: IWhatsAppLog[]) {
  localLogsCache = list;
  try {
    const dir = path.dirname(LOCAL_LOGS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_LOGS_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist local WhatsApp logs:', err);
  }
}

export interface WhatsAppCloudConfig {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
  webhookVerifyToken: string;
  appSecret: string;
  templateName: string;
  templateLanguage: string;
  defaultCountryCode: string;
  useTemplateByDefault: boolean;
}

export function getWhatsAppCloudConfig(): WhatsAppCloudConfig {
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || process.env.WHATSAPP_CLOUD_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const apiVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
  const webhookVerifyToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim();
  const appSecret = (process.env.WHATSAPP_APP_SECRET || '').trim();
  const templateName = (process.env.WHATSAPP_INVOICE_TEMPLATE_NAME || '').trim();
  const templateLanguage = (process.env.WHATSAPP_INVOICE_TEMPLATE_LANG || 'en_US').trim();
  const defaultCountryCode = (process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '964').replace(/\D/g, '') || '964';
  const useTemplateByDefault =
    Boolean(templateName) &&
    String(process.env.WHATSAPP_USE_TEMPLATE_FIRST || 'true').toLowerCase() !== 'false';

  return {
    accessToken,
    phoneNumberId,
    apiVersion,
    webhookVerifyToken,
    appSecret,
    templateName,
    templateLanguage,
    defaultCountryCode,
    useTemplateByDefault,
  };
}

export function isWhatsAppCloudConfigured(): boolean {
  const cfg = getWhatsAppCloudConfig();
  return Boolean(cfg.accessToken && cfg.phoneNumberId);
}

/**
 * Formats a stored customer phone number into the digits-only international E.164 format
 * expected by the Meta WhatsApp Cloud API (e.g., "0751 194 6651" -> "9647511946651").
 */
export function formatCustomerWhatsAppPhone(
  rawPhone?: string,
  defaultCountryCode?: string
): { ok: true; e164Digits: string } | { ok: false; message: string } {
  const cc = (defaultCountryCode || getWhatsAppCloudConfig().defaultCountryCode || '964').replace(/\D/g, '') || '964';
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) {
    return { ok: false, message: 'Customer does not have a registered WhatsApp phone number.' };
  }

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Local Iraqi/Kurdistan formats: 07XXXXXXXXX (11 digits) or 7XXXXXXXXX (10 digits)
  if (digits.startsWith('0') && digits.length >= 10 && digits.length <= 11) {
    digits = `${cc}${digits.slice(1)}`;
  } else if (digits.length === 10 && digits.startsWith('7')) {
    digits = `${cc}${digits}`;
  }

  if (digits.length < 10 || digits.length > 15) {
    return {
      ok: false,
      message: `Customer phone number "${rawPhone}" is not a valid international WhatsApp number (must be 10–15 digits including country code).`,
    };
  }

  return { ok: true, e164Digits: digits };
}

export function buildInvoiceWhatsAppCaption(customerName: string, invoiceId: string): string {
  const safeName = (customerName || 'کڕیاری بەڕێز').trim();
  return [
    '🧾 *ئۆردەر سەنتەر | پسووڵە*',
    '',
    `بەڕێز ${safeName}`,
    '',
    `پسووڵەی ژمارە ${invoiceId} بۆتان ئامادە کراوە.`,
    '',
    'تکایە بۆ بینینی وردەکارییەکان سەیری فایلە هاوپێچەکە بکەن.',
    '',
    'https://ordercenteriq.com/',
    '',
    'سوپاس بۆ متمانەتان.',
  ].join('\n');
}

export interface MetaGraphError {
  code?: number | string;
  error_subcode?: number;
  message?: string;
  error_user_msg?: string;
  error_data?: { details?: string };
}

function parseMetaError(payload: any, fallbackStatus: number): { code: string; message: string; is24HourWindowError: boolean } {
  const err: MetaGraphError | undefined = payload?.error;
  const codeNum = err?.code;
  const code = codeNum !== undefined ? String(codeNum) : `HTTP_${fallbackStatus}`;
  const detail = err?.error_data?.details ? ` (${err.error_data.details})` : '';
  const message =
    err?.error_user_msg ||
    (err?.message ? `${err.message}${detail}` : `WhatsApp Cloud API request failed (HTTP ${fallbackStatus}).`);

  // Meta error 131047 = Re-engagement message (outside 24-hour customer service window)
  const is24HourWindowError =
    code === '131047' ||
    /re-engagement|24\s*hour|outside.*window/i.test(message);

  return { code, message, is24HourWindowError };
}

/**
 * Step 1: Upload the generated PDF binary directly to the official Meta WhatsApp Media API.
 */
export async function uploadPdfToWhatsAppMedia(
  pdfBuffer: Buffer,
  filename: string
): Promise<{ ok: true; mediaId: string } | { ok: false; code: string; message: string }> {
  const cfg = getWhatsAppCloudConfig();
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    return {
      ok: false,
      code: 'WHATSAPP_NOT_CONFIGURED',
      message:
        'WhatsApp Business Cloud API is not configured on the server. Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in backend/.env.',
    };
  }

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/media`;
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'application/pdf');
  form.append('file', new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }), filename);

  let resp: globalThis.Response;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
      },
      body: form as any,
    });
  } catch (netErr: any) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      message: `Could not connect to Meta WhatsApp Media API: ${netErr?.message || 'Network error'}`,
    };
  }

  let data: any = null;
  try {
    data = await resp.json();
  } catch {}

  if (!resp.ok || !data?.id) {
    const parsed = parseMetaError(data, resp.status);
    return { ok: false, code: parsed.code, message: parsed.message };
  }

  return { ok: true, mediaId: String(data.id) };
}

/**
 * Step 2: Send the uploaded PDF media via Meta WhatsApp Cloud API Messages endpoint.
 * Supports both approved document templates (for outside the 24-hour customer service window)
 * and standard document messages with automatic fallback to template on error 131047.
 */
export async function sendWhatsAppPdfDocument(params: {
  recipientPhone: string;
  mediaId: string;
  filename: string;
  customerName: string;
  invoiceId: string;
}): Promise<
  | {
      ok: true;
      whatsappMessageId: string;
      messageType: 'document' | 'template';
      templateName: string;
    }
  | {
      ok: false;
      code: string;
      message: string;
      requiresTemplate?: boolean;
    }
> {
  // Switch: whatsappMessaging (off: nothing is sent)
  if (!(await isFeatureOn('whatsappMessaging'))) {
    return { ok: false, code: 'FEATURE_DISABLED', message: 'WhatsApp messages are switched off.' };
  }
  const cfg = getWhatsAppCloudConfig();
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    return {
      ok: false,
      code: 'WHATSAPP_NOT_CONFIGURED',
      message:
        'WhatsApp Business Cloud API is not configured on the server. Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in backend/.env.',
    };
  }

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;

  const postMessage = async (body: Record<string, any>) => {
    let resp: globalThis.Response;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch (netErr: any) {
      return {
        ok: false as const,
        code: 'NETWORK_ERROR',
        message: `Could not reach Meta WhatsApp Messages API: ${netErr?.message || 'Network error'}`,
        is24HourWindowError: false,
      };
    }

    let data: any = null;
    try {
      data = await resp.json();
    } catch {}

    const wamid = data?.messages?.[0]?.id;
    if (!resp.ok || !wamid) {
      const parsed = parseMetaError(data, resp.status);
      return {
        ok: false as const,
        code: parsed.code,
        message: parsed.message,
        is24HourWindowError: parsed.is24HourWindowError,
      };
    }

    return { ok: true as const, whatsappMessageId: String(wamid) };
  };

  const buildTemplatePayload = () => ({
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: params.recipientPhone,
    type: 'template',
    template: {
      name: cfg.templateName,
      language: { code: cfg.templateLanguage },
      components: [
        {
          type: 'header',
          parameters: [
            {
              type: 'document',
              document: {
                id: params.mediaId,
                filename: params.filename,
              },
            },
          ],
        },
        {
          type: 'body',
          parameters: [
            { type: 'text', text: params.customerName || 'Valued Customer' },
            { type: 'text', text: params.invoiceId },
          ],
        },
      ],
    },
  });

  const buildDocumentPayload = () => ({
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: params.recipientPhone,
    type: 'document',
    document: {
      id: params.mediaId,
      filename: params.filename,
      caption: buildInvoiceWhatsAppCaption(params.customerName, params.invoiceId),
    },
  });

  // If an approved template is configured and enabled as primary (best for business-initiated messages outside 24h window)
  if (cfg.useTemplateByDefault && cfg.templateName) {
    const tplResult = await postMessage(buildTemplatePayload());
    if (tplResult.ok) {
      return {
        ok: true,
        whatsappMessageId: tplResult.whatsappMessageId,
        messageType: 'template',
        templateName: cfg.templateName,
      };
    }
    return {
      ok: false,
      code: tplResult.code,
      message: tplResult.message,
    };
  }

  // Otherwise send standard document message; if 24-hour window expired (131047), fall back to approved template if configured
  const docResult = await postMessage(buildDocumentPayload());
  if (docResult.ok) {
    return {
      ok: true,
      whatsappMessageId: docResult.whatsappMessageId,
      messageType: 'document',
      templateName: '',
    };
  }

  if (docResult.is24HourWindowError) {
    if (cfg.templateName) {
      const tplFallback = await postMessage(buildTemplatePayload());
      if (tplFallback.ok) {
        return {
          ok: true,
          whatsappMessageId: tplFallback.whatsappMessageId,
          messageType: 'template',
          templateName: cfg.templateName,
        };
      }
      return {
        ok: false,
        code: tplFallback.code,
        message: tplFallback.message,
      };
    }
    return {
      ok: false,
      code: 'TEMPLATE_REQUIRED_24H',
      requiresTemplate: true,
      message:
        'WhatsApp rejected this free-form message because more than 24 hours have passed since the customer last messaged you (Error 131047). Configure an approved PDF document template in WHATSAPP_INVOICE_TEMPLATE_NAME on the backend.',
    };
  }

  return {
    ok: false,
    code: docResult.code,
    message: docResult.message,
  };
}

/**
 * Verifies the optional X-Hub-Signature-256 HMAC header sent by Meta on webhook POST requests.
 */
export function verifyMetaWebhookSignature(rawBody: Buffer | undefined, signatureHeader?: string): boolean {
  const { appSecret } = getWhatsAppCloudConfig();
  // Without WHATSAPP_APP_SECRET no delivery can be verified, so every webhook POST is refused
  if (!appSecret) return false;
  if (!rawBody || !signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ─── Persistent WhatsApp Log Storage (MongoDB + local JSON fallback) ───────────

export async function createWhatsAppLog(entry: Omit<IWhatsAppLog, '_id' | 'createdAt' | 'updatedAt'>): Promise<IWhatsAppLog> {
  if (isDbConnected()) {
    const doc = await new WhatsAppLog(entry).save();
    return doc.toObject();
  }
  const now = new Date().toISOString();
  const created: IWhatsAppLog = {
    _id: `walog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...entry,
    createdAt: now,
    updatedAt: now,
  };
  const list = readLocalLogs();
  writeLocalLogs([created, ...list]);
  return created;
}

export async function getWhatsAppLogsForInvoice(invoiceId: string, invoiceDbId?: string): Promise<IWhatsAppLog[]> {
  if (isDbConnected()) {
    const filter = invoiceDbId
      ? { $or: [{ invoiceId }, { invoiceDbId }] }
      : { invoiceId };
    return await WhatsAppLog.find(filter).sort({ createdAt: -1 }).limit(50).lean();
  }
  const list = readLocalLogs();
  return list
    .filter((l) => l.invoiceId === invoiceId || (invoiceDbId && l.invoiceDbId === invoiceDbId))
    .sort((a, b) => new Date(b.sentAt || 0).getTime() - new Date(a.sentAt || 0).getTime());
}

export async function getLatestWhatsAppStatusByInvoiceIds(
  invoiceIds: string[]
): Promise<Map<string, IWhatsAppLog>> {
  const map = new Map<string, IWhatsAppLog>();
  if (invoiceIds.length === 0) return map;

  let logs: IWhatsAppLog[] = [];
  if (isDbConnected()) {
    logs = await WhatsAppLog.find({ invoiceId: { $in: invoiceIds } })
      .sort({ createdAt: -1 })
      .lean();
  } else {
    const idSet = new Set(invoiceIds);
    logs = readLocalLogs()
      .filter((l) => idSet.has(l.invoiceId))
      .sort((a, b) => new Date(b.sentAt || 0).getTime() - new Date(a.sentAt || 0).getTime());
  }

  for (const log of logs) {
    if (!map.has(log.invoiceId)) {
      map.set(log.invoiceId, log);
    }
  }
  return map;
}

export async function recordWebhookDeliveryStatus(update: {
  whatsappMessageId: string;
  status: WhatsAppDeliveryStatus;
  timestamp: string;
  errorCode?: string;
  errorMessage?: string;
}): Promise<boolean> {
  const { whatsappMessageId, status, timestamp, errorCode = '', errorMessage = '' } = update;
  if (!whatsappMessageId) return false;

  const event = { status, timestamp, errorCode, errorMessage };

  if (isDbConnected()) {
    const doc = await WhatsAppLog.findOne({ whatsappMessageId });
    if (!doc) return false;
    doc.status = status;
    if (errorCode) doc.errorCode = errorCode;
    if (errorMessage) doc.errorMessage = errorMessage;
    doc.statusHistory = [...(doc.statusHistory || []), event];
    await doc.save();
    return true;
  }

  const list = readLocalLogs();
  const idx = list.findIndex((l) => l.whatsappMessageId === whatsappMessageId);
  if (idx === -1) return false;
  const existing = list[idx];
  const updated: IWhatsAppLog = {
    ...existing,
    status,
    errorCode: errorCode || existing.errorCode,
    errorMessage: errorMessage || existing.errorMessage,
    statusHistory: [...(existing.statusHistory || []), event],
    updatedAt: new Date().toISOString(),
  };
  const nextList = [...list];
  nextList[idx] = updated;
  writeLocalLogs(nextList);
  return true;
}
