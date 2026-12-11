import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import mongoose from 'mongoose';
import Invoice, { IInvoice, IInvoiceItem, IInvoicePaymentEntry } from '../models/Invoice';
import Customer from '../models/Customer';
import { memoryStore } from '../memoryStore';
import { adminOnly, AuthRequest } from '../middleware/auth';
import { getSettings } from '../utils/featureFlags';
import { getOrGenerateInvoicePdf } from '../services/invoicePdfService';
import {
  createWhatsAppLog,
  formatCustomerWhatsAppPhone,
  getLatestWhatsAppStatusByInvoiceIds,
  getWhatsAppLogsForInvoice,
  isWhatsAppCloudConfigured,
  sendWhatsAppPdfDocument,
  uploadPdfToWhatsAppMedia,
} from '../services/whatsappCloudService';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;
const LOCAL_INVOICES_FILE = path.join(__dirname, '../../data/invoices.json');
const INVOICE_PDF_DIR = path.join(__dirname, '../../uploads/invoices');

// Duplicate-send guards: prevents concurrent or rapid accidental double-clicks per invoice
const inFlightWhatsAppSends = new Set<string>();
const recentWhatsAppSendAt = new Map<string, number>();
const DUPLICATE_SEND_COOLDOWN_MS = 15000;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function getInvoiceYearMonthPrefix(dateStr?: string): string {
  const trimmed = (dateStr || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match) {
    return `${match[1].slice(-2)}${match[2]}`;
  }
  const d = trimmed ? new Date(trimmed) : new Date();
  const safe = isNaN(d.getTime()) ? new Date() : d;
  const yy = String(safe.getFullYear()).slice(-2);
  const mm = String(safe.getMonth() + 1).padStart(2, '0');
  return `${yy}${mm}`;
}

