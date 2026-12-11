import fs from 'fs';
import path from 'path';
import { Router, Response } from 'express';
import mongoose from 'mongoose';
import Invoice, { IInvoice, IInvoiceItem } from '../models/Invoice';
import { adminOnly, AuthRequest } from '../middleware/auth';
import { getSettings } from '../utils/featureFlags';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;
const LOCAL_INVOICES_FILE = path.join(__dirname, '../../data/invoices.json');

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

const parseNonNegative = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
};

async function buildValidatedInvoicePayload(
  body: any,
  existingInvoiceId?: string
): Promise<{ ok: true; data: Omit<IInvoice, '_id' | 'createdAt' | 'updatedAt'> } | { ok: false; message: string }> {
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
      notes: typeof body.notes === 'string' ? body.notes.trim() : '',
    },
  };
}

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
    if (search) {
      list = list.filter(
        (inv) =>
          (inv.invoiceId || '').toLowerCase().includes(search) ||
          (inv.customerName || '').toLowerCase().includes(search) ||
          (inv.customerPhone || '').toLowerCase().includes(search)
      );
    }
    return res.json(list);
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
    return res.json(found);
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

    const validated = await buildValidatedInvoicePayload(req.body || {}, existing.invoiceId);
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
