import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import { buildInvoiceWhatsAppCaption } from './whatsappCloudService';
import { isFeatureOn } from '../utils/featureFlags';

const WHATSAPP_OFF = {
  ok: false as const,
  code: 'FEATURE_DISABLED',
  message: 'WhatsApp messages are switched off (Admin -> Settings -> Website sections -> WhatsApp messages).',
};

export type LinkedWhatsAppState = 'disconnected' | 'connecting' | 'qr' | 'pairing' | 'connected';

export interface LinkedWhatsAppStatus {
  state: LinkedWhatsAppState;
  connected: boolean;
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  defaultSenderPhone: string;
  lastError: string | null;
  updatedAt: string;
}

const AUTH_DIR = path.join(__dirname, '../../data/whatsapp-auth');
const DEFAULT_SENDER_DIGITS = (process.env.WHATSAPP_SENDER_PHONE || '9647511946651').replace(/\D/g, '') || '9647511946651';

// Dynamic ESM loader compatible with CommonJS ts-node and tsc builds on Node 20+
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>;

let baileysModulePromise: Promise<any> | null = null;
function loadBaileys() {
  if (!baileysModulePromise) {
    baileysModulePromise = importEsm('@whiskeysockets/baileys');
  }
  return baileysModulePromise;
}

// Minimal silent pino-compatible logger so Baileys stays quiet without extra imports
const createSilentLogger = (): any => {
  const logger: any = {
    level: 'silent',
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    fatal: () => {},
    child: () => logger,
  };
  return logger;
};

const formatDisplayPhone = (digits?: string | null): string | null => {
  const d = String(digits || '').replace(/\D/g, '');
  if (!d) return null;
  return `+${d}`;
};

const extractPhoneFromJid = (jid?: string | null): string | null => {
  if (!jid) return null;
  const userPart = String(jid).split('@')[0].split(':')[0];
  const digits = userPart.replace(/\D/g, '');
  return digits || null;
};

const formatPairingCodeDisplay = (raw: string): string => {
  const clean = String(raw || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
};

const normalizeSenderPhoneDigits = (raw?: string): string => {
  const cc = (process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '964').replace(/\D/g, '') || '964';
  let digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return DEFAULT_SENDER_DIGITS;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length >= 10 && digits.length <= 11) {
    digits = `${cc}${digits.slice(1)}`;
  } else if (digits.length === 10 && digits.startsWith('7')) {
    digits = `${cc}${digits}`;
  }
  return digits;
};

let activeSock: any = null;
let sessionNonce = 0;
let reconnectTimer: NodeJS.Timeout | null = null;
let manualDisconnect = false;
let reconnectAttempts = 0;

let sessionState: LinkedWhatsAppState = 'disconnected';
let currentQrDataUrl: string | null = null;
let currentPairingCode: string | null = null;
let connectedPhoneDigits: string | null = null;
let connectedDisplayName: string | null = null;
let lastSessionError: string | null = null;
let lastUpdatedAt: string = new Date().toISOString();

const touch = () => {
  lastUpdatedAt = new Date().toISOString();
};

const clearReconnectTimer = () => {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
};