export async function generateNextInvoiceId(dateStr?: string): Promise<string> {
  const prefix = getInvoiceYearMonthPrefix(dateStr);
  let existingIds: string[] = [];
  if (isDbConnected()) {
    const docs = await Invoice.find({}, { invoiceId: 1 }).lean();
    existingIds = docs.map((d: any) => String(d.invoiceId || ''));
  } else {
    existingIds = readLocalInvoices().map((inv) => String(inv.invoiceId || ''));
  }

  const usedSet = new Set(existingIds);
  let seq = existingIds.length + 1;
  let candidate = `${prefix}${String(seq).padStart(2, '0')}`;
  while (usedSet.has(candidate)) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(2, '0')}`;
  }
  return candidate;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Local dev persistence (used ONLY when MongoDB is not connected)
let localInvoicesCache: IInvoice[] | null = null;

function readLocalInvoices(): IInvoice[] {
  if (localInvoicesCache !== null) return localInvoicesCache;
  try {
    if (fs.existsSync(LOCAL_INVOICES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_INVOICES_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        localInvoicesCache = parsed;
        return localInvoicesCache;
      }
    }
  } catch (e) {}
  localInvoicesCache = [];
  return localInvoicesCache;
}

function writeLocalInvoices(list: IInvoice[]) {
  localInvoicesCache = list;
  try {
    const dir = path.dirname(LOCAL_INVOICES_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_INVOICES_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (e) {
    console.error('Failed to persist local invoices:', e);
  }
}

const cleanPhoneTail = (p?: string) => String(p || '').replace(/\D/g, '').slice(-10);

/**
 * Propagates updated customer details (name, phone, address, customerId)
 * to every invoice belonging to that customer (both MongoDB and local JSON store).
 */
export async function syncCustomerAcrossInvoices(
  prevCust: { customerId?: string; _id?: string; name?: string; phone?: string; secondaryPhone?: string } | null,
  nextCust: { customerId: string; name: string; phone: string; address: string }
): Promise<number> {
  const idCandidates = Array.from(
    new Set(
      [nextCust.customerId, prevCust?.customerId, prevCust?._id]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
    )
  );
  const idSetLower = new Set(idCandidates.map((v) => v.toLowerCase()));
  const oldPhones = new Set(
    [cleanPhoneTail(prevCust?.phone), cleanPhoneTail(prevCust?.secondaryPhone), cleanPhoneTail(nextCust.phone)]
      .filter((k) => k.length >= 7)
  );
  const oldNameLower = String(prevCust?.name || '').trim().toLowerCase();

  const matchesInvoice = (inv: any): boolean => {
    const invCid = String(inv?.customerId || '').trim().toLowerCase();
    if (invCid) return idSetLower.has(invCid);
    const invPhone = cleanPhoneTail(inv?.customerPhone);
    if (invPhone.length >= 7 && oldPhones.has(invPhone)) return true;
    const invName = String(inv?.customerName || '').trim().toLowerCase();
    if (oldNameLower && invName === oldNameLower) return true;
    return false;
  };

  let updatedCount = 0;

  if (isDbConnected()) {
    const allInvs = await Invoice.find().lean();
    const matchingIds = allInvs.filter(matchesInvoice).map((inv: any) => inv._id);
    if (matchingIds.length > 0) {
      const res = await Invoice.updateMany(
        { _id: { $in: matchingIds } },
        {
          $set: {
            customerId: nextCust.customerId,
            customerName: nextCust.name,
            customerPhone: nextCust.phone,
            customerAddress: nextCust.address,
          },
        }
      );
      updatedCount = res.modifiedCount || matchingIds.length;
    }
  } else {
    const list = readLocalInvoices();
    const now = new Date().toISOString();
    let changed = false;
    const nextList = list.map((inv) => {
      if (!matchesInvoice(inv)) return inv;
      changed = true;
      updatedCount += 1;
      return {
        ...inv,
        customerId: nextCust.customerId,
        customerName: nextCust.name,
        customerPhone: nextCust.phone,
        customerAddress: nextCust.address,
        updatedAt: now,
      };
    });
    if (changed) {
      writeLocalInvoices(nextList);
    }
  }

  return updatedCount;
}

async function hydrateInvoicesWithLiveCustomers(list: any[]): Promise<any[]> {
  if (!Array.isArray(list) || list.length === 0) return list;
  try {
    const custs: any[] = isDbConnected()
      ? await Customer.find().lean()
      : memoryStore.getAllCustomers();
    if (!custs || custs.length === 0) return list;

    const byCid = new Map<string, any>();
    const byNameCount = new Map<string, number>();
    const byName = new Map<string, any>();
    for (const c of custs) {
      const cid = String(c.customerId || '').trim().toLowerCase();
      if (cid) byCid.set(cid, c);
      if (c._id) byCid.set(String(c._id).trim().toLowerCase(), c);
      const nk = String(c.name || '').trim().toLowerCase();
      if (nk) {
        byNameCount.set(nk, (byNameCount.get(nk) || 0) + 1);
        byName.set(nk, c);
      }
    }

    return list.map((inv) => {
      if (!inv) return inv;
      const invCid = String(inv?.customerId || '').trim().toLowerCase();
      let cust = invCid ? byCid.get(invCid) : null;
      if (!cust && !invCid) {
        const nk = String(inv?.customerName || '').trim().toLowerCase();
        if (nk && byNameCount.get(nk) === 1) {
          cust = byName.get(nk);
        }
      }
      if (!cust) return inv;
      return {
        ...inv,
        customerId: cust.customerId || inv.customerId,
        customerName: cust.name || inv.customerName,
        customerPhone: cust.phone || inv.customerPhone,
        customerAddress: cust.address || inv.customerAddress,
      };
    });
  } catch {
    return list;
  }
}

const parseNonNegative = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
};

function sanitizePaymentEntries(
  rawPayments: unknown,
  fallbackMode: 'partial' | 'full',
  fallbackRate: number
): { ok: true; entries: IInvoicePaymentEntry[] } | { ok: false; message: string } {
  if (!Array.isArray(rawPayments)) {
    return { ok: true, entries: [] };
  }
  const entries: IInvoicePaymentEntry[] = [];
  for (let i = 0; i < rawPayments.length; i++) {
    const p: any = rawPayments[i] || {};
    const amtUsd = parseNonNegative(p.amountUsd);
    const amtIqdRaw =
      p.amountIqd !== undefined && p.amountIqd !== null && p.amountIqd !== ''
        ? parseNonNegative(p.amountIqd)
        : null;
    if (amtUsd === null || (p.amountIqd !== undefined && p.amountIqd !== null && p.amountIqd !== '' && amtIqdRaw === null)) {
      return { ok: false, message: `Payment #${i + 1}: Amounts must be valid non-negative numbers.` };
    }
    const rawRate = Number(p.exchangeRate);
    const rate = Number.isFinite(rawRate) && rawRate >= 1 && rawRate <= 1000000 ? rawRate : fallbackRate;
    const finalUsd = round2(amtUsd);
    const finalIqd = amtIqdRaw !== null ? Math.round(amtIqdRaw) : Math.round(finalUsd * rate);
    const paymentType: 'partial' | 'full' = p.paymentType === 'full' ? 'full' : fallbackMode;
    const paidAt =
      typeof p.paidAt === 'string' && p.paidAt.trim()
        ? p.paidAt.trim()
        : new Date().toISOString();
    const id =
      typeof p.id === 'string' && p.id.trim()
        ? p.id.trim()
        : `pay_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`;
    const adminNote = typeof p.adminNote === 'string' ? p.adminNote.trim() : '';

    entries.push({
      id,
      paymentType,
      amountUsd: finalUsd,
      amountIqd: finalIqd,
      exchangeRate: rate,
      paidAt,
      adminNote,
    });
  }
  return { ok: true, entries };
}

