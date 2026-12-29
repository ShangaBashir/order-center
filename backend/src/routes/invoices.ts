import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import mongoose from 'mongoose';
import Invoice, {
  IInvoice,
  IInvoiceApproval,
  IInvoiceApprovalHistoryEntry,
  IInvoiceItem,
  IInvoicePaymentEntry,
  IInvoiceRefundEntry,
} from '../models/Invoice';
import Customer from '../models/Customer';
import { memoryStore } from '../memoryStore';
import { adminOnly, authMiddleware, AuthRequest, requireAdminOrPermission } from '../middleware/auth';
import { loadAccount, normId, phoneKey } from '../utils/orderAccess';
import { realtimeHub } from '../realtime';
import { getSettings, isFeatureOn, sendFeatureDisabled } from '../utils/featureFlags';
import { getOrGenerateInvoicePdf } from '../services/invoicePdfService';
import { renderHtmlToA4PdfBuffer } from '../services/chromiumPdfService';
import {
  getStampSignatureConfig,
  recordStampSignatureAudit,
  resolveInvoiceApprovalImages,
} from '../services/stampSignatureService';
import {
  createWhatsAppLog,
  formatCustomerWhatsAppPhone,
  getLatestWhatsAppStatusByInvoiceIds,
  getWhatsAppLogsForInvoice,
  isWhatsAppCloudConfigured,
  sendWhatsAppPdfDocument,
  uploadPdfToWhatsAppMedia,
} from '../services/whatsappCloudService';
import {
  getLinkedWhatsAppStatus,
  isLinkedWhatsAppConnected,
  sendInvoicePdfViaLinkedWhatsApp,
} from '../services/whatsappWebService';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;
const LOCAL_INVOICES_FILE = path.join(__dirname, '../../data/invoices.json');
const INVOICE_PDF_DIR = path.join(__dirname, '../../uploads/invoices');

// Duplicate-send guards: prevents concurrent or rapid accidental double-clicks per invoice
const inFlightWhatsAppSends = new Set<string>();
const recentWhatsAppSendAt = new Map<string, number>();
const DUPLICATE_SEND_COOLDOWN_MS = 15000;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Computes a deterministic financial revision identifier for an invoice.
 * Changes whenever products, quantities, unit/line prices, subtotal, or discount are modified.
 * Normal payment/refund receipt updates do NOT alter this financial content fingerprint.
 */
export function computeInvoiceFinancialRevisionId(inv: {
  items?: IInvoiceItem[];
  subtotalUsd?: number;
  discountUsd?: number;
}): string {
  const canonicalItems = (Array.isArray(inv?.items) ? inv.items : []).map((it) => ({
    productName: String(it?.productName || '').trim(),
    quantity: Math.round((Number(it?.quantity) || 0) * 1000) / 1000,
    unitPriceUsd: round2(Number(it?.unitPriceUsd) || 0),
    totalUsd: round2(Number(it?.totalUsd) || 0),
  }));
  const payload = JSON.stringify({
    items: canonicalItems,
    subtotalUsd: round2(Number(inv?.subtotalUsd) || 0),
    discountUsd: round2(Number(inv?.discountUsd) || 0),
  });
  return `rev_${crypto.createHash('sha256').update(payload).digest('hex').slice(0, 12)}`;
}

/**
 * Strips all internal cost, profit, admin payment notes, and private fields before returning an invoice to a customer.
 */
function sanitizeInvoiceForCustomer(inv: any) {
  const safeItems = (Array.isArray(inv?.items) ? inv.items : []).map((it: any) => ({
    sourceOrderId: it.sourceOrderId || '',
    productName: it.productName || '',
    quantity: Number(it.quantity) || 0,
    unitPriceUsd: round2(Number(it.unitPriceUsd) || 0),
    totalUsd: round2(Number(it.totalUsd) || 0),
  }));
  const safePayments = (Array.isArray(inv?.payments) ? inv.payments : []).map((p: any) => ({
    id: p.id,
    paymentType: p.paymentType,
    amountUsd: round2(Number(p.amountUsd) || 0),
    paidAt: p.paidAt,
  }));
  const safeRefunds = (Array.isArray(inv?.refunds) ? inv.refunds : []).map((r: any) => ({
    id: r.id,
    refundRef: r.refundRef,
    amountUsd: round2(Number(r.amountUsd) || 0),
    reason: r.reason,
    refundedAt: r.refundedAt,
  }));
  return {
    _id: inv._id,
    invoiceId: inv.invoiceId,
    invoiceDate: inv.invoiceDate,
    customerId: inv.customerId || '',
    customerName: inv.customerName || '',
    customerPhone: inv.customerPhone || '',
    customerAddress: inv.customerAddress || '',
    items: safeItems,
    subtotalUsd: round2(Number(inv.subtotalUsd) || 0),
    discountUsd: round2(Number(inv.discountUsd) || 0),
    advancePaymentUsd: round2(Number(inv.advancePaymentUsd) || 0),
    remainingBalanceUsd: Math.max(0, round2(Number(inv.remainingBalanceUsd) || 0)),
    paymentMode: inv.paymentMode || 'partial',
    payments: safePayments,
    refunds: safeRefunds,
    totalRefundedUsd: round2(Number(inv.totalRefundedUsd) || 0),
    notes: inv.notes || '',
    approval: inv.approval
      ? {
          stampApplied: Boolean(inv.approval.stampApplied),
          signatureApplied: Boolean(inv.approval.signatureApplied),
          stampAppliedAt: inv.approval.stampAppliedAt || null,
          signatureAppliedAt: inv.approval.signatureAppliedAt || null,
        }
      : { stampApplied: false, signatureApplied: false, stampAppliedAt: null, signatureAppliedAt: null },
    createdAt: inv.createdAt,
    updatedAt: inv.updatedAt,
  };
}

function invoiceBelongsToCustomerAccount(inv: any, account: { customerId?: string; phone?: string } | null): boolean {
  if (!account || !account.customerId) return false;
  const invCid = normId(inv?.customerId);
  if (invCid) return invCid === normId(account.customerId);
  const acctPhone = phoneKey(account.phone);
  return acctPhone.length >= 7 && phoneKey(inv?.customerPhone) === acctPhone;
}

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