const hasSavedCredentials = (): boolean => {
  try {
    const credsPath = path.join(AUTH_DIR, 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    const raw = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
    return Boolean(raw?.registered || raw?.me?.id);
  } catch {
    return false;
  }
};

const clearAuthDirectory = () => {
  try {
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
  } catch (err) {
    console.error('Failed to clear WhatsApp auth directory:', err);
  }
};

const closeSocketQuietly = async (sock: any) => {
  if (!sock) return;
  try {
    sock.ev?.removeAllListeners?.('connection.update');
    sock.ev?.removeAllListeners?.('creds.update');
  } catch {}
  try {
    if (typeof sock.end === 'function') {
      await Promise.resolve(sock.end(undefined));
    }
  } catch {}
};

export function getLinkedWhatsAppStatus(): LinkedWhatsAppStatus {
  return {
    state: sessionState,
    connected: sessionState === 'connected' && Boolean(activeSock),
    qrDataUrl: currentQrDataUrl,
    pairingCode: currentPairingCode,
    connectedPhone: formatDisplayPhone(connectedPhoneDigits),
    connectedName: connectedDisplayName,
    defaultSenderPhone: formatDisplayPhone(DEFAULT_SENDER_DIGITS) || '+9647511946651',
    lastError: lastSessionError,
    updatedAt: lastUpdatedAt,
  };
}

export function isLinkedWhatsAppConnected(): boolean {
  return sessionState === 'connected' && Boolean(activeSock);
}

/**
 * Starts (or restarts) the Linked-Device WhatsApp session using Baileys.
 * Supports both QR Code scanning and Phone Number 8-digit Pairing Code.
 */
export async function startLinkedWhatsAppConnection(options?: {
  mode?: 'qr' | 'pairing';
  phoneNumber?: string;
  forceNew?: boolean;
}): Promise<LinkedWhatsAppStatus> {
  const mode = options?.mode === 'pairing' ? 'pairing' : 'qr';
  const pairingDigits = normalizeSenderPhoneDigits(options?.phoneNumber || DEFAULT_SENDER_DIGITS);

  // If already connected and not forcing a new link, return immediately
  if (!options?.forceNew && sessionState === 'connected' && activeSock) {
    return getLinkedWhatsAppStatus();
  }

  clearReconnectTimer();
  manualDisconnect = false;
  reconnectAttempts = 0;

  if (options?.forceNew || (mode === 'pairing' && !hasSavedCredentials())) {
    if (options?.forceNew) {
      await closeSocketQuietly(activeSock);
      activeSock = null;
      clearAuthDirectory();
    } else if (!hasSavedCredentials()) {
      clearAuthDirectory();
    }
  } else if (activeSock) {
    await closeSocketQuietly(activeSock);
    activeSock = null;
  }

  await initializeSocket({
    mode,
    pairingPhoneDigits: pairingDigits,
  });

  return getLinkedWhatsAppStatus();
}

async function initializeSocket(opts: { mode: 'qr' | 'pairing'; pairingPhoneDigits: string }) {
  const myNonce = ++sessionNonce;
  clearReconnectTimer();

  sessionState = 'connecting';
  currentQrDataUrl = null;
  currentPairingCode = null;
  lastSessionError = null;
  touch();

  try {
    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }

    const baileys = await loadBaileys();
    const makeWASocket = baileys.makeWASocket || baileys.default;
    const {
      useMultiFileAuthState,
      fetchLatestBaileysVersion,
      DisconnectReason,
      Browsers,
      makeCacheableSignalKeyStore,
    } = baileys;

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      if (latest?.version) version = latest.version;
    } catch {
      // Fallback to Baileys built-in WA Web version if version fetch fails
    }

    if (myNonce !== sessionNonce) return;

    const logger = createSilentLogger();
    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      browser: Browsers.ubuntu('Chrome'),
      logger,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 45000,
    });

    activeSock = sock;

    let pairingRequested = false;

    const triggerPairingCodeIfNeeded = async () => {
      if (myNonce !== sessionNonce) return;
      if (opts.mode !== 'pairing' || pairingRequested || state.creds.registered) return;
      pairingRequested = true;
      try {
        const rawCode = await sock.requestPairingCode(opts.pairingPhoneDigits);
        if (myNonce !== sessionNonce) return;
        currentPairingCode = formatPairingCodeDisplay(rawCode);
        currentQrDataUrl = null;
        sessionState = 'pairing';
        lastSessionError = null;
        touch();
        console.log(`WhatsApp pairing code ready for +${opts.pairingPhoneDigits}: ${currentPairingCode}`);
      } catch (err: any) {
        if (myNonce !== sessionNonce) return;
        console.error('Failed to request WhatsApp pairing code:', err);
        lastSessionError = err?.message || 'Could not generate pairing code. Try QR code scanning instead.';
        touch();
      }
    };

    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds();
      } catch (err) {
        console.error('Failed to save WhatsApp credentials:', err);
      }
    });

    sock.ev.on('connection.update', async (update: any) => {
      if (myNonce !== sessionNonce) return;

      const { connection, lastDisconnect, qr } = update || {};

      if (qr) {
        if (opts.mode === 'pairing' && !state.creds.registered) {
          // Request 8-character pairing code once the handshake reaches QR stage
          void triggerPairingCodeIfNeeded();
        } else {
          try {
            currentQrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
            currentPairingCode = null;
            sessionState = 'qr';
            lastSessionError = null;
            touch();
          } catch (qrErr: any) {
            lastSessionError = qrErr?.message || 'Could not render QR code.';
            touch();
          }
        }
      }

      if (connection === 'open') {
        reconnectAttempts = 0;
        sessionState = 'connected';
        currentQrDataUrl = null;
        currentPairingCode = null;
        lastSessionError = null;
        connectedPhoneDigits = extractPhoneFromJid(sock.user?.id) || opts.pairingPhoneDigits;
        connectedDisplayName = sock.user?.name || sock.user?.verifiedName || null;
        touch();
        console.log(`WhatsApp linked device connected: +${connectedPhoneDigits}`);
      } else if (connection === 'close') {
        const statusCode =
          lastDisconnect?.error?.output?.statusCode ??
          lastDisconnect?.error?.data?.statusCode;
        const errMessage = lastDisconnect?.error?.message || '';

        if (manualDisconnect) {
          sessionState = 'disconnected';
          currentQrDataUrl = null;
          currentPairingCode = null;
          connectedPhoneDigits = null;
          connectedDisplayName = null;
          touch();
          return;
        }

        const isLoggedOut =
          statusCode === DisconnectReason.loggedOut ||
          statusCode === 401 ||
          statusCode === 403;

        const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;

        if (isLoggedOut) {
          console.warn('WhatsApp linked device logged out; clearing saved session.');
          clearAuthDirectory();
          activeSock = null;
          sessionState = 'disconnected';
          currentQrDataUrl = null;
          currentPairingCode = null;
          connectedPhoneDigits = null;
          connectedDisplayName = null;
          lastSessionError = 'WhatsApp session was logged out from your phone. Please link again.';
          touch();
          return;
        }

        if (isRestartRequired) {
          // Normal right after scanning QR or completing pairing code — reconnect immediately with saved creds
          console.log('WhatsApp requested restart after linking; reconnecting immediately...');
          activeSock = null;
          sessionState = 'connecting';
          currentQrDataUrl = null;
          currentPairingCode = null;
          touch();
          reconnectTimer = setTimeout(() => {
            void initializeSocket({ mode: 'qr', pairingPhoneDigits: opts.pairingPhoneDigits });
          }, 800);
          return;
        }

        // Transient disconnect — auto-reconnect if we already have credentials or within retry budget
        const canRetry = hasSavedCredentials() ? reconnectAttempts < 8 : reconnectAttempts < 3;
        if (canRetry) {
          reconnectAttempts += 1;
          const delayMs = Math.min(2000 * reconnectAttempts, 10000);
          console.warn(`WhatsApp connection closed (code ${statusCode || 'unknown'}). Retrying in ${delayMs}ms...`);
          activeSock = null;
          sessionState = 'connecting';
          lastSessionError = errMessage ? `Reconnecting (${errMessage})...` : 'Reconnecting to WhatsApp...';
          touch();
          reconnectTimer = setTimeout(() => {
            void initializeSocket({ mode: hasSavedCredentials() ? 'qr' : opts.mode, pairingPhoneDigits: opts.pairingPhoneDigits });
          }, delayMs);
        } else {
          activeSock = null;
          sessionState = 'disconnected';
          currentQrDataUrl = null;
          currentPairingCode = null;
          connectedPhoneDigits = null;
          connectedDisplayName = null;
          lastSessionError = errMessage || 'WhatsApp connection timed out. Click Connect WhatsApp to try again.';
          touch();
        }
      }
    });
  } catch (err: any) {
    if (myNonce !== sessionNonce) return;
    console.error('Failed to initialize WhatsApp linked session:', err);
    activeSock = null;
    sessionState = 'disconnected';
    currentQrDataUrl = null;
    currentPairingCode = null;
    lastSessionError = err?.message || 'Failed to start WhatsApp connection.';
    touch();
  }
}