async function buildValidatedInvoicePayload(
  body: any,
  existingInvoice?: IInvoice | null
): Promise<{ ok: true; data: Omit<IInvoice, '_id' | 'createdAt' | 'updatedAt'> } | { ok: false; message: string }> {
  const existingInvoiceId = existingInvoice?.invoiceId;
  const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
  if (!customerName) {
    return { ok: false, message: 'Customer name is required.' };
  }

  const invoiceDate = typeof body.invoiceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.invoiceDate.trim())
    ? body.invoiceDate.trim()
    : getTodayIso();

  let invoiceId: string;
  if (existingInvoiceId && /^\d{6,}$/.test(existingInvoiceId.trim())) {
    const prefix = getInvoiceYearMonthPrefix(invoiceDate);
    const seqSuffix = existingInvoiceId.trim().slice(4);
    invoiceId = `${prefix}${seqSuffix}`;
  } else {
    invoiceId = await generateNextInvoiceId(invoiceDate);
  }

  let defaultRate = 1500;
  try {
    defaultRate = (await getSettings()).exchangeRate.usdToIqd || 1500;
  } catch {}
  const rawRate = Number(body.exchangeRate);
  const exchangeRate = Number.isFinite(rawRate) && rawRate >= 1 && rawRate <= 1000000 ? rawRate : defaultRate;

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return { ok: false, message: 'At least one product row is required.' };
  }

  const cleanItems: IInvoiceItem[] = [];
  for (let i = 0; i < body.items.length; i++) {
    const row = body.items[i] || {};
    const productName = typeof row.productName === 'string' ? row.productName.trim() : '';
    if (!productName) {
      return { ok: false, message: `Product #${i + 1}: Product name is required.` };
    }
    const qty = Number(row.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      return { ok: false, message: `Product #${i + 1}: Quantity must be greater than 0.` };
    }
    const unitUsd = parseNonNegative(row.unitPriceUsd);
    const unitIqdRaw = row.unitPriceIqd !== undefined && row.unitPriceIqd !== '' ? parseNonNegative(row.unitPriceIqd) : null;
    if (unitUsd === null || (row.unitPriceIqd !== undefined && row.unitPriceIqd !== '' && unitIqdRaw === null)) {
      return { ok: false, message: `Product #${i + 1}: Unit prices must be valid non-negative numbers.` };
    }
    const finalUnitUsd = round2(unitUsd);
    const finalUnitIqd = unitIqdRaw !== null ? Math.round(unitIqdRaw) : Math.round(finalUnitUsd * exchangeRate);
    const totalUsd = round2(qty * finalUnitUsd);
    const totalIqd = Math.round(qty * finalUnitIqd);

    cleanItems.push({
      ...(typeof row.sourceOrderId === 'string' && row.sourceOrderId.trim()
        ? { sourceOrderId: row.sourceOrderId.trim() }
        : {}),
      productName,
      quantity: Math.round(qty * 1000) / 1000,
      unitPriceUsd: finalUnitUsd,
      unitPriceIqd: finalUnitIqd,
      totalUsd,
      totalIqd,
    });
  }

  const subtotalUsd = round2(cleanItems.reduce((sum, it) => sum + it.totalUsd, 0));
  const subtotalIqd = Math.round(cleanItems.reduce((sum, it) => sum + it.totalIqd, 0));

  const discUsd = parseNonNegative(body.discountUsd);
  const discIqdRaw = body.discountIqd !== undefined && body.discountIqd !== '' ? parseNonNegative(body.discountIqd) : null;
  const advUsd = parseNonNegative(body.advancePaymentUsd);
  const advIqdRaw = body.advancePaymentIqd !== undefined && body.advancePaymentIqd !== '' ? parseNonNegative(body.advancePaymentIqd) : null;

  if (
    discUsd === null ||
    (body.discountIqd !== undefined && body.discountIqd !== '' && discIqdRaw === null) ||
    advUsd === null ||
    (body.advancePaymentIqd !== undefined && body.advancePaymentIqd !== '' && advIqdRaw === null)
  ) {
    return { ok: false, message: 'Discount and advance payment must be valid non-negative numbers.' };
  }

  const discountUsd = round2(discUsd);
  const discountIqd = discIqdRaw !== null ? Math.round(discIqdRaw) : Math.round(discountUsd * exchangeRate);
  const advancePaymentUsd = round2(advUsd);
  const advancePaymentIqd = advIqdRaw !== null ? Math.round(advIqdRaw) : Math.round(advancePaymentUsd * exchangeRate);

  const remainingBalanceUsd = Math.max(0, round2(subtotalUsd - discountUsd - advancePaymentUsd));
  const remainingBalanceIqd = Math.max(0, Math.round(subtotalIqd - discountIqd - advancePaymentIqd));

  const paymentMode: 'partial' | 'full' =
    body.paymentMode === 'full'
      ? 'full'
      : body.paymentMode === 'partial'
        ? 'partial'
        : existingInvoice?.paymentMode === 'full'
          ? 'full'
          : 'partial';

  let payments: IInvoicePaymentEntry[] = Array.isArray(existingInvoice?.payments)
    ? existingInvoice!.payments
    : [];
  if (Array.isArray(body.payments)) {
    const parsed = sanitizePaymentEntries(body.payments, paymentMode, exchangeRate);
    if (!parsed.ok) return parsed;
    payments = parsed.entries;
  }

  return {
    ok: true,
    data: {
      invoiceId,
      invoiceDate,
      customerId: typeof body.customerId === 'string' ? body.customerId.trim() : '',
      customerName,
      customerPhone: typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '',
      customerAddress: typeof body.customerAddress === 'string' ? body.customerAddress.trim() : '',
      exchangeRate,
      items: cleanItems,
      subtotalUsd,
      subtotalIqd,
      discountUsd,
      discountIqd,
      advancePaymentUsd,
      advancePaymentIqd,
      remainingBalanceUsd,
      remainingBalanceIqd,
      paymentMode,
      payments,
      notes: typeof body.notes === 'string' ? body.notes.trim() : '',
    },
  };
}