export function readLocalInvoices(): IInvoice[] {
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

export function writeLocalInvoices(list: IInvoice[]) {
  localInvoicesCache = list;
  try {
    const dir = path.dirname(LOCAL_INVOICES_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_INVOICES_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (e) {
    console.error('Failed to persist local invoices:', e);
  }
}

const toAsciiDigits = (value: string) =>
  value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizeInvoiceLookupKey = (raw: string): string =>
  toAsciiDigits(String(raw || ''))
    .trim()
    .replace(/^#+/, '')
    .replace(/^inv[-#\s]*/i, '')
    .trim()
    .toLowerCase();

/**
 * Finds an invoice by its Invoice ID (supports optional leading "#", "INV-", and Arabic/Persian digits).
 * Queries MongoDB when connected, or falls back to the local dev invoice store when offline.
 */
export async function findInvoiceByInvoiceId(rawId: string): Promise<IInvoice | null> {
  const cleanedRaw = toAsciiDigits(String(rawId || '')).trim();
  const stripped = normalizeInvoiceLookupKey(cleanedRaw);
  if (!stripped) return null;

  if (isDbConnected()) {
    try {
      const candidates = Array.from(new Set([cleanedRaw, stripped, `#${stripped}`].filter(Boolean)));
      const orClauses: any[] = candidates.map((c) => ({
        invoiceId: new RegExp(`^${escapeRegex(c)}$`, 'i'),
      }));
      const doc: any = await Invoice.findOne({ $or: orClauses }).lean();
      return doc || null;
    } catch (e) {
      return null;
    }
  }

  const list = readLocalInvoices();
  return (
    list.find((inv) => {
      const storedRaw = toAsciiDigits(String(inv.invoiceId || '')).trim().toLowerCase();
      const storedKey = normalizeInvoiceLookupKey(storedRaw);
      return (
        storedRaw === cleanedRaw.toLowerCase() ||
        storedKey === stripped
      );
    }) || null
  );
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
  const matchesInvoice = (inv: any): boolean => {
    const invCid = String(inv?.customerId || '').trim().toLowerCase();
    if (invCid) return idSetLower.has(invCid);
    // Invoices without a Customer ID are matched by phone only (never by name: different people can share a name)
    const invPhone = cleanPhoneTail(inv?.customerPhone);
    return invPhone.length >= 7 && oldPhones.has(invPhone);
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

  if (updatedCount > 0) {
    broadcastInvoiceEvent('INVOICE_UPDATED');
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
      // Never guess the customer by name (different people share names); Customer ID only
      if (false && !cust && !invCid) {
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

  const parseOptionalRate = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 1 && n <= 1000000 ? n : exchangeRate;
  };
  const parseSourceCurrency = (v: unknown): 'USD' | 'IQD' => (v === 'IQD' ? 'IQD' : 'USD');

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
    const sourceOrderId =
      typeof row.sourceOrderId === 'string' && row.sourceOrderId.trim() ? row.sourceOrderId.trim() : '';

    const hasManualPricing =
      !sourceOrderId &&
      (row.costPriceUsd !== undefined ||
        row.sellingPriceUsd !== undefined ||
        row.costShippingFeeUsd !== undefined ||
        row.sellShippingFeeUsd !== undefined ||
        row.discountUsd !== undefined ||
        row.shippingWeightKg !== undefined);

    if (hasManualPricing) {
      const weightKg = parseNonNegative(row.shippingWeightKg);
      if (weightKg === null) {
        return { ok: false, message: `Product #${i + 1}: Shipping Quantity (kg) must be a valid non-negative number.` };
      }

      const costRate = parseOptionalRate(row.costExchangeRate);
      const sellRate = parseOptionalRate(row.sellingExchangeRate);
      const costShipRate = parseOptionalRate(row.costShippingExchangeRate);
      const sellShipRate = parseOptionalRate(row.sellShippingExchangeRate);
      const discRate = parseOptionalRate(row.discountExchangeRate);

      const costUsd = parseNonNegative(row.costPriceUsd);
      const costIqdRaw =
        row.costPriceIqd !== undefined && row.costPriceIqd !== '' ? parseNonNegative(row.costPriceIqd) : null;
      const sellUsd = parseNonNegative(row.sellingPriceUsd ?? row.unitPriceUsd);
      const sellIqdRaw =
        row.sellingPriceIqd !== undefined && row.sellingPriceIqd !== ''
          ? parseNonNegative(row.sellingPriceIqd)
          : row.unitPriceIqd !== undefined && row.unitPriceIqd !== ''
            ? parseNonNegative(row.unitPriceIqd)
            : null;
      const costShipUsd = parseNonNegative(row.costShippingFeeUsd);
      const costShipIqdRaw =
        row.costShippingFeeIqd !== undefined && row.costShippingFeeIqd !== ''
          ? parseNonNegative(row.costShippingFeeIqd)
          : null;
      const sellShipUsd = parseNonNegative(row.sellShippingFeeUsd);
      const sellShipIqdRaw =
        row.sellShippingFeeIqd !== undefined && row.sellShippingFeeIqd !== ''
          ? parseNonNegative(row.sellShippingFeeIqd)
          : null;
      const itemDiscUsd = parseNonNegative(row.discountUsd);
      const itemDiscIqdRaw =
        row.discountIqd !== undefined && row.discountIqd !== '' ? parseNonNegative(row.discountIqd) : null;

      if (
        costUsd === null ||
        (row.costPriceIqd !== undefined && row.costPriceIqd !== '' && costIqdRaw === null) ||
        sellUsd === null ||
        sellIqdRaw === null && ((row.sellingPriceIqd !== undefined && row.sellingPriceIqd !== '') || (row.unitPriceIqd !== undefined && row.unitPriceIqd !== '')) ||
        costShipUsd === null ||
        (row.costShippingFeeIqd !== undefined && row.costShippingFeeIqd !== '' && costShipIqdRaw === null) ||
        sellShipUsd === null ||
        (row.sellShippingFeeIqd !== undefined && row.sellShippingFeeIqd !== '' && sellShipIqdRaw === null) ||
        itemDiscUsd === null ||
        (row.discountIqd !== undefined && row.discountIqd !== '' && itemDiscIqdRaw === null)
      ) {
        return { ok: false, message: `Product #${i + 1}: Pricing fields must be valid non-negative numbers.` };
      }

      const finalCostUsd = round2(costUsd);
      const finalCostIqd = costIqdRaw !== null ? Math.round(costIqdRaw) : Math.round(finalCostUsd * costRate);
      const finalUnitUsd = round2(sellUsd);
      const finalUnitIqd = sellIqdRaw !== null ? Math.round(sellIqdRaw) : Math.round(finalUnitUsd * sellRate);
      const finalCostShipUnitUsd = round2(costShipUsd);
      const finalCostShipUnitIqd =
        costShipIqdRaw !== null ? Math.round(costShipIqdRaw) : Math.round(finalCostShipUnitUsd * costShipRate);
      const finalSellShipUnitUsd = round2(sellShipUsd);
      const finalSellShipUnitIqd =
        sellShipIqdRaw !== null ? Math.round(sellShipIqdRaw) : Math.round(finalSellShipUnitUsd * sellShipRate);
      const finalDiscUsd = round2(itemDiscUsd);
      const finalDiscIqd = itemDiscIqdRaw !== null ? Math.round(itemDiscIqdRaw) : Math.round(finalDiscUsd * discRate);

      const weightMult = weightKg > 0 ? weightKg : 1;
      const shippingTotalUsd = round2(weightMult * finalSellShipUnitUsd);
      const shippingTotalIqd = Math.round(weightMult * finalSellShipUnitIqd);

      const grossLineUsd = round2(qty * finalUnitUsd + shippingTotalUsd);
      if (finalDiscUsd > grossLineUsd + 0.01) {
        return {
          ok: false,
          message: `Product #${i + 1}: Discount cannot exceed the product total (Selling Subtotal + Shipping Fee).`,
        };
      }

      const totalUsd = grossLineUsd;
      const totalIqd = Math.round(qty * finalUnitIqd + shippingTotalIqd);

      cleanItems.push({
        productName,
        quantity: Math.round(qty * 1000) / 1000,
        unitPriceUsd: finalUnitUsd,
        unitPriceIqd: finalUnitIqd,
        totalUsd,
        totalIqd,
        shippingWeightKg: Math.round(weightKg * 1000) / 1000,
        costPriceUsd: finalCostUsd,
        costPriceIqd: finalCostIqd,
        costExchangeRate: costRate,
        costSourceCurrency: parseSourceCurrency(row.costSourceCurrency),
        sellingPriceUsd: finalUnitUsd,
        sellingPriceIqd: finalUnitIqd,
        sellingExchangeRate: sellRate,
        sellingSourceCurrency: parseSourceCurrency(row.sellingSourceCurrency),
        costShippingFeeUsd: finalCostShipUnitUsd,
        costShippingFeeIqd: finalCostShipUnitIqd,
        costShippingExchangeRate: costShipRate,
        costShippingSourceCurrency: parseSourceCurrency(row.costShippingSourceCurrency),
        sellShippingFeeUsd: finalSellShipUnitUsd,
        sellShippingFeeIqd: finalSellShipUnitIqd,
        sellShippingExchangeRate: sellShipRate,
        sellShippingSourceCurrency: parseSourceCurrency(row.sellShippingSourceCurrency),
        shippingFee: shippingTotalUsd,
        shippingFeeIqd: shippingTotalIqd,
        discountUsd: finalDiscUsd,
        discountIqd: finalDiscIqd,
        discountExchangeRate: discRate,
        discountSourceCurrency: parseSourceCurrency(row.discountSourceCurrency),
      });
      continue;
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
      ...(sourceOrderId ? { sourceOrderId } : {}),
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

  const existingRefunds: IInvoiceRefundEntry[] = Array.isArray(existingInvoice?.refunds)
    ? existingInvoice!.refunds
    : [];
  const totalRefundedUsd = round2(existingRefunds.reduce((s, r) => s + (Number(r.amountUsd) || 0), 0));
  const totalRefundedIqd = Math.round(existingRefunds.reduce((s, r) => s + (Number(r.amountIqd) || 0), 0));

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
      refunds: existingRefunds,
      totalRefundedUsd,
      totalRefundedIqd,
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

// Switch: Admin -> Settings -> Website sections -> adminInvoices (the public PDF link above keeps working
// for PDFs that were already sent to customers)
router.use(async (_req, res, next) => {
  if (!(await isFeatureOn('adminInvoices'))) return sendFeatureDisabled(res, 'adminInvoices');
  next();
});

// POST /api/invoices/render-pdf - Unified Chromium HarfBuzz vector A4 PDF renderer (embedded NRT + Noto Sans Arabic + Inter)
// Used by Invoice Preview download, Invoice row download, Financial Report PDF export, and WhatsApp attachments.
router.post('/render-pdf', requireAdminOrPermission('invoices.export'), async (req: AuthRequest, res: Response) => {
  try {
    const rawHtml = typeof req.body?.html === 'string' ? req.body.html : '';
    if (!rawHtml || rawHtml.trim().length < 20) {
      return res.status(400).json({ message: 'Valid document HTML is required to render PDF.' });
    }
    const rawTitle = String(req.body?.title || 'Order Center Document').slice(0, 120);
    const requestedName = String(req.body?.filename || 'OrderCenter_Document.pdf')
      .replace(/[^\w.\-\u0600-\u06FF]+/g, '_')
      .slice(0, 120);
    const filename = requestedName.toLowerCase().endsWith('.pdf') ? requestedName : `${requestedName}.pdf`;

    const pdfBuffer = await renderHtmlToA4PdfBuffer(rawHtml, { title: rawTitle });

    if (req.query.format === 'binary') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
      return res.send(pdfBuffer);
    }

    return res.json({
      ok: true,
      filename,
      sizeBytes: pdfBuffer.length,
      pdfBase64: pdfBuffer.toString('base64'),
    });
  } catch (err: any) {
    console.error('Unified Chromium PDF render error:', err);
    return res.status(500).json({
      message: err?.message || 'Failed to render vector A4 PDF.',
    });
  }
});

// POST /api/invoices/:id/pdf - Store generated A4 PDF for WhatsApp sharing (and send via WhatsApp Cloud API if configured)
router.post('/:id/pdf', requireAdminOrPermission('invoices.export'), async (req: AuthRequest, res: Response) => {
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
router.get('/', requireAdminOrPermission('invoices.view', 'invoices.create', 'invoices.edit', 'invoices.export', 'payments.view', 'payments.record', 'payments.refund'), async (req: AuthRequest, res: Response) => {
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

// =========================================================================
// AUTHORIZED CUSTOMER PORTAL ("MY INVOICES") — STRICTLY SCOPED TO OWN ACCOUNT
// Never exposes raw stamp/signature storage URLs or internal admin financial fields.
// =========================================================================

// GET /api/invoices/my - List authenticated customer's own invoices
router.get('/my', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const account = await loadAccount(req.user);
    if (!account || !account.customerId) {
      return res.json([]);
    }

    let list: any[];
    if (isDbConnected()) {
      list = await Invoice.find().sort({ createdAt: -1 }).lean();
    } else {
      list = [...readLocalInvoices()].sort(
        (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );
    }
    list = await hydrateInvoicesWithLiveCustomers(list);
    const mine = list
      .filter((inv) => invoiceBelongsToCustomerAccount(inv, account))
      .map(sanitizeInvoiceForCustomer);
    return res.json(mine);
  } catch (err: any) {
    console.error('Error loading customer invoices:', err);
    return res.status(500).json({ message: 'Failed to load your invoices.' });
  }
});

// Helper: find one invoice by Mongo _id or invoiceId (strips optional leading #) and verify customer ownership
async function findAuthorizedCustomerInvoice(
  rawIdInput: string,
  account: { customerId?: string; phone?: string } | null
): Promise<{ status: 200; invoice: any } | { status: 403 | 404; message: string }> {
  if (!account || !account.customerId) {
    return { status: 403, message: 'Please link your Customer ID to access your invoices.' };
  }

  const rawId = String(rawIdInput || '').trim().replace(/^#+/, '');
  if (!rawId) {
    return { status: 404, message: 'Invoice not found.' };
  }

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
    found = list.find((inv) => inv._id === rawId || inv.invoiceId === rawId) || null;
  }

  if (!found) {
    return { status: 404, message: 'Invoice not found.' };
  }

  const [hydrated] = await hydrateInvoicesWithLiveCustomers([found]);
  const target = hydrated || found;

  if (!invoiceBelongsToCustomerAccount(target, account)) {
    return { status: 403, message: 'Access denied. You can only access your own invoices.' };
  }

  return { status: 200, invoice: target };
}

// Helper: broadcast invoice changes over the existing SSE stream without exposing any private/customer data
export const broadcastInvoiceEvent = (type: 'INVOICE_CREATED' | 'INVOICE_UPDATED' | 'INVOICE_DELETED', invoiceId?: string) => {
  try {
    realtimeHub.broadcast({
      type,
      orderId: '',
      invoiceId: invoiceId ? String(invoiceId) : undefined,
    });
  } catch (e) {}
};

// GET /api/invoices/my/:id - Authorized customer fetches one sanitized invoice + exact stamp/signature preview assets
router.get('/my/:id', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const account = await loadAccount(req.user);
    const result = await findAuthorizedCustomerInvoice(req.params.id, account);
    if (result.status !== 200) {
      return res.status(result.status).json({ message: result.message });
    }
    const target = result.invoice;
    const approvalAssets =
      target.approval?.stampApplied || target.approval?.signatureApplied
        ? await resolveInvoiceApprovalImages(target.approval || null)
        : null;
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      invoice: sanitizeInvoiceForCustomer(target),
      approvalAssets,
    });
  } catch (err: any) {
    console.error('Error loading customer invoice preview:', err);
    return res.status(500).json({ message: 'Failed to load invoice preview.' });
  }
});

// GET /api/invoices/my/:id/pdf - Authorized customer downloads their own approved A4 invoice PDF
// Generates server-side vector PDF with embedded approved stamp & signature directly inside the PDF.
router.get('/my/:id/pdf', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const account = await loadAccount(req.user);
    const result = await findAuthorizedCustomerInvoice(req.params.id, account);
    if (result.status !== 200) {
      return res.status(result.status).json({ message: result.message });
    }
    const target = result.invoice;

    const generated = await getOrGenerateInvoicePdf(target);
    const asciiFallback = String(generated.filename || `Invoice_${target.invoiceId}.pdf`)
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/["\\]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(generated.filename)}`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(generated.buffer);
  } catch (err: any) {
    console.error('Error generating customer invoice PDF:', err);
    return res.status(500).json({ message: 'Failed to generate invoice PDF.' });
  }
});

// GET /api/invoices/:id/pdf - Admin-only server-side A4 PDF download (works with or without Chromium, always includes applied stamp & signature)
router.get('/:id/pdf', requireAdminOrPermission('invoices.export'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim().replace(/^#+/, '');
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
      found = list.find((inv) => inv._id === rawId || inv.invoiceId === rawId) || null;
    }
    if (!found) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }
    const [hydrated] = await hydrateInvoicesWithLiveCustomers([found]);
    const target = hydrated || found;
    const generated = await getOrGenerateInvoicePdf(target);
    const asciiFallback = String(generated.filename || `Invoice_${target.invoiceId}.pdf`)
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/["\\]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(generated.filename)}`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(generated.buffer);
  } catch (err: any) {
    console.error('Error generating admin invoice PDF:', err);
    return res.status(500).json({ message: 'Failed to generate invoice PDF.' });
  }
});

// GET /api/invoices/:id/approval-assets - Admin-only exact versioned stamp/signature data URIs for preview/export
router.get('/:id/approval-assets', requireAdminOrPermission('invoices.view', 'invoices.edit', 'invoices.export'), async (req: AuthRequest, res: Response) => {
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
      found = list.find((inv) => inv._id === id || inv.invoiceId === id) || null;
    }
    if (!found) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }
    const approvalAssets = await resolveInvoiceApprovalImages(found.approval || null);
    res.set('Cache-Control', 'no-store');
    return res.json({ invoiceId: found.invoiceId, approval: found.approval || null, approvalAssets });
  } catch (err: any) {
    console.error('Error resolving invoice approval assets:', err);
    return res.status(500).json({ message: 'Failed to load invoice stamp/signature assets.' });
  }
});

// POST /api/invoices/:id/approval - Super Admin-only independent Stamp / Sign toggle (apply or remove)
router.post('/:id/approval', requireAdminOrPermission('invoices.edit'), async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id.trim();
    const action = req.body?.action;
    if (
      action !== 'apply_stamp' &&
      action !== 'remove_stamp' &&
      action !== 'apply_signature' &&
      action !== 'remove_signature'
    ) {
      return res.status(400).json({
        message: 'Invalid action. Use apply_stamp, remove_stamp, apply_signature, or remove_signature.',
      });
    }

    let existing: any = null;
    if (isDbConnected()) {
      if (mongoose.Types.ObjectId.isValid(id)) {
        existing = await Invoice.findById(id).lean();
      }
      if (!existing) {
        existing = await Invoice.findOne({ invoiceId: id }).sort({ createdAt: -1 }).lean();
      }
    } else {
      const list = readLocalInvoices();
      existing = list.find((inv) => inv._id === id || inv.invoiceId === id) || null;
    }

    if (!existing) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    const cfg = await getStampSignatureConfig();
    if (action === 'apply_stamp' && !cfg.activeStampVersionId) {
      return res.status(400).json({
        code: 'STAMP_NOT_CONFIGURED',
        message: 'No Company Stamp image is uploaded yet. Go to Settings → Company Stamp & Signature to upload one first.',
      });
    }
    if (action === 'apply_signature' && !cfg.activeSignatureVersionId) {
      return res.status(400).json({
        code: 'SIGNATURE_NOT_CONFIGURED',
        message: 'No Authorized Signature image is uploaded yet. Go to Settings → Company Stamp & Signature to upload one first.',
      });
    }

    const nowIso = new Date().toISOString();
    const actorId = String(req.user?.id || req.user?.email || 'admin_1');
    const actorName = String(req.user?.name || req.user?.email || 'Super Admin');
    const currentRevisionId = computeInvoiceFinancialRevisionId(existing);

    const prevApproval: IInvoiceApproval = {
      stampApplied: Boolean(existing.approval?.stampApplied),
      signatureApplied: Boolean(existing.approval?.signatureApplied),
      stampVersionId: existing.approval?.stampVersionId || null,
      signatureVersionId: existing.approval?.signatureVersionId || null,
      stampAppliedBy: existing.approval?.stampAppliedBy || '',
      stampAppliedByName: existing.approval?.stampAppliedByName || '',
      stampAppliedAt: existing.approval?.stampAppliedAt || null,
      signatureAppliedBy: existing.approval?.signatureAppliedBy || '',
      signatureAppliedByName: existing.approval?.signatureAppliedByName || '',
      signatureAppliedAt: existing.approval?.signatureAppliedAt || null,
      revisionId: existing.approval?.revisionId || currentRevisionId,
      stampPlacement: existing.approval?.stampPlacement,
      signaturePlacement: existing.approval?.signaturePlacement,
      invalidatedDueToModification: Boolean(existing.approval?.invalidatedDueToModification),
      invalidatedAt: existing.approval?.invalidatedAt || null,
      invalidatedReason: existing.approval?.invalidatedReason || '',
      previousRevisionId: existing.approval?.previousRevisionId || '',
    };

    const nextApproval: IInvoiceApproval = { ...prevApproval, revisionId: currentRevisionId };
    let auditVersionId: string | null = null;
    let auditAssetType: 'stamp' | 'signature' = 'stamp';
    let auditAction: 'apply_stamp' | 'remove_invoice_stamp' | 'apply_signature' | 'remove_invoice_signature';
    let summaryMsg = '';

    if (action === 'apply_stamp') {
      nextApproval.stampApplied = true;
      nextApproval.stampVersionId = cfg.activeStampVersionId;
      nextApproval.stampAppliedBy = actorId;
      nextApproval.stampAppliedByName = actorName;
      nextApproval.stampAppliedAt = nowIso;
      nextApproval.stampPlacement = { ...cfg.stampConfig };
      nextApproval.invalidatedDueToModification = false;
      nextApproval.invalidatedReason = '';
      auditVersionId = cfg.activeStampVersionId;
      auditAssetType = 'stamp';
      auditAction = 'apply_stamp';
      summaryMsg = `Company Stamp applied to Invoice #${existing.invoiceId}.`;
    } else if (action === 'remove_stamp') {
      auditVersionId = prevApproval.stampVersionId;
      nextApproval.stampApplied = false;
      nextApproval.stampVersionId = null;
      nextApproval.stampAppliedAt = null;
      auditAssetType = 'stamp';
      auditAction = 'remove_invoice_stamp';
      summaryMsg = `Company Stamp removed from Invoice #${existing.invoiceId}.`;
    } else if (action === 'apply_signature') {
      nextApproval.signatureApplied = true;
      nextApproval.signatureVersionId = cfg.activeSignatureVersionId;
      nextApproval.signatureAppliedBy = actorId;
      nextApproval.signatureAppliedByName = actorName;
      nextApproval.signatureAppliedAt = nowIso;
      nextApproval.signaturePlacement = { ...cfg.signatureConfig };
      nextApproval.invalidatedDueToModification = false;
      nextApproval.invalidatedReason = '';
      auditVersionId = cfg.activeSignatureVersionId;
      auditAssetType = 'signature';
      auditAction = 'apply_signature';
      summaryMsg = `Authorized Signature applied to Invoice #${existing.invoiceId}.`;
    } else {
      auditVersionId = prevApproval.signatureVersionId;
      nextApproval.signatureApplied = false;
      nextApproval.signatureVersionId = null;
      nextApproval.signatureAppliedAt = null;
      auditAssetType = 'signature';
      auditAction = 'remove_invoice_signature';
      summaryMsg = `Authorized Signature removed from Invoice #${existing.invoiceId}.`;
    }

    const historyEntry: IInvoiceApprovalHistoryEntry = {
      id: `APPH-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      action,
      revisionId: currentRevisionId,
      stampVersionId: nextApproval.stampVersionId,
      signatureVersionId: nextApproval.signatureVersionId,
      performedBy: actorId,
      performedByName: actorName,
      performedAt: nowIso,
      note: summaryMsg,
    };

    const existingHistory: IInvoiceApprovalHistoryEntry[] = Array.isArray(existing.approvalHistory)
      ? existing.approvalHistory
      : [];
    const nextHistory = [historyEntry, ...existingHistory].slice(0, 100);

    let updated: any = null;
    if (isDbConnected()) {
      updated = await Invoice.findByIdAndUpdate(
        existing._id,
        {
          $set: {
            revisionId: currentRevisionId,
            approval: nextApproval,
            approvalHistory: nextHistory,
          },
        },
        { new: true }
      ).lean();
    } else {
      const list = readLocalInvoices();
      const idx = list.findIndex((inv) => inv._id === existing._id || inv.invoiceId === existing.invoiceId);
      if (idx !== -1) {
        updated = {
          ...list[idx],
          revisionId: currentRevisionId,
          approval: nextApproval,
          approvalHistory: nextHistory,
          updatedAt: nowIso,
        };
        const nextList = [...list];
        nextList[idx] = updated;
        writeLocalInvoices(nextList);
      }
    }

    await recordStampSignatureAudit({
      action: auditAction,
      invoiceId: existing.invoiceId,
      revisionId: currentRevisionId,
      assetType: auditAssetType,
      versionId: auditVersionId,
      performedBy: actorId,
      performedByName: actorName,
      performedAt: nowIso,
      details: summaryMsg,
    });

    const approvalAssets = await resolveInvoiceApprovalImages(nextApproval);
    broadcastInvoiceEvent('INVOICE_UPDATED', existing.invoiceId);
    return res.json({
      message: summaryMsg,
      invoice: updated,
      approvalAssets,
    });
  } catch (err: any) {
    console.error('Error updating invoice stamp/signature approval:', err);
    return res.status(500).json({ message: 'Failed to update invoice stamp/signature.' });
  }
});

// GET /api/invoices/:id - get single invoice
router.get('/:id', requireAdminOrPermission('invoices.view', 'invoices.edit', 'invoices.export', 'payments.view', 'payments.record', 'payments.refund'), async (req: AuthRequest, res: Response) => {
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
router.post('/', requireAdminOrPermission('invoices.create'), async (req: AuthRequest, res: Response) => {
  try {
    const validated = await buildValidatedInvoicePayload(req.body || {});
    if (!validated.ok) {
      return res.status(400).json({ message: validated.message });
    }

    const initialRevisionId = computeInvoiceFinancialRevisionId(validated.data);
    const payloadWithRev: Omit<IInvoice, '_id' | 'createdAt' | 'updatedAt'> = {
      ...validated.data,
      revisionId: initialRevisionId,
      approval: {
        stampApplied: false,
        signatureApplied: false,
        stampVersionId: null,
        signatureVersionId: null,
        revisionId: initialRevisionId,
        invalidatedDueToModification: false,
      },
      approvalHistory: [],
    };

    let created: any;
    if (isDbConnected()) {
      const doc = await new Invoice(payloadWithRev).save();
      created = doc.toObject();
    } else {
      const now = new Date().toISOString();
      created = {
        _id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ...payloadWithRev,
        createdAt: now,
        updatedAt: now,
      };
      const list = readLocalInvoices();
      writeLocalInvoices([created, ...list]);
    }

    broadcastInvoiceEvent('INVOICE_CREATED', created?.invoiceId);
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
router.put('/:id', requireAdminOrPermission('invoices.edit'), async (req: AuthRequest, res: Response) => {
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

    // Invoice Modification Protection:
    // If financial content (products, quantities, prices, subtotal, or discount) changed on a stamped/signed invoice,
    // invalidate the stamp/signature approval for the new revision, preserve audit history, and notify Super Admin.
    const prevRevisionId = existing.revisionId || computeInvoiceFinancialRevisionId(existing);
    const nextRevisionId = computeInvoiceFinancialRevisionId(validated.data);
    const wasApproved = Boolean(existing.approval?.stampApplied || existing.approval?.signatureApplied);
    const financialChanged = prevRevisionId !== nextRevisionId;

    let nextApproval: IInvoiceApproval | undefined = existing.approval;
    let nextApprovalHistory: IInvoiceApprovalHistoryEntry[] = Array.isArray(existing.approvalHistory)
      ? existing.approvalHistory
      : [];
    let approvalInvalidated = false;

    if (wasApproved && financialChanged) {
      approvalInvalidated = true;
      const nowIso = new Date().toISOString();
      const actorId = String(req.user?.id || req.user?.email || 'admin_1');
      const actorName = String(req.user?.name || req.user?.email || 'Super Admin');

      const invEntry: IInvoiceApprovalHistoryEntry = {
        id: `APPH-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        action: 'auto_invalidated_on_edit',
        revisionId: nextRevisionId,
        previousRevisionId: prevRevisionId,
        stampVersionId: existing.approval?.stampVersionId || null,
        signatureVersionId: existing.approval?.signatureVersionId || null,
        performedBy: actorId,
        performedByName: actorName,
        performedAt: nowIso,
        note: `Financial content modified (${prevRevisionId} → ${nextRevisionId}). Stamp and signature approval invalidated; manual re-approval required.`,
      };
      nextApprovalHistory = [invEntry, ...nextApprovalHistory].slice(0, 100);
      nextApproval = {
        stampApplied: false,
        signatureApplied: false,
        stampVersionId: null,
        signatureVersionId: null,
        stampAppliedBy: '',
        stampAppliedByName: '',
        stampAppliedAt: null,
        signatureAppliedBy: '',
        signatureAppliedByName: '',
        signatureAppliedAt: null,
        revisionId: nextRevisionId,
        previousRevisionId: prevRevisionId,
        invalidatedDueToModification: true,
        invalidatedAt: nowIso,
        invalidatedReason: 'Invoice financial content was modified. Please review and manually reapply stamp/signature.',
      };

      await recordStampSignatureAudit({
        action: 'auto_invalidated_on_edit',
        invoiceId: existing.invoiceId,
        revisionId: nextRevisionId,
        versionId: existing.approval?.stampVersionId || existing.approval?.signatureVersionId || null,
        performedBy: actorId,
        performedByName: actorName,
        performedAt: nowIso,
        details: invEntry.note || 'Approval invalidated due to financial edit.',
      });
    }

    const updatePayload = {
      ...validated.data,
      revisionId: nextRevisionId,
      ...(nextApproval ? { approval: nextApproval } : {}),
      approvalHistory: nextApprovalHistory,
    };

    let updated: any = null;
    if (isDbConnected()) {
      updated = await Invoice.findByIdAndUpdate(existing._id, { $set: updatePayload }, { new: true, runValidators: true }).lean();
    } else {
      const list = readLocalInvoices();
      const idx = list.findIndex((inv) => inv._id === existing._id || inv.invoiceId === existing.invoiceId);
      if (idx !== -1) {
        const now = new Date().toISOString();
        updated = {
          ...list[idx],
          ...updatePayload,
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

    broadcastInvoiceEvent('INVOICE_UPDATED', updated?.invoiceId);
    return res.json({
      message: approvalInvalidated
        ? 'Invoice updated. Because financial details changed, the previous stamp/signature approval was invalidated and requires manual re-approval.'
        : 'Invoice updated successfully.',
      approvalInvalidated,
      invoice: updated,
    });
  } catch (err: any) {
    console.error('Error updating invoice:', err);
    return res.status(500).json({ message: 'Failed to update invoice.' });
  }
});

// PUT /api/invoices/:id/payments - save partial or full payment records for an invoice
router.put('/:id/payments', requireAdminOrPermission('payments.record'), async (req: AuthRequest, res: Response) => {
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

    broadcastInvoiceEvent('INVOICE_UPDATED', updated?.invoiceId);
    return res.json({
      message: 'Invoice payments saved successfully.',
      invoice: updated,
    });
  } catch (err: any) {
    console.error('Error updating invoice payments:', err);
    return res.status(500).json({ message: 'Failed to update invoice payments.' });
  }
});

// Per-invoice async mutex for recording customer refunds atomically
const invoiceRefundLocks = new Map<string, Promise<void>>();
async function withInvoiceRefundLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = invoiceRefundLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  invoiceRefundLocks.set(key, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (invoiceRefundLocks.get(key) === chained) {
      invoiceRefundLocks.delete(key);
    }
  }
}

async function generateNextRefundRef(dateIso?: string): Promise<string> {
  const d = dateIso ? new Date(dateIso) : new Date();
  const year = !isNaN(d.getTime()) ? d.getFullYear() : new Date().getFullYear();

  const usedRefs = new Set<string>();
  let totalExisting = 0;

  if (isDbConnected()) {
    const docs = await Invoice.find({ 'refunds.0': { $exists: true } }, { refunds: 1 }).lean();
    for (const doc of docs as any[]) {
      for (const r of doc.refunds || []) {
        totalExisting += 1;
        if (r.refundRef) usedRefs.add(String(r.refundRef));
      }
    }
  } else {
    for (const inv of readLocalInvoices()) {
      for (const r of inv.refunds || []) {
        totalExisting += 1;
        if (r.refundRef) usedRefs.add(String(r.refundRef));
      }
    }
  }

  let seq = totalExisting + 1;
  let candidate = `REF-${year}-${String(seq).padStart(4, '0')}`;
  while (usedRefs.has(candidate)) {
    seq += 1;
    candidate = `REF-${year}-${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

// POST /api/invoices/:id/refunds - Record a customer refund against an existing invoice (Admin ONLY)
// Preserves original payment records, does NOT treat refund as unpaid balance, and reduces net retained & profit once.
router.post('/:id/refunds', requireAdminOrPermission('payments.refund'), async (req: AuthRequest, res: Response) => {
  // Switch: Admin -> Settings -> Website sections -> invoiceRefunds
  if (!(await isFeatureOn('invoiceRefunds'))) return sendFeatureDisabled(res, 'invoiceRefunds');
  const rawId = req.params.id.trim();
  const body = req.body || {};

  try {
    const result = await withInvoiceRefundLock(rawId, async () => {
      let existing: any = null;
      if (isDbConnected()) {
        if (mongoose.Types.ObjectId.isValid(rawId)) {
          existing = await Invoice.findById(rawId).lean();
        }
        if (!existing) {
          existing = await Invoice.findOne({ invoiceId: rawId }).lean();
        }
      } else {
        const list = readLocalInvoices();
        existing = list.find((inv) => inv._id === rawId || inv.invoiceId === rawId) || null;
      }

      if (!existing) {
        return { statusCode: 404, error: 'Invoice not found.' };
      }

      const existingRefunds: IInvoiceRefundEntry[] = Array.isArray(existing.refunds) ? existing.refunds : [];
      const clientRequestId = typeof body.clientRequestId === 'string' ? body.clientRequestId.trim() : '';

      if (clientRequestId) {
        const dup = existingRefunds.find((r) => r.clientRequestId === clientRequestId);
        if (dup) {
          return {
            statusCode: 200,
            duplicate: true,
            refund: dup,
            invoice: existing,
          };
        }
      }

      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (!reason) {
        return { statusCode: 400, error: 'Please provide a refund reason (e.g. Missing Item).' };
      }

      const fallbackRate = Number(existing.exchangeRate) >= 1 ? Number(existing.exchangeRate) : 1500;
      const rawRate = body.exchangeRate !== undefined && body.exchangeRate !== '' ? Number(body.exchangeRate) : fallbackRate;
      if (!Number.isFinite(rawRate) || rawRate < 1 || rawRate > 1000000) {
        return { statusCode: 400, error: 'Exchange rate must be a valid number between 1 and 1,000,000 IQD per $1.' };
      }
      const exchangeRate = Math.round(rawRate * 100) / 100;

      const rawUsd = body.amountUsd !== undefined && body.amountUsd !== '' ? Number(body.amountUsd) : null;
      const rawIqd = body.amountIqd !== undefined && body.amountIqd !== '' ? Number(body.amountIqd) : null;

      let amountUsd = 0;
      let amountIqd = 0;
      if (rawUsd !== null && Number.isFinite(rawUsd) && rawUsd > 0) {
        amountUsd = round2(rawUsd);
        amountIqd = rawIqd !== null && Number.isFinite(rawIqd) && rawIqd > 0 ? Math.round(rawIqd) : Math.round(amountUsd * exchangeRate);
      } else if (rawIqd !== null && Number.isFinite(rawIqd) && rawIqd > 0) {
        amountIqd = Math.round(rawIqd);
        amountUsd = round2(amountIqd / exchangeRate);
      } else {
        return { statusCode: 400, error: 'Refund amount must be a positive number greater than 0.' };
      }

      if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
        return { statusCode: 400, error: 'Refund amount must be greater than $0.00.' };
      }

      // Calculate Total Payments Received (preserving original payment entries) and Net Payments Retained
      const recordedPayments = Array.isArray(existing.payments) ? existing.payments : [];
      const totalPaidUsd =
        recordedPayments.length > 0
          ? round2(recordedPayments.reduce((s: number, p: any) => s + (Number(p.amountUsd) || 0), 0))
          : round2(Number(existing.advancePaymentUsd) || 0);
      const alreadyRefundedUsd = round2(
        existingRefunds.reduce((s: number, r: any) => s + (Number(r.amountUsd) || 0), 0)
      );
      const netRetainedUsd = Math.max(0, round2(totalPaidUsd - alreadyRefundedUsd));

      if (amountUsd > netRetainedUsd + 0.005) {
        return {
          statusCode: 400,
          error:
            netRetainedUsd <= 0
              ? 'No net customer payments retained to refund. Record a customer payment first.'
              : `Refund amount ($${amountUsd.toFixed(2)}) cannot exceed Net Payments Retained ($${netRetainedUsd.toFixed(2)}).`,
        };
      }

      const rawRefundedAt = typeof body.refundedAt === 'string' && body.refundedAt.trim() ? body.refundedAt.trim() : new Date().toISOString();
      const parsedDate = new Date(rawRefundedAt);
      const refundedAt = !isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : new Date().toISOString();

      const refundRef = await generateNextRefundRef(refundedAt);
      const adminNote = typeof body.adminNote === 'string' ? body.adminNote.trim() : '';
      const adminId = String(req.user?.id || 'admin_1');
      const adminName = String(req.user?.name || req.user?.email || 'Admin');

      const newRefund: IInvoiceRefundEntry = {
        id: `ref_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        refundRef,
        amountUsd,
        amountIqd,
        exchangeRate,
        reason,
        refundedAt,
        adminNote,
        adminId,
        adminName,
        ...(clientRequestId ? { clientRequestId } : {}),
      };

      const nextRefunds = [...existingRefunds, newRefund];
      const totalRefundedUsd = round2(nextRefunds.reduce((s, r) => s + (Number(r.amountUsd) || 0), 0));
      const totalRefundedIqd = Math.round(nextRefunds.reduce((s, r) => s + (Number(r.amountIqd) || 0), 0));

      // IMPORTANT: Do NOT alter payments[], advancePaymentUsd, or remainingBalanceUsd.
      // Refunds reduce Net Payments Retained and Admin Net Profit once without turning a paid invoice into unpaid debt.
      let updated: any = null;
      if (isDbConnected()) {
        updated = await Invoice.findByIdAndUpdate(
          existing._id,
          {
            $set: {
              refunds: nextRefunds,
              totalRefundedUsd,
              totalRefundedIqd,
            },
          },
          { new: true, runValidators: true }
        ).lean();
      } else {
        const list = readLocalInvoices();
        const idx = list.findIndex((inv) => inv._id === existing._id || inv.invoiceId === existing.invoiceId);
        if (idx !== -1) {
          updated = {
            ...list[idx],
            refunds: nextRefunds,
            totalRefundedUsd,
            totalRefundedIqd,
            updatedAt: new Date().toISOString(),
          };
          const nextList = [...list];
          nextList[idx] = updated;
          writeLocalInvoices(nextList);
        }
      }

      if (!updated) {
        return { statusCode: 404, error: 'Invoice not found.' };
      }

      return {
        statusCode: 201,
        duplicate: false,
        refund: newRefund,
        invoice: updated,
      };
    });

    if ('error' in result && result.error) {
      return res.status(result.statusCode).json({ message: result.error });
    }

    if (!result.duplicate) {
      broadcastInvoiceEvent('INVOICE_UPDATED', result.invoice?.invoiceId);
    }
    return res.status(result.statusCode).json({
      duplicate: result.duplicate,
      message: result.duplicate
        ? `Refund ${result.refund?.refundRef} was already recorded.`
        : `Customer refund ${result.refund?.refundRef} (−$${Number(result.refund?.amountUsd || 0).toFixed(2)}) recorded on Invoice #${result.invoice?.invoiceId}.`,
      refund: result.refund,
      invoice: result.invoice,
    });
  } catch (err: any) {
    console.error('Error recording customer refund:', err);
    return res.status(500).json({ message: 'Failed to record customer refund.' });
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
  // Switch: Admin -> Settings -> Website sections -> whatsappMessaging
  if (!(await isFeatureOn('whatsappMessaging'))) return sendFeatureDisabled(res, 'whatsappMessaging');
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
    // Load registered customer record once with targeted lookup (no full-collection scan)
    let registeredCustomer: any = null;
    const invCid = String(found.customerId || '').trim();
    if (isDbConnected()) {
      if (invCid) {
        const escapedCid = invCid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const orClauses: any[] = [{ customerId: new RegExp(`^${escapedCid}$`, 'i') }];
        if (mongoose.Types.ObjectId.isValid(invCid)) orClauses.push({ _id: invCid });
        registeredCustomer = await Customer.findOne({ $or: orClauses }).lean();
      }
      if (!registeredCustomer && found.customerName) {
        const escapedName = String(found.customerName).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const matchesByName = await Customer.find({ name: new RegExp(`^${escapedName}$`, 'i') }).limit(2).lean();
        if (matchesByName.length === 1) {
          registeredCustomer = matchesByName[0];
        }
      }
    } else {
      const custList: any[] = memoryStore.getAllCustomers();
      const invCidLower = invCid.toLowerCase();
      if (invCidLower) {
        registeredCustomer =
          custList.find(
            (c) =>
              String(c.customerId || '').trim().toLowerCase() === invCidLower ||
              String(c._id || '').trim().toLowerCase() === invCidLower
          ) || null;
      }
      if (!registeredCustomer && found.customerName) {
        const nameKey = String(found.customerName).trim().toLowerCase();
        const matchesByName = custList.filter((c) => String(c.name || '').trim().toLowerCase() === nameKey);
        if (matchesByName.length === 1) {
          registeredCustomer = matchesByName[0];
        }
      }
    }

    const invoice = registeredCustomer
      ? {
          ...found,
          customerId: registeredCustomer.customerId || found.customerId,
          customerName: registeredCustomer.name || found.customerName,
          customerPhone: registeredCustomer.phone || found.customerPhone,
          customerAddress: registeredCustomer.address || found.customerAddress,
        }
      : found;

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

    const linkedConnected = isLinkedWhatsAppConnected();
    const cloudConfigured = isWhatsAppCloudConfigured();

    if (!linkedConnected && !cloudConfigured) {
      const linkedStatus = getLinkedWhatsAppStatus();
      const notConnectedMsg = `Your WhatsApp (${linkedStatus.defaultSenderPhone}) is not connected yet. Click "Connect WhatsApp" to link your phone via QR code or pairing code.`;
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
        errorCode: 'WHATSAPP_NOT_CONNECTED',
        errorMessage: notConnectedMsg,
        sentBy,
        sentAt,
        statusHistory: [{ status: 'failed', timestamp: sentAt, errorCode: 'WHATSAPP_NOT_CONNECTED', errorMessage: notConnectedMsg }],
      });
      return res.status(503).json({
        code: 'WHATSAPP_NOT_CONNECTED',
        needsWhatsAppLink: true,
        message: notConnectedMsg,
        retryable: true,
        log: failLog,
      });
    }

    // Unified Vector PDF pipeline (Chromium + HarfBuzz + embedded Noto Sans Arabic TTF):
    // 1. If the frontend sent the exact preview HTML (`req.body.html`), render it via Chromium vector PDF engine.
    // 2. Else if a valid pre-rendered PDF buffer (`req.body.pdfBase64`) was provided, use it.
    // 3. Else generate directly via backend `getOrGenerateInvoicePdf(invoice)` (also Chromium + Noto Sans Arabic).
    // Result: WhatsApp attachment is 100% identical in layout, shaping, and embedded fonts to Download PDF!
    let pdfBuffer: Buffer;
    const rawHtml = typeof req.body?.html === 'string' ? req.body.html.trim() : '';
    const rawPdfBase64 = typeof req.body?.pdfBase64 === 'string' ? req.body.pdfBase64 : '';
    const cleanPdfBase64 = rawPdfBase64.replace(/^data:application\/pdf;base64,/i, '').trim();
    const clientPdfBuffer = cleanPdfBase64.length >= 100 ? Buffer.from(cleanPdfBase64, 'base64') : null;
    const hasValidClientPdf =
      Boolean(clientPdfBuffer && clientPdfBuffer.length >= 100 && clientPdfBuffer.subarray(0, 5).toString('ascii') === '%PDF-');

    // WhatsApp attachment filename standard: strictly [InvoiceCode].pdf (preserves prefixes, hyphens, leading zeros)
    // Does not affect invoice downloads outside WhatsApp.
    const safeInvoiceCode = String(invoice.invoiceId || 'invoice')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\.pdf$/i, '');
    const filename = `${safeInvoiceCode}.pdf`;

    if (rawHtml.length >= 20) {
      pdfBuffer = await renderHtmlToA4PdfBuffer(rawHtml, { title: `Invoice #${invoice.invoiceId}` });
    } else if (hasValidClientPdf && clientPdfBuffer) {
      pdfBuffer = clientPdfBuffer;
    } else {
      const generated = await getOrGenerateInvoicePdf(invoice);
      pdfBuffer = generated.buffer;
    }

    // Primary path when user's own WhatsApp number (+964 751 194 6651) is linked via Linked Devices
    if (linkedConnected) {
      const directResult = await sendInvoicePdfViaLinkedWhatsApp({
        recipientPhone: phoneResult.e164Digits,
        pdfBuffer,
        filename,
        customerName,
        invoiceId: invoice.invoiceId,
      });

      if (!directResult.ok) {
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
          errorCode: directResult.code,
          errorMessage: directResult.message,
          sentBy,
          sentAt,
          statusHistory: [{ status: 'failed', timestamp: sentAt, errorCode: directResult.code, errorMessage: directResult.message }],
        });
        return res.status(directResult.code === 'RECIPIENT_NOT_ON_WHATSAPP' ? 400 : 502).json({
          code: directResult.code,
          needsWhatsAppLink: directResult.code === 'WHATSAPP_NOT_CONNECTED',
          message: directResult.message,
          retryable: directResult.code !== 'RECIPIENT_NOT_ON_WHATSAPP',
          log: failLog,
        });
      }

      recentWhatsAppSendAt.set(lockKey, Date.now());
      const successLog = await createWhatsAppLog({
        invoiceId: invoice.invoiceId,
        invoiceDbId: String(invoice._id || ''),
        customerId,
        customerName,
        recipientPhone: phoneResult.e164Digits,
        whatsappMessageId: directResult.whatsappMessageId,
        mediaId: '',
        filename,
        messageType: 'document',
        templateName: '',
        status: 'sent',
        errorCode: '',
        errorMessage: '',
        sentBy,
        sentAt,
        statusHistory: [{ status: 'sent', timestamp: sentAt }],
      });

      return res.json({
        ok: true,
        message: `Invoice PDF sent directly from ${directResult.senderPhone} via WhatsApp.`,
        deliveryStatus: 'sent',
        whatsappMessageId: directResult.whatsappMessageId,
        senderPhone: directResult.senderPhone,
        recipientPhone: phoneResult.e164Digits,
        filename,
        log: successLog,
      });
    }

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
router.delete('/:id', requireAdminOrPermission('invoices.delete'), async (req: AuthRequest, res: Response) => {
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

    broadcastInvoiceEvent('INVOICE_DELETED', id);
    return res.json({ message: 'Invoice deleted successfully.' });
  } catch (err: any) {
    console.error('Error deleting invoice:', err);
    return res.status(500).json({ message: 'Failed to delete invoice.' });
  }
});

export default router;