/**
 * Disconnects the current WhatsApp linked device session.
 * When clearAuth=true (default), also logs out and deletes saved session files so a new phone can be linked.
 */
export async function disconnectLinkedWhatsApp(clearAuth = true): Promise<LinkedWhatsAppStatus> {
  manualDisconnect = true;
  sessionNonce += 1;
  clearReconnectTimer();

  const sock = activeSock;
  activeSock = null;

  if (sock) {
    if (clearAuth && sessionState === 'connected' && typeof sock.logout === 'function') {
      try {
        await sock.logout();
      } catch {}
    }
    await closeSocketQuietly(sock);
  }

  if (clearAuth) {
    clearAuthDirectory();
  }
  verifiedJidCache.clear();

  sessionState = 'disconnected';
  currentQrDataUrl = null;
  currentPairingCode = null;
  connectedPhoneDigits = null;
  connectedDisplayName = null;
  lastSessionError = null;
  touch();

  return getLinkedWhatsAppStatus();
}

/**
 * Auto-resumes an already-linked WhatsApp session when the backend server starts.
 */
export function resumeLinkedWhatsAppIfSaved(): void {
  if (!hasSavedCredentials()) return;
  void isFeatureOn('whatsappMessaging').then((on) => {
    if (!on) {
      console.log('Saved WhatsApp linked session found, but WhatsApp messages are switched off; not resuming.');
      return;
    }
    resumeNow();
  });
}