// GET /api/invoices/public/:token/:filename? - Public direct PDF invoice link for WhatsApp delivery
router.get('/public/:token/:filename?', async (req: Request, res: Response) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!/^[a-f0-9]{16,64}$/i.test(token)) {
      return res.status(400).json({ message: 'Invalid invoice PDF link.' });
    }
    const filePath = path.join(INVOICE_PDF_DIR, `${token}.pdf`);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Invoice PDF not found.' });
    }
    const requestedName = String(req.params.filename || `Invoice_${token.slice(0, 8)}.pdf`)
      .replace(/[^\w.\-\u0600-\u06FF]+/g, '_');
    const safeFilename = requestedName.toLowerCase().endsWith('.pdf') ? requestedName : `${requestedName}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(filePath);
  } catch (err: any) {
    console.error('Error serving public invoice PDF:', err);
    return res.status(500).json({ message: 'Failed to load invoice PDF.' });
  }
});

// POST /api/invoices/:id/pdf - Store generated A4 PDF for WhatsApp sharing (and send via WhatsApp Cloud API if configured)
router.post('/:id/pdf', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id.trim();
    const { pdfBase64, filename, customerPhone } = req.body || {};
    if (typeof pdfBase64 !== 'string' || pdfBase64.length < 100) {
      return res.status(400).json({ message: 'Valid PDF data is required.' });
    }

    let existing: any = null;
    if (isDbConnected()) {
      if (mongoose.Types.ObjectId.isValid(id)) {
        existing = await Invoice.findById(id).lean();
      }
      if (!existing) {
        existing = await Invoice.findOne({ invoiceId: id }).lean();
      }
    } else {
      const list = readLocalInvoices();
      existing = list.find((inv) => inv._id === id || inv.invoiceId === id) || null;
    }

    if (!existing) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    const cleanBase64 = pdfBase64.replace(/^data:application\/pdf;base64,/i, '').trim();
    const pdfBuffer = Buffer.from(cleanBase64, 'base64');
    if (pdfBuffer.length < 100) {
      return res.status(400).json({ message: 'Invalid PDF file payload.' });
    }

    const token =
      existing.pdfShareToken && /^[a-f0-9]{16,64}$/i.test(existing.pdfShareToken)
        ? existing.pdfShareToken
        : crypto.randomBytes(16).toString('hex');

    if (!fs.existsSync(INVOICE_PDF_DIR)) {
      fs.mkdirSync(INVOICE_PDF_DIR, { recursive: true });
    }
    const filePath = path.join(INVOICE_PDF_DIR, `${token}.pdf`);
    fs.writeFileSync(filePath, pdfBuffer);

    if (existing.pdfShareToken !== token) {
      if (isDbConnected()) {
        await Invoice.findByIdAndUpdate(existing._id, { $set: { pdfShareToken: token } });
      } else {
        const list = readLocalInvoices();
        const idx = list.findIndex((inv) => inv._id === existing._id || inv.invoiceId === existing.invoiceId);
        if (idx !== -1) {
          const nextList = [...list];
          nextList[idx] = { ...nextList[idx], pdfShareToken: token };
          writeLocalInvoices(nextList);
        }
      }
    }

    const safeName = String(filename || `Invoice_${existing.invoiceId}.pdf`)
      .replace(/[^\w.\-\u0600-\u06FF]+/g, '_');
    const finalName = safeName.toLowerCase().endsWith('.pdf') ? safeName : `${safeName}.pdf`;
    const pdfPath = `/api/invoices/public/${token}/${encodeURIComponent(finalName)}`;

    // Optional automatic direct PDF send via Meta WhatsApp Cloud API if credentials are configured in .env
    let sentViaCloudApi = false;
    const waToken = process.env.WHATSAPP_CLOUD_TOKEN;
    const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const rawDest = String(customerPhone || existing.customerPhone || '').replace(/\D/g, '');
    if (waToken && waPhoneId && rawDest.length >= 7) {
      try {
        const form = new FormData();
        form.append('messaging_product', 'whatsapp');
        form.append('type', 'application/pdf');
        form.append('file', new Blob([pdfBuffer], { type: 'application/pdf' }), finalName);

        const uploadResp = await fetch(`https://graph.facebook.com/v20.0/${waPhoneId}/media`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${waToken}` },
          body: form as any,
        });
        const uploadData: any = await uploadResp.json();

        if (uploadResp.ok && uploadData?.id) {
          const sendResp = await fetch(`https://graph.facebook.com/v20.0/${waPhoneId}/messages`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${waToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: rawDest,
              type: 'document',
              document: {
                id: uploadData.id,
                filename: finalName,
                caption: `OrderCenter — پسوڵەی کڕین #${existing.invoiceId}`,
              },
            }),
          });
          if (sendResp.ok) {
            sentViaCloudApi = true;
          }
        }
      } catch (cloudErr) {
        console.error('WhatsApp Cloud API PDF send failed (falling back to browser delivery):', cloudErr);
      }
    }

    return res.json({
      token,
      filename: finalName,
      pdfPath,
      sentViaCloudApi,
    });
  } catch (err: any) {
    console.error('Error storing invoice PDF:', err);
    return res.status(500).json({ message: 'Failed to prepare invoice PDF.' });
  }
});

