import { Router, Request, Response } from 'express';
import { adminOnly, AuthRequest } from '../middleware/auth';
import {
  getWhatsAppCloudConfig,
  isWhatsAppCloudConfigured,
  recordWebhookDeliveryStatus,
  verifyMetaWebhookSignature,
} from '../services/whatsappCloudService';
import {
  disconnectLinkedWhatsApp,
  getLinkedWhatsAppStatus,
  startLinkedWhatsAppConnection,
} from '../services/whatsappWebService';
import { getWhatsAppQueueStats } from '../services/whatsappQueue';
import { WhatsAppDeliveryStatus } from '../models/WhatsAppLog';
import { isFeatureOn, sendFeatureDisabled } from '../utils/featureFlags';

const router = Router();

// GET /api/whatsapp/status - Non-secret configuration & linked device status for the Admin Panel
router.get('/status', adminOnly, (_req: AuthRequest, res: Response) => {
  const cfg = getWhatsAppCloudConfig();
  const linkedDevice = getLinkedWhatsAppStatus();
  const cloudConfigured = isWhatsAppCloudConfigured();
  res.json({
    configured: linkedDevice.connected || cloudConfigured,
    cloudConfigured,
    apiVersion: cfg.apiVersion,
    templateConfigured: Boolean(cfg.templateName),
    templateName: cfg.templateName || null,
    webhookConfigured: Boolean(cfg.webhookVerifyToken),
    defaultCountryCode: cfg.defaultCountryCode,
    linkedDevice,
    queueStats: getWhatsAppQueueStats(),
  });
});

// POST /api/whatsapp/connect - Link your WhatsApp phone number (+964 751 194 6651) via QR code or Pairing Code
router.post('/connect', adminOnly, async (req: AuthRequest, res: Response) => {
  // Switch: Admin -> Settings -> Website sections -> whatsappMessaging
  if (!(await isFeatureOn('whatsappMessaging'))) return sendFeatureDisabled(res, 'whatsappMessaging');
  try {
    const mode = req.body?.mode === 'pairing' ? 'pairing' : 'qr';
    const phoneNumber = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : undefined;
    const forceNew = Boolean(req.body?.forceNew);

    const linkedDevice = await startLinkedWhatsAppConnection({ mode, phoneNumber, forceNew });
    return res.json({
      ok: true,
      linkedDevice,
    });
  } catch (err: any) {
    console.error('Error starting WhatsApp link session:', err);
    return res.status(500).json({
      ok: false,
      message: err?.message || 'Could not start WhatsApp connection.',
      linkedDevice: getLinkedWhatsAppStatus(),
    });
  }
});

// POST /api/whatsapp/disconnect - Disconnect and clear linked WhatsApp session
router.post('/disconnect', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const clearAuth = req.body?.clearAuth !== false;
    const linkedDevice = await disconnectLinkedWhatsApp(clearAuth);
    return res.json({
      ok: true,
      linkedDevice,
    });
  } catch (err: any) {
    console.error('Error disconnecting WhatsApp session:', err);
    return res.status(500).json({
      ok: false,
      message: err?.message || 'Could not disconnect WhatsApp session.',
      linkedDevice: getLinkedWhatsAppStatus(),
    });
  }
});

// GET /api/whatsapp/webhook - Official Meta WhatsApp Cloud API webhook verification handshake
router.get('/webhook', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const { webhookVerifyToken } = getWhatsAppCloudConfig();

  if (mode === 'subscribe' && webhookVerifyToken && token === webhookVerifyToken) {
    return res.status(200).send(String(challenge || ''));
  }
  return res.sendStatus(403);
});

// POST /api/whatsapp/webhook - Official Meta WhatsApp delivery status webhook receiver
router.post('/webhook', async (req: Request, res: Response) => {
  try {
    const rawBody = (req as any).rawBody as Buffer | undefined;
    const signature = req.header('X-Hub-Signature-256');
    if (!verifyMetaWebhookSignature(rawBody, signature)) {
      return res.status(401).json({ message: 'Invalid webhook signature.' });
    }

    const body = req.body;
    const entries = Array.isArray(body?.entry) ? body.entry : [];

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
        for (const st of statuses) {
          const wamid = String(st?.id || '').trim();
          const rawStatus = String(st?.status || '').toLowerCase();
          if (!wamid) continue;

          const validStatuses: WhatsAppDeliveryStatus[] = ['sent', 'delivered', 'read', 'failed'];
          if (!validStatuses.includes(rawStatus as WhatsAppDeliveryStatus)) continue;

          const tsSeconds = Number(st?.timestamp);
          const isoTime =
            Number.isFinite(tsSeconds) && tsSeconds > 0
              ? new Date(tsSeconds * 1000).toISOString()
              : new Date().toISOString();

          const firstErr = Array.isArray(st?.errors) && st.errors.length > 0 ? st.errors[0] : null;
          const errorCode = firstErr?.code !== undefined ? String(firstErr.code) : '';
          const errorMessage =
            firstErr?.error_data?.details ||
            firstErr?.message ||
            firstErr?.title ||
            '';

          await recordWebhookDeliveryStatus({
            whatsappMessageId: wamid,
            status: rawStatus as WhatsAppDeliveryStatus,
            timestamp: isoTime,
            errorCode,
            errorMessage,
          });
        }
      }
    }

    // Meta requires a fast 200 OK acknowledgement for every webhook delivery
    return res.sendStatus(200);
  } catch (err) {
    console.error('Error processing Meta WhatsApp webhook:', err);
    return res.sendStatus(200);
  }
});

export default router;