function resumeNow(): void {
  console.log('Saved WhatsApp linked session detected. Resuming connection in background...');
  void initializeSocket({ mode: 'qr', pairingPhoneDigits: DEFAULT_SENDER_DIGITS });
}

const JID_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const JID_NOT_FOUND_TTL_MS = 5 * 60 * 1000;
const ON_WHATSAPP_TIMEOUT_MS = 2500;
const verifiedJidCache = new Map<string, { jid: string; exists: boolean; expiresAt: number }>();

async function resolveWhatsAppTargetJid(
  digits: string
): Promise<{ ok: true; jid: string } | { ok: false; code: 'RECIPIENT_NOT_ON_WHATSAPP'; message: string }> {
  const defaultJid = `${digits}@s.whatsapp.net`;
  const cached = verifiedJidCache.get(digits);
  if (cached && cached.expiresAt > Date.now()) {
    if (!cached.exists) {
      return {
        ok: false,
        code: 'RECIPIENT_NOT_ON_WHATSAPP',
        message: `Phone number +${digits} does not appear to have a WhatsApp account.`,
      };
    }
    return { ok: true, jid: cached.jid };
  }

  if (activeSock && typeof activeSock.onWhatsApp === 'function') {
    try {
      const lookup: any = await Promise.race([
        activeSock.onWhatsApp(digits),
        new Promise((resolve) => setTimeout(() => resolve(null), ON_WHATSAPP_TIMEOUT_MS)),
      ]);
      const match = Array.isArray(lookup) ? lookup[0] : null;
      if (match && match.exists === false) {
        verifiedJidCache.set(digits, {
          jid: defaultJid,
          exists: false,
          expiresAt: Date.now() + JID_NOT_FOUND_TTL_MS,
        });
        return {
          ok: false,
          code: 'RECIPIENT_NOT_ON_WHATSAPP',
          message: `Phone number +${digits} does not appear to have a WhatsApp account.`,
        };
      }
      if (match?.jid) {
        verifiedJidCache.set(digits, {
          jid: match.jid,
          exists: true,
          expiresAt: Date.now() + JID_CACHE_TTL_MS,
        });
        return { ok: true, jid: match.jid };
      }
    } catch (lookupErr) {
      // Proceed with standard JID if onWhatsApp query fails transiently
      console.warn('WhatsApp number lookup warning (continuing with JID):', lookupErr);
    }
  }

  return { ok: true, jid: defaultJid };
}

/**
 * Sends a Kurdish A4 Invoice PDF directly from the linked WhatsApp number (+964 751 194 6651)
 * to the customer's WhatsApp number.
 */
let activeSockSendChain: Promise<void> = Promise.resolve();
async function withSocketSendLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = activeSockSendChain;
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  activeSockSendChain = prev.then(() => next, () => next);
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export async function sendInvoicePdfViaLinkedWhatsApp(params: {
  recipientPhone: string;
  pdfBuffer: Buffer;
  filename: string;
  customerName: string;
  invoiceId: string;
}): Promise<
  | {
      ok: true;
      whatsappMessageId: string;
      messageType: 'document';
      senderPhone: string;
    }
  | {
      ok: false;
      code: string;
      message: string;
    }
> {
  // Switch: whatsappMessaging (off: nothing is sent)
  if (!(await isFeatureOn('whatsappMessaging'))) return WHATSAPP_OFF;
  if (!isLinkedWhatsAppConnected() || !activeSock) {
    return {
      ok: false,
      code: 'WHATSAPP_NOT_CONNECTED',
      message: `Your WhatsApp (${formatDisplayPhone(DEFAULT_SENDER_DIGITS)}) is not connected yet. Click "Connect WhatsApp" to scan the QR code or enter a pairing code.`,
    };
  }

  const digits = String(params.recipientPhone || '').replace(/\D/g, '');
  if (!digits || digits.length < 10) {
    return {
      ok: false,
      code: 'INVALID_CUSTOMER_PHONE',
      message: 'Customer phone number is invalid for WhatsApp.',
    };
  }

  try {
    const resolved = await resolveWhatsAppTargetJid(digits);
    if (!resolved.ok) return resolved;
    const targetJid = resolved.jid;

    const caption = buildInvoiceWhatsAppCaption(params.customerName, params.invoiceId);
    const sent: any = await withSocketSendLock<any>(() =>
      activeSock.sendMessage(targetJid, {
        document: params.pdfBuffer,
        mimetype: 'application/pdf',
        fileName: params.filename,
        caption,
      })
    );
    verifiedJidCache.set(digits, {
      jid: targetJid,
      exists: true,
      expiresAt: Date.now() + JID_CACHE_TTL_MS,
    });

    const msgId = String(sent?.key?.id || `wa_${Date.now()}`);
    const senderPhone = formatDisplayPhone(connectedPhoneDigits || DEFAULT_SENDER_DIGITS) || '+9647511946651';

    return {
      ok: true,
      whatsappMessageId: msgId,
      messageType: 'document',
      senderPhone,
    };
  } catch (err: any) {
    console.error('Failed to send invoice PDF via linked WhatsApp:', err);
    return {
      ok: false,
      code: 'WHATSAPP_SEND_FAILED',
      message: err?.message || 'Failed to send PDF via linked WhatsApp account.',
    };
  }
}