// GET /api/invoices - list all invoices (supports optional ?search=)
router.get('/', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    let list: any[];
    if (isDbConnected()) {
      list = await Invoice.find().sort({ createdAt: -1 }).lean();
    } else {
      list = [...readLocalInvoices()].sort((a, b) => {
        const ta = new Date(a.createdAt || 0).getTime();
        const tb = new Date(b.createdAt || 0).getTime();
        return tb - ta;
      });
    }
    list = await hydrateInvoicesWithLiveCustomers(list);
    if (search) {
      list = list.filter(
        (inv) =>
          (inv.invoiceId || '').toLowerCase().includes(search) ||
          (inv.customerName || '').toLowerCase().includes(search) ||
          (inv.customerPhone || '').toLowerCase().includes(search)
      );
    }
    const latestWaMap = await getLatestWhatsAppStatusByInvoiceIds(
      list.map((inv) => String(inv.invoiceId || '')).filter(Boolean)
    );
    const enriched = list.map((inv) => {
      const latest = latestWaMap.get(String(inv.invoiceId || ''));
      if (!latest) return inv;
      return {
        ...inv,
        lastWhatsAppStatus: latest.status,
        lastWhatsAppSentAt: latest.sentAt,
        lastWhatsAppMessageId: latest.whatsappMessageId,
        lastWhatsAppError: latest.errorMessage || '',
      };
    });
    return res.json(enriched);
  } catch (err: any) {
    console.error('Error fetching invoices:', err);
    return res.status(500).json({ message: 'Failed to load invoices.' });
  }
});

// GET /api/invoices/:id - get single invoice
router.get('/:id', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id.trim();
    let found: any = null;
    if (isDbConnected()) {
      if (mongoose.Types.ObjectId.isValid(id)) {
        found = await Invoice.findById(id).lean();
      }
      if (!found) {
        found = await Invoice.findOne({ invoiceId: id }).sort({ createdAt: -1 }).lean();
      }
    } else {
      const list = readLocalInvoices();
      found = list.find((inv) => inv._id === id) || list.find((inv) => inv.invoiceId === id) || null;
    }
    if (!found) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }
    const [hydrated] = await hydrateInvoicesWithLiveCustomers([found]);
    const latestMap = await getLatestWhatsAppStatusByInvoiceIds([String((hydrated || found).invoiceId || '')]);
    const latest = latestMap.get(String((hydrated || found).invoiceId || ''));
    return res.json(
      latest
        ? {
            ...(hydrated || found),
            lastWhatsAppStatus: latest.status,
            lastWhatsAppSentAt: latest.sentAt,
            lastWhatsAppMessageId: latest.whatsappMessageId,
            lastWhatsAppError: latest.errorMessage || '',
          }
        : hydrated || found
    );
  } catch (err: any) {
    console.error('Error fetching invoice:', err);
    return res.status(500).json({ message: 'Failed to load invoice.' });
  }
});

// POST /api/invoices - create new invoice
router.post('/', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const validated = await buildValidatedInvoicePayload(req.body || {});
    if (!validated.ok) {
      return res.status(400).json({ message: validated.message });
    }

    let created: any;
    if (isDbConnected()) {
      const doc = await new Invoice(validated.data).save();
      created = doc.toObject();
    } else {
      const now = new Date().toISOString();
      created = {
        _id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ...validated.data,
        createdAt: now,
        updatedAt: now,
      };
      const list = readLocalInvoices();
      writeLocalInvoices([created, ...list]);
    }

    return res.status(201).json({
      message: 'Invoice created successfully.',
      invoice: created,
    });
  } catch (err: any) {
    console.error('Error creating invoice:', err);
    return res.status(500).json({ message: 'Failed to create invoice.' });
  }
});

// PUT /api/invoices/:id - update existing invoice
router.put('/:id', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id.trim();

    let existing: any = null;
    if (isDbConnected()) {
      if (mongoose.Types.ObjectId.isValid(id)) {
        existing = await Invoice.findById(id).lean();
      }
      if (!existing) {
        existing = await Invoice.findOne({ invoiceId: id }).lean();
      }
    } else {
      const list = readLocalInvoices();
      existing = list.find((inv) => inv._id === id || inv.invoiceId === id) || null;
    }

    if (!existing) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    const validated = await buildValidatedInvoicePayload(req.body || {}, existing);
    if (!validated.ok) {
      return res.status(400).json({ message: validated.message });
    }

    let updated: any = null;
    if (isDbConnected()) {
      updated = await Invoice.findByIdAndUpdate(existing._id, { $set: validated.data }, { new: true, runValidators: true }).lean();
    } else {
      const list = readLocalInvoices();
      const idx = list.findIndex((inv) => inv._id === existing._id || inv.invoiceId === existing.invoiceId);
      if (idx !== -1) {
        const now = new Date().toISOString();
        updated = {
          ...list[idx],
          ...validated.data,
          _id: list[idx]._id,
          createdAt: list[idx].createdAt,
          updatedAt: now,
        };
        const nextList = [...list];
        nextList[idx] = updated;
        writeLocalInvoices(nextList);
      }
    }

    if (!updated) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    return res.json({
      message: 'Invoice updated successfully.',
      invoice: updated,
    });
  } catch (err: any) {
    console.error('Error updating invoice:', err);
    return res.status(500).json({ message: 'Failed to update invoice.' });
  }
});