export function buildCustomerWelcomeWhatsAppMessage(customer: {
  name?: string;
  customerId?: string;
  phone?: string;
  email?: string;
  password?: string;
}): string {
  const name = String(customer.name || 'کڕیاری بەڕێز').trim();
  const customerId = String(customer.customerId || '—').trim();
  const phone = String(customer.phone || '—').trim();
  const email = String(customer.email || '').trim() || 'تۆمار نەکراوە';
  const password = String(customer.password || '').trim() || 'دیاری نەکراوە';

  return [
    '🎉 *بەخێربێن بۆ ئۆردەر سەنتەر*',
    '',
    `بەڕێز *${name}*،`,
    '',
    'هەژماری کڕیارت لە *ئۆردەر سەنتەر* بە سەرکەوتوویی دروست کرا. ئەمانە زانیارییەکانی هەژمارەکەتن:',
    '',
    `• *ناسنامەی کڕیار:* ${customerId}`,
    `• *ناوی کڕیار:* ${name}`,
    `• *ژمارەی تەلەفۆن:* ${phone}`,
    `• *ئیمەیڵ:* ${email}`,
    `• *وشەی نهێنی:* ${password}`,
    '',
    `تکایە ناسنامەی کڕیار (*${customerId}*) و وشەی نهێنییەکەت بپارێزە بۆ شوێنکەوتنی داواکارییەکانت و چوونەژوورەوەی هەژمارەکەت.`,
    '',
    '🌐 *سەردانی وێبسایتەکەمان:* https://ordercenteriq.com/',
    '',
    'سوپاس بۆ متمانەتان بە *ئۆردەر سەنتەر*.',
  ].join('\n');
}

/**
 * Sends a text message (e.g. customer welcome & account details) directly from the linked WhatsApp number (+964 751 194 6651).
 */
export async function sendTextMessageViaLinkedWhatsApp(params: {
  recipientPhone: string;
  text: string;
}): Promise<
  | {
      ok: true;
      whatsappMessageId: string;
      senderPhone: string;
    }
  | {
      ok: false;
      code: string;
      message: string;
    }
> {
  // Switch: whatsappMessaging (off: nothing is sent)
  if (!(await isFeatureOn('whatsappMessaging'))) return WHATSAPP_OFF;
  if (!isLinkedWhatsAppConnected() || !activeSock) {
    return {
      ok: false,
      code: 'WHATSAPP_NOT_CONNECTED',
      message: `Your WhatsApp (${formatDisplayPhone(DEFAULT_SENDER_DIGITS)}) is not connected yet. Click "Connect WhatsApp" to link your phone via QR code or pairing code.`,
    };
  }

  const digits = String(params.recipientPhone || '').replace(/\D/g, '');
  if (!digits || digits.length < 10) {
    return {
      ok: false,
      code: 'INVALID_CUSTOMER_PHONE',
      message: 'Customer phone number is invalid for WhatsApp.',
    };
  }

  try {
    const resolved = await resolveWhatsAppTargetJid(digits);
    if (!resolved.ok) return resolved;
    const targetJid = resolved.jid;

    const sent: any = await withSocketSendLock<any>(() =>
      activeSock.sendMessage(targetJid, {
        text: params.text,
      })
    );
    verifiedJidCache.set(digits, {
      jid: targetJid,
      exists: true,
      expiresAt: Date.now() + JID_CACHE_TTL_MS,
    });

    const msgId = String(sent?.key?.id || `wa_${Date.now()}`);
    const senderPhone = formatDisplayPhone(connectedPhoneDigits || DEFAULT_SENDER_DIGITS) || '+9647511946651';

    return {
      ok: true,
      whatsappMessageId: msgId,
      senderPhone,
    };
  } catch (err: any) {
    console.error('Failed to send text message via linked WhatsApp:', err);
    return {
      ok: false,
      code: 'WHATSAPP_SEND_FAILED',
      message: err?.message || 'Failed to send message via linked WhatsApp account.',
    };
  }
}