// PUT /api/invoices/:id/payments - save partial or full payment records for an invoice
router.put('/:id/payments', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id.trim();

    let existing: any = null;
    if (isDbConnected()) {
      if (mongoose.Types.ObjectId.isValid(id)) {
        existing = await Invoice.findById(id).lean();
      }
      if (!existing) {
        existing = await Invoice.findOne({ invoiceId: id }).lean();
      }
    } else {
      const list = readLocalInvoices();
      existing = list.find((inv) => inv._id === id || inv.invoiceId === id) || null;
    }

    if (!existing) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    const body = req.body || {};
    const paymentMode: 'partial' | 'full' = body.paymentMode === 'full' ? 'full' : 'partial';
    const fallbackRate = Number(existing.exchangeRate) >= 1 ? Number(existing.exchangeRate) : 1500;
    const parsed = sanitizePaymentEntries(body.payments, paymentMode, fallbackRate);
    if (!parsed.ok) {
      return res.status(400).json({ message: parsed.message });
    }

    const entries = paymentMode === 'full' ? parsed.entries.slice(0, 1) : parsed.entries;
    const totalPaidUsd = round2(entries.reduce((s, p) => s + p.amountUsd, 0));
    const totalPaidIqd = Math.round(entries.reduce((s, p) => s + p.amountIqd, 0));
    const subtotalUsd = Number(existing.subtotalUsd) || 0;
    const subtotalIqd = Number(existing.subtotalIqd) || 0;
    const discountUsd = Number(existing.discountUsd) || 0;
    const discountIqd = Number(existing.discountIqd) || 0;

    const remainingBalanceUsd = Math.max(0, round2(subtotalUsd - discountUsd - totalPaidUsd));
    const remainingBalanceIqd = Math.max(0, Math.round(subtotalIqd - discountIqd - totalPaidIqd));

    const updateFields = {
      paymentMode,
      payments: entries,
      advancePaymentUsd: totalPaidUsd,
      advancePaymentIqd: totalPaidIqd,
      remainingBalanceUsd,
      remainingBalanceIqd,
    };

    let updated: any = null;
    if (isDbConnected()) {
      updated = await Invoice.findByIdAndUpdate(
        existing._id,
        { $set: updateFields },
        { new: true, runValidators: true }
      ).lean();
    } else {
      const list = readLocalInvoices();
      const idx = list.findIndex((inv) => inv._id === existing._id || inv.invoiceId === existing.invoiceId);
      if (idx !== -1) {
        const now = new Date().toISOString();
        updated = {
          ...list[idx],
          ...updateFields,
          updatedAt: now,
        };
        const nextList = [...list];
        nextList[idx] = updated;
        writeLocalInvoices(nextList);
      }
    }

    if (!updated) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    return res.json({
      message: 'Invoice payments saved successfully.',
      invoice: updated,
    });
  } catch (err: any) {
    console.error('Error updating invoice payments:', err);
    return res.status(500).json({ message: 'Failed to update invoice payments.' });
  }
});

// POST /api/invoices/:id/send-whatsapp
// Fully automated 1-click official Meta WhatsApp Business Cloud API PDF sender.
// 1. Retrieves invoice & customer's registered WhatsApp number from database
// 2. Generates or retrieves Kurdish A4 PDF purely on the backend (no browser download)
// 3. Uploads PDF via official WhatsApp Media API
// 4. Sends PDF document (or approved template) via official WhatsApp Messages API
// 5. Persists full delivery log (invoice ID, customer ID, wamid, status, timestamp)
router.post('/:id/send-whatsapp', adminOnly, async (req: AuthRequest, res: Response) => {
  const rawId = req.params.id.trim();
  const forceRetry = Boolean(req.body?.forceRetry);

  let found: any = null;
  try {
    if (isDbConnected()) {
      if (mongoose.Types.ObjectId.isValid(rawId)) {
        found = await Invoice.findById(rawId).lean();
      }
      if (!found) {
        found = await Invoice.findOne({ invoiceId: rawId }).sort({ createdAt: -1 }).lean();
      }
    } else {
      const list = readLocalInvoices();
      found = list.find((inv) => inv._id === rawId) || list.find((inv) => inv.invoiceId === rawId) || null;
    }
  } catch (err) {
    console.error('Error loading invoice for WhatsApp send:', err);
    return res.status(500).json({ message: 'Could not load invoice from database.', retryable: true });
  }

  if (!found) {
    return res.status(404).json({ message: 'Invoice not found.', retryable: false });
  }

  const lockKey = String(found._id || found.invoiceId);
  if (inFlightWhatsAppSends.has(lockKey)) {
    return res.status(409).json({
      code: 'SEND_IN_PROGRESS',
      message: `Invoice #${found.invoiceId} is already being sent via WhatsApp. Please wait a moment.`,
      retryable: false,
    });
  }

  const lastSentTs = recentWhatsAppSendAt.get(lockKey);
  if (!forceRetry && lastSentTs && Date.now() - lastSentTs < DUPLICATE_SEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((DUPLICATE_SEND_COOLDOWN_MS - (Date.now() - lastSentTs)) / 1000);
    return res.status(429).json({
      code: 'DUPLICATE_PREVENTED',
      message: `Invoice #${found.invoiceId} was just sent via WhatsApp. Please wait ${waitSec}s before sending again to prevent duplicate messages.`,
      retryable: true,
    });
  }

  inFlightWhatsAppSends.add(lockKey);
  const sentAt = new Date().toISOString();
  const sentBy = req.user?.email || req.user?.id || 'admin';

  try {
    // Hydrate with live Customer record from database so we always use the customer's registered phone
    const [invoice] = await hydrateInvoicesWithLiveCustomers([found]);
    let registeredCustomer: any = null;
    const custList: any[] = isDbConnected()
      ? await Customer.find().lean()
      : memoryStore.getAllCustomers();

    const invCid = String(invoice.customerId || '').trim().toLowerCase();
    if (invCid) {
      registeredCustomer =
        custList.find(
          (c) =>
            String(c.customerId || '').trim().toLowerCase() === invCid ||
            String(c._id || '').trim().toLowerCase() === invCid
        ) || null;
    }
    if (!registeredCustomer && invoice.customerName) {
      const nameKey = String(invoice.customerName).trim().toLowerCase();
      const matchesByName = custList.filter((c) => String(c.name || '').trim().toLowerCase() === nameKey);
      if (matchesByName.length === 1) {
        registeredCustomer = matchesByName[0];
      }
    }

    const customerId = String(registeredCustomer?.customerId || invoice.customerId || '').trim();
    const customerName = String(registeredCustomer?.name || invoice.customerName || '').trim();
    const registeredPhoneRaw = String(
      registeredCustomer?.phone || invoice.customerPhone || registeredCustomer?.secondaryPhone || ''
    ).trim();

    const phoneResult = formatCustomerWhatsAppPhone(registeredPhoneRaw);
    if (!phoneResult.ok) {
      const failLog = await createWhatsAppLog({
        invoiceId: invoice.invoiceId,
        invoiceDbId: String(invoice._id || ''),
        customerId,
        customerName,
        recipientPhone: registeredPhoneRaw,
        whatsappMessageId: '',
        mediaId: '',
        filename: '',
        messageType: 'document',
        templateName: '',
        status: 'failed',
        errorCode: 'INVALID_CUSTOMER_PHONE',
        errorMessage: phoneResult.message,
        sentBy,
        sentAt,
        statusHistory: [{ status: 'failed', timestamp: sentAt, errorCode: 'INVALID_CUSTOMER_PHONE', errorMessage: phoneResult.message }],
      });
      return res.status(400).json({
        code: 'INVALID_CUSTOMER_PHONE',
        message: phoneResult.message,
        retryable: false,
        log: failLog,
      });
    }

    if (!isWhatsAppCloudConfigured()) {
      const notConfiguredMsg =
        'WhatsApp Business Cloud API is not configured on the backend. Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID to backend/.env and restart the server.';
      const failLog = await createWhatsAppLog({
        invoiceId: invoice.invoiceId,
        invoiceDbId: String(invoice._id || ''),
        customerId,
        customerName,
        recipientPhone: phoneResult.e164Digits,
        whatsappMessageId: '',
        mediaId: '',
        filename: '',
        messageType: 'document',
        templateName: '',
        status: 'failed',
        errorCode: 'WHATSAPP_NOT_CONFIGURED',
        errorMessage: notConfiguredMsg,
        sentBy,
        sentAt,
        statusHistory: [{ status: 'failed', timestamp: sentAt, errorCode: 'WHATSAPP_NOT_CONFIGURED', errorMessage: notConfiguredMsg }],
      });
      return res.status(503).json({
        code: 'WHATSAPP_NOT_CONFIGURED',
        message: notConfiguredMsg,
        retryable: true,
        log: failLog,
      });
    }

    // Generate or retrieve the Kurdish A4 PDF purely on the backend (no download to admin's computer)
    const { buffer: pdfBuffer, filename } = await getOrGenerateInvoicePdf(invoice);

    // Step 1: Upload PDF via official Meta WhatsApp Media API
    const uploadResult = await uploadPdfToWhatsAppMedia(pdfBuffer, filename);
    if (!uploadResult.ok) {
      const failLog = await createWhatsAppLog({
        invoiceId: invoice.invoiceId,
        invoiceDbId: String(invoice._id || ''),
        customerId,
        customerName,
        recipientPhone: phoneResult.e164Digits,
        whatsappMessageId: '',
        mediaId: '',
        filename,
        messageType: 'document',
        templateName: '',
        status: 'failed',
        errorCode: uploadResult.code,
        errorMessage: uploadResult.message,
        sentBy,
        sentAt,
        statusHistory: [{ status: 'failed', timestamp: sentAt, errorCode: uploadResult.code, errorMessage: uploadResult.message }],
      });
      return res.status(502).json({
        code: uploadResult.code,
        message: `WhatsApp media upload failed: ${uploadResult.message}`,
        retryable: true,
        log: failLog,
      });
    }

    // Step 2: Send PDF document via official Meta WhatsApp Messages API
    const sendResult = await sendWhatsAppPdfDocument({
      recipientPhone: phoneResult.e164Digits,
      mediaId: uploadResult.mediaId,
      filename,
      customerName,
      invoiceId: invoice.invoiceId,
    });

    if (!sendResult.ok) {
      const failLog = await createWhatsAppLog({
        invoiceId: invoice.invoiceId,
        invoiceDbId: String(invoice._id || ''),
        customerId,
        customerName,
        recipientPhone: phoneResult.e164Digits,
        whatsappMessageId: '',
        mediaId: uploadResult.mediaId,
        filename,
        messageType: 'document',
        templateName: '',
        status: 'failed',
        errorCode: sendResult.code,
        errorMessage: sendResult.message,
        sentBy,
        sentAt,
        statusHistory: [{ status: 'failed', timestamp: sentAt, errorCode: sendResult.code, errorMessage: sendResult.message }],
      });
      return res.status(502).json({
        code: sendResult.code,
        requiresTemplate: Boolean(sendResult.requiresTemplate),
        message: sendResult.message,
        retryable: true,
        log: failLog,
      });
    }

    // Meta accepted the message and issued a real wamid — record honest initial status ('accepted')
    // Real downstream statuses ('sent' -> 'delivered' -> 'read' or 'failed') update via POST /api/whatsapp/webhook
    recentWhatsAppSendAt.set(lockKey, Date.now());
    const successLog = await createWhatsAppLog({
      invoiceId: invoice.invoiceId,
      invoiceDbId: String(invoice._id || ''),
      customerId,
      customerName,
      recipientPhone: phoneResult.e164Digits,
      whatsappMessageId: sendResult.whatsappMessageId,
      mediaId: uploadResult.mediaId,
      filename,
      messageType: sendResult.messageType,
      templateName: sendResult.templateName,
      status: 'accepted',
      errorCode: '',
      errorMessage: '',
      sentBy,
      sentAt,
      statusHistory: [{ status: 'accepted', timestamp: sentAt }],
    });

    return res.json({
      ok: true,
      message: 'Invoice PDF sent successfully via WhatsApp.',
      deliveryStatus: 'accepted',
      whatsappMessageId: sendResult.whatsappMessageId,
      recipientPhone: phoneResult.e164Digits,
      filename,
      log: successLog,
    });
  } catch (err: any) {
    console.error('Unexpected error sending invoice PDF via WhatsApp:', err);
    return res.status(500).json({
      code: 'INTERNAL_ERROR',
      message: err?.message || 'Unexpected server error while sending invoice PDF via WhatsApp.',
      retryable: true,
    });
  } finally {
    inFlightWhatsAppSends.delete(lockKey);
  }
});

// GET /api/invoices/:id/whatsapp-logs - Retrieve WhatsApp sending & webhook delivery log history for an invoice
router.get('/:id/whatsapp-logs', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.id.trim();
    let found: any = null;
    if (isDbConnected()) {
      if (mongoose.Types.ObjectId.isValid(rawId)) {
        found = await Invoice.findById(rawId).lean();
      }
      if (!found) {
        found = await Invoice.findOne({ invoiceId: rawId }).sort({ createdAt: -1 }).lean();
      }
    } else {
      const list = readLocalInvoices();
      found = list.find((inv) => inv._id === rawId) || list.find((inv) => inv.invoiceId === rawId) || null;
    }

    const invoiceId = found?.invoiceId || rawId;
    const invoiceDbId = found?._id ? String(found._id) : undefined;
    const logs = await getWhatsAppLogsForInvoice(invoiceId, invoiceDbId);
    return res.json(logs);
  } catch (err) {
    console.error('Error fetching WhatsApp logs:', err);
    return res.status(500).json({ message: 'Failed to load WhatsApp delivery logs.' });
  }
});

// DELETE /api/invoices/:id - delete invoice
router.delete('/:id', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id.trim();
    if (isDbConnected()) {
      let deleted = 0;
      if (mongoose.Types.ObjectId.isValid(id)) {
        deleted = (await Invoice.deleteOne({ _id: id })).deletedCount || 0;
      }
      if (deleted === 0) {
        deleted = (await Invoice.deleteOne({ invoiceId: id })).deletedCount || 0;
      }
      if (deleted === 0) {
        return res.status(404).json({ message: 'Invoice not found.' });
      }
    } else {
      const list = readLocalInvoices();
      const idx = list.findIndex((inv) => inv._id === id || inv.invoiceId === id);
      if (idx === -1) {
        return res.status(404).json({ message: 'Invoice not found.' });
      }
      const nextList = list.filter((_, i) => i !== idx);
      writeLocalInvoices(nextList);
    }

    return res.json({ message: 'Invoice deleted successfully.' });
  } catch (err: any) {
    console.error('Error deleting invoice:', err);
    return res.status(500).json({ message: 'Failed to delete invoice.' });
  }
});

export default router;
