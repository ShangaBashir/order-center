import { Router, Response } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Order, { IOrderAdditionalExpense, IOrderExpenseAuditEntry } from '../models/Order';
import User from '../models/User';
import Customer from '../models/Customer';
import { authMiddleware, adminOnly, AuthRequest, requireAdminOrPermission } from '../middleware/auth';
import { hasAnyPermission, normalizeAdminStaffPermissions } from '../constants/adminStaffPermissions';
import { memoryStore } from '../memoryStore';
import { RateLimiter } from '../middleware/rateLimit';
import { realtimeHub } from '../realtime';
import { isFeatureOn, sendFeatureDisabled, getSettings } from '../utils/featureFlags';
import {
  loadAccount,
  accountOwnsOrder,
  phoneKey,
  normId,
  isAdminUser,
  customerCanViewOrder,
  filterOrdersForAccount,
  refusal,
  findOrderByAnyId
} from '../utils/orderAccess';
import {
  notifyCustomerOnOrderStatusChange,
  normalizeOrderNotificationStatus,
} from '../services/orderStatusNotificationService';
import { enqueueWhatsAppJob } from '../services/whatsappQueue';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;

// Match an order by its Order ID (case-insensitive), or by its database _id when valid ObjectId
// (passing a non-ObjectId string as _id makes MongoDB reject the whole query).
const orderIdFilter = (rawId: string) => {
  const exact = new RegExp(`^${escapeRegex(rawId)}$`, 'i');
  const clauses: any[] = [{ orderId: exact }];
  if (mongoose.Types.ObjectId.isValid(rawId)) clauses.push({ _id: rawId });
  return { $or: clauses };
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Admin-only fields that customers never receive (all notes & cost prices)
const forCustomerItem = (item: any) => {
  if (!item || typeof item !== 'object') return item;
  const {
    costPriceUsd,
    costPriceIqd,
    costExchangeRate,
    costSourceCurrency,
    costShippingFeeUsd,
    costShippingFeeIqd,
    costShippingExchangeRate,
    costShippingSourceCurrency,
    ...rest
  } = item;
  return rest;
};

const forCustomer = (order: any) => {
  const {
    notes,
    customerNote,
    internalNote,
    costPriceUsd,
    costPriceIqd,
    costExchangeRate,
    costFullAmount,
    costSourceCurrency,
    costShippingFeeUsd,
    costShippingFeeIqd,
    costShippingExchangeRate,
    costShippingSourceCurrency,
    additionalExpenses,
    additionalExpensesAudit,
    ...rest
  } = order;
  if (Array.isArray(rest.items)) {
    rest.items = rest.items.map(forCustomerItem);
  }
  return rest;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

const parseNonNegativeNumber = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
};

const parseValidRate = (value: unknown, fallback: number): number | null => {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 1000000) return null;
  return n;
};

// Normalize and validate a multi-product items[] array for a single order
function normalizeAndSummarizeItems(
  rawItems: any[],
  fallbackRate: number
): { ok: true; items: any[]; summary: Record<string, any> } | { ok: false; message: string } {
  const normalized: any[] = [];
  const multi = rawItems.length > 1;

  for (let i = 0; i < rawItems.length; i++) {
    const it = rawItems[i] || {};
    const prefix = multi ? `Product #${i + 1}: ` : '';
    const pName = typeof it.productName === 'string' ? it.productName.trim() : '';
    if (!pName) {
      return { ok: false, message: `${prefix}Please enter a Product Name.` };
    }
    const qty = Number(it.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      return { ok: false, message: `${prefix}Please enter a valid Quantity greater than 0.` };
    }

    const effSellRaw = it.sellingPriceUsd !== undefined ? it.sellingPriceUsd : it.productPrice;
    const pSellUsd = parseNonNegativeNumber(effSellRaw);
    const pSellIqd = it.sellingPriceIqd !== undefined ? parseNonNegativeNumber(it.sellingPriceIqd) : null;
    const pCostUsd = parseNonNegativeNumber(it.costPriceUsd);
    const pCostIqd = it.costPriceIqd !== undefined ? parseNonNegativeNumber(it.costPriceIqd) : null;
    const pDiscUsd = parseNonNegativeNumber(it.discountUsd);
    const pDiscIqd = it.discountIqd !== undefined ? parseNonNegativeNumber(it.discountIqd) : null;
    const pWeightKg = parseNonNegativeNumber(it.shippingWeightKg);
    const pShipFee = parseNonNegativeNumber(it.shippingFee);
    const pShipFeeIqd = it.shippingFeeIqd !== undefined ? parseNonNegativeNumber(it.shippingFeeIqd) : null;
    const pCostShipUsd = parseNonNegativeNumber(it.costShippingFeeUsd);
    const pCostShipIqd = it.costShippingFeeIqd !== undefined ? parseNonNegativeNumber(it.costShippingFeeIqd) : null;
    const pSellShipUsd = it.sellShippingFeeUsd !== undefined ? parseNonNegativeNumber(it.sellShippingFeeUsd) : pShipFee;
    const pSellShipIqd = it.sellShippingFeeIqd !== undefined ? parseNonNegativeNumber(it.sellShippingFeeIqd) : pShipFeeIqd;

    if (
      pSellUsd === null ||
      (it.sellingPriceIqd !== undefined && pSellIqd === null) ||
      pCostUsd === null ||
      (it.costPriceIqd !== undefined && pCostIqd === null) ||
      pDiscUsd === null ||
      (it.discountIqd !== undefined && pDiscIqd === null) ||
      pWeightKg === null ||
      pShipFee === null ||
      (it.shippingFeeIqd !== undefined && pShipFeeIqd === null) ||
      pCostShipUsd === null ||
      (it.costShippingFeeIqd !== undefined && pCostShipIqd === null) ||
      pSellShipUsd === null ||
      (it.sellShippingFeeIqd !== undefined && pSellShipIqd === null)
    ) {
      return { ok: false, message: `${prefix}All monetary amounts and shipping weight (kg) must be valid non-negative numbers.` };
    }

    if (pSellUsd <= 0 && (!pSellIqd || pSellIqd <= 0)) {
      return { ok: false, message: `${prefix}Please enter a valid Product Selling Price greater than 0.` };
    }

    const rCost = parseValidRate(it.costExchangeRate, fallbackRate);
    const rSell = parseValidRate(it.sellingExchangeRate, fallbackRate);
    const rDisc = parseValidRate(it.discountExchangeRate, fallbackRate);
    const rCostShip = parseValidRate(it.costShippingExchangeRate, fallbackRate);
    const rSellShip = parseValidRate(it.sellShippingExchangeRate ?? it.shippingExchangeRate, fallbackRate);
    if (rCost === null || rSell === null || rDisc === null || rCostShip === null || rSellShip === null) {
      return { ok: false, message: `${prefix}Exchange rates must be valid numbers between 1 and 1,000,000 IQD per USD.` };
    }

    const weightKg = Math.round(pWeightKg * 1000) / 1000;
    const weightMult = weightKg > 0 ? weightKg : 1;

    const costUsd = round2(pCostUsd);
    const costIqd = pCostIqd !== null ? Math.round(pCostIqd) : Math.round(costUsd * rCost);
    const sellUsd = round2(pSellUsd);
    const sellIqd = pSellIqd !== null ? Math.round(pSellIqd) : Math.round(sellUsd * rSell);
    const discUsd = round2(pDiscUsd);
    const discIqd = pDiscIqd !== null ? Math.round(pDiscIqd) : Math.round(discUsd * rDisc);
    const costShipUsd = round2(pCostShipUsd);
    const costShipIqd = pCostShipIqd !== null ? Math.round(pCostShipIqd) : Math.round(costShipUsd * rCostShip);
    const sellShipUsd = round2(pSellShipUsd);
    const sellShipIqd = pSellShipIqd !== null ? Math.round(pSellShipIqd) : Math.round(sellShipUsd * rSellShip);

    const feeUsd = it.sellShippingFeeUsd !== undefined ? round2(weightMult * sellShipUsd) : round2(pShipFee);
    const feeIqd = it.sellShippingFeeIqd !== undefined
      ? Math.round(weightMult * sellShipIqd)
      : (pShipFeeIqd !== null ? Math.round(pShipFeeIqd) : Math.round(feeUsd * rSellShip));

    const grossUsd = round2(qty * sellUsd + feeUsd);
    if (discUsd > grossUsd + 0.01) {
      return { ok: false, message: `${prefix}Discount cannot exceed the item total.` };
    }

    const itemTotalUsd = Math.max(0, round2(grossUsd - discUsd));
    const itemTotalIqd = Math.max(0, Math.round(qty * sellIqd + feeIqd - discIqd));

    normalized.push({
      productName: pName,
      productUrl: typeof it.productUrl === 'string' ? it.productUrl.trim() : '',
      productImage: typeof it.productImage === 'string' ? it.productImage.trim() : '',
      quantity: qty,
      shippingWeightKg: weightKg,
      costPriceUsd: costUsd,
      costPriceIqd: costIqd,
      costExchangeRate: rCost,
      costSourceCurrency: it.costSourceCurrency === 'IQD' ? ('IQD' as const) : ('USD' as const),
      sellingPriceUsd: sellUsd,
      sellingPriceIqd: sellIqd,
      sellingExchangeRate: rSell,
      sellingSourceCurrency: it.sellingSourceCurrency === 'IQD' ? ('IQD' as const) : ('USD' as const),
      costShippingFeeUsd: costShipUsd,
      costShippingFeeIqd: costShipIqd,
      costShippingExchangeRate: rCostShip,
      costShippingSourceCurrency: it.costShippingSourceCurrency === 'IQD' ? ('IQD' as const) : ('USD' as const),
      sellShippingFeeUsd: sellShipUsd,
      sellShippingFeeIqd: sellShipIqd,
      sellShippingExchangeRate: rSellShip,
      sellShippingSourceCurrency: (it.sellShippingSourceCurrency || it.shippingSourceCurrency) === 'IQD' ? ('IQD' as const) : ('USD' as const),
      shippingFee: feeUsd,
      shippingFeeIqd: feeIqd,
      discountUsd: discUsd,
      discountIqd: discIqd,
      discountExchangeRate: rDisc,
      discountSourceCurrency: it.discountSourceCurrency === 'IQD' ? ('IQD' as const) : ('USD' as const),
      totalPrice: itemTotalUsd,
      totalPriceIqd: itemTotalIqd,
    });
  }

  const first = normalized[0];
  const totalQty = normalized.reduce((s, x) => s + x.quantity, 0);
  const combinedShipUsd = round2(normalized.reduce((s, x) => s + x.shippingFee, 0));
  const combinedShipIqd = Math.round(normalized.reduce((s, x) => s + x.shippingFeeIqd, 0));
  const combinedDiscUsd = round2(normalized.reduce((s, x) => s + x.discountUsd, 0));
  const combinedDiscIqd = Math.round(normalized.reduce((s, x) => s + x.discountIqd, 0));
  const combinedTotalUsd = round2(normalized.reduce((s, x) => s + x.totalPrice, 0));
  const combinedTotalIqd = Math.round(normalized.reduce((s, x) => s + x.totalPriceIqd, 0));
  const combinedWeightKg = Math.round(normalized.reduce((s, x) => s + x.shippingWeightKg, 0) * 1000) / 1000;

  const summary = {
    items: normalized,
    productName: normalized.map((x) => x.productName).join(', '),
    productUrl: normalized.find((x) => x.productUrl)?.productUrl || '',
    productImage: normalized.find((x) => x.productImage)?.productImage || '',
    quantity: totalQty,
    productPrice: normalized.length === 1 ? first.sellingPriceUsd : round2(normalized.reduce((s, x) => s + x.quantity * x.sellingPriceUsd, 0) / (totalQty || 1)),
    shippingWeightKg: combinedWeightKg,
    shippingFee: combinedShipUsd,
    shippingFeeIqd: combinedShipIqd,
    shippingExchangeRate: first.sellShippingExchangeRate,
    shippingSourceCurrency: first.sellShippingSourceCurrency,
    costShippingFeeUsd: normalized.length === 1 ? first.costShippingFeeUsd : round2(normalized.reduce((s, x) => s + (x.shippingWeightKg > 0 ? x.shippingWeightKg : 1) * x.costShippingFeeUsd, 0)),
    costShippingFeeIqd: normalized.length === 1 ? first.costShippingFeeIqd : Math.round(normalized.reduce((s, x) => s + (x.shippingWeightKg > 0 ? x.shippingWeightKg : 1) * x.costShippingFeeIqd, 0)),
    costShippingExchangeRate: first.costShippingExchangeRate,
    costShippingSourceCurrency: first.costShippingSourceCurrency,
    sellShippingFeeUsd: normalized.length === 1 ? first.sellShippingFeeUsd : combinedShipUsd,
    sellShippingFeeIqd: normalized.length === 1 ? first.sellShippingFeeIqd : combinedShipIqd,
    sellShippingExchangeRate: first.sellShippingExchangeRate,
    sellShippingSourceCurrency: first.sellShippingSourceCurrency,
    totalPrice: combinedTotalUsd,
    totalPriceIqd: combinedTotalIqd,
    costPriceUsd: normalized.length === 1 ? first.costPriceUsd : round2(normalized.reduce((s, x) => s + x.quantity * x.costPriceUsd, 0) / (totalQty || 1)),
    costPriceIqd: normalized.length === 1 ? first.costPriceIqd : Math.round(normalized.reduce((s, x) => s + x.quantity * x.costPriceIqd, 0) / (totalQty || 1)),
    costExchangeRate: first.costExchangeRate,
    costFullAmount: true,
    costSourceCurrency: first.costSourceCurrency,
    sellingPriceUsd: normalized.length === 1 ? first.sellingPriceUsd : round2(normalized.reduce((s, x) => s + x.quantity * x.sellingPriceUsd, 0) / (totalQty || 1)),
    sellingPriceIqd: normalized.length === 1 ? first.sellingPriceIqd : Math.round(normalized.reduce((s, x) => s + x.quantity * x.sellingPriceIqd, 0) / (totalQty || 1)),
    sellingExchangeRate: first.sellingExchangeRate,
    sellingFullAmount: true,
    sellingSourceCurrency: first.sellingSourceCurrency,
    discountUsd: combinedDiscUsd,
    discountIqd: combinedDiscIqd,
    discountExchangeRate: first.discountExchangeRate,
    discountFullAmount: true,
    discountSourceCurrency: first.discountSourceCurrency,
  };

  return { ok: true, items: normalized, summary };
}

// Admin order list: keep all product images (links and uploaded photos) so thumbnails render on all screens
const forAdminList = (order: any) => order;

// Failed claim attempts: 20 per account per hour
const claimFailures = new RateLimiter(20, 60 * 60 * 1000);

// The Customer ID of the one directory customer whose phone (last 10 digits) or email matches,
// '' when none or more than one match (an order is never guessed onto a customer).
async function matchCustomerId(phone?: string, email?: string): Promise<string> {
  const key = phoneKey(phone);
  const cleanEmail = (email || '').trim().toLowerCase();
  if (key.length < 7 && !cleanEmail) return '';
  const allCusts: any[] = isDbConnected() ? await Customer.find().lean() : memoryStore.getAllCustomers();
  const matched = allCusts.filter((c: any) => {
    const phones = [c.phone, c.secondaryPhone].map(phoneKey).filter(p => p.length >= 7);
    const cEmail = (c.email || '').trim().toLowerCase();
    return (key.length >= 7 && phones.includes(key)) || (!!cleanEmail && cEmail === cleanEmail);
  });
  const ids = Array.from(new Set(matched.map((c: any) => normId(c.customerId)).filter(Boolean)));
  return ids.length === 1 ? ids[0] : '';
}

async function resolveExchangeRate(sent: any): Promise<number> {
  const n = Number(sent);
  if (Number.isFinite(n) && n >= 1 && n <= 1000000) return n;
  try {
    return (await getSettings()).exchangeRate.usdToIqd;
  } catch (e) {
    return 0;
  }
}

async function findCustomerRecordById(rawCustomerId: string): Promise<any | null> {
  const cleaned = String(rawCustomerId || '').trim();
  if (!cleaned) return null;
  if (isDbConnected()) {
    const exact = new RegExp(`^${escapeRegex(cleaned)}$`, 'i');
    const orClauses: any[] = [{ customerId: exact }];
    if (mongoose.Types.ObjectId.isValid(cleaned)) {
      orClauses.push({ _id: cleaned });
    }
    const found = await Customer.findOne({ $or: orClauses }).lean();
    return found || null;
  }
  const all = memoryStore.getAllCustomers();
  const targetLower = cleaned.toLowerCase();
  return (
    all.find(
      (c: any) =>
        String(c.customerId || '').trim().toLowerCase() === targetLower ||
        String(c._id || '').trim().toLowerCase() === targetLower
    ) || null
  );
}

async function customerExists(customerId: string): Promise<boolean> {
  return !!(await findCustomerRecordById(customerId));
}


// Helper to generate unique random Order ID (e.g. ORD-9X7K2M4P)
async function generateUniqueOrderId(): Promise<string> {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let candidateId = '';
  let exists = true;
  let attempts = 0;

  while (exists && attempts < 100) {
    attempts++;
    let randomStr = '';
    for (let i = 0; i < 8; i++) {
      randomStr += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    candidateId = `ORD-${randomStr}`;

    let foundInDb = false;
    if (isDbConnected()) {
      try {
        const count = await Order.countDocuments({ orderId: candidateId });
        if (count > 0) foundInDb = true;
      } catch (e) {}
    }

    const foundInMem = memoryStore.getAllOrders().some(o => o.orderId === candidateId);
    exists = foundInDb || foundInMem;
  }

  return candidateId;
}// GET /api/orders/next-id - Preview next auto-assigned Order ID
router.get('/next-id', requireAdminOrPermission('orders.create'), async (req: AuthRequest, res: Response) => {
  try {
    const orderId = await generateUniqueOrderId();
    res.json({ orderId });
  } catch (err: any) {
    console.error('Error generating order ID:', err); res.status(500).json({ message: 'Error generating order ID' });
  }
});

// 1. POST /api/orders (Create Order)
router.post('/', requireAdminOrPermission('orders.create'), async (req: AuthRequest, res: Response) => {
  try {
    const {
      customerId,
      customerName,
      phone,
      email,
      address,
      productName,
      productUrl,
      productImage,
      quantity,
      productPrice,
      shippingWeightKg,
      shippingFee,
      shippingFeeIqd,
      shippingExchangeRate,
      shippingSourceCurrency,
      costShippingFeeUsd,
      costShippingFeeIqd,
      costShippingExchangeRate,
      costShippingSourceCurrency,
      sellShippingFeeUsd,
      sellShippingFeeIqd,
      sellShippingExchangeRate,
      sellShippingSourceCurrency,
      currency,
      costPriceUsd,
      costPriceIqd,
      costExchangeRate,
      costFullAmount,
      costSourceCurrency,
      sellingPriceUsd,
      sellingPriceIqd,
      sellingExchangeRate,
      sellingFullAmount,
      sellingSourceCurrency,
      discountUsd,
      discountIqd,
      discountExchangeRate,
      discountFullAmount,
      discountSourceCurrency,
      totalPriceIqd: rawTotalPriceIqd,
      originCountry,
      destinationCountry,
      shippingMethod,
      trackingNumber,
      estimatedDelivery,
      approximateDeliveryDate,
      status,
      customerNote,
      internalNote,
      items: rawItems,
    } = req.body;

    const hasItemsArray = Array.isArray(rawItems) && rawItems.length > 0;
    const effectiveSellingUsdRaw = sellingPriceUsd !== undefined ? sellingPriceUsd : productPrice;

    // POST /api/orders is strictly for inserting a new order; never allow editing an existing order via POST
    if (req.body?._id || req.body?.orderId) {
      const existingCheck = await findOrderByAnyId(String(req.body.orderId || req.body._id).trim());
      if (existingCheck) {
        return res.status(409).json({
          message: `Order ${existingCheck.orderId} already exists. Use update instead of creating a duplicate order.`,
          order: existingCheck,
        });
      }
    }

    // Validate any explicitly provided customerId directly against the database first
    // so orders can never be linked to an invalid/deleted customer or misassigned to another account.
    const requestedCustomerId = String(customerId || req.body.selectedCustomerId || '').trim();
    let verifiedCustomer: any = null;
    if (requestedCustomerId) {
      verifiedCustomer = await findCustomerRecordById(requestedCustomerId);
      if (!verifiedCustomer) {
        return res.status(404).json({
          code: 'CUSTOMER_NOT_FOUND',
          message: `Customer ID "${requestedCustomerId}" was not found or has been deleted.`,
        });
      }
    }

    const effectiveCustomerName = verifiedCustomer ? String(verifiedCustomer.name || customerName || '').trim() : String(customerName || '').trim();
    const effectivePhone = verifiedCustomer ? String(verifiedCustomer.phone || phone || '').trim() : String(phone || '').trim();
    const effectiveEmail = verifiedCustomer ? String(verifiedCustomer.email || email || '').trim() : String(email || '').trim();
    const effectiveAddress = verifiedCustomer ? String(verifiedCustomer.address || address || '').trim() : String(address || '').trim();

    if (!effectiveCustomerName || !effectivePhone || !effectiveAddress) {
      return res.status(400).json({
        message: 'Customer Name, Phone, and Address are required.'
      });
    }

    if (!hasItemsArray && (!productName?.trim() || !quantity || Number(quantity) <= 0)) {
      return res.status(400).json({
        message: 'Product Name, Quantity, and Selling Price are required.'
      });
    }

    const VALID_STATUSES = ['Purchased', 'Received in Warehouse', 'In Office', 'Dispatched from Warehouse', 'Arrived', 'Done', 'Canceled'];
    if (status && !VALID_STATUSES.includes(status)) {
      return res.status(400).json({ message: `Unknown order status "${status}".` });
    }

    // The same form submission sent twice (double click, or a retry after a slow network)
    // must create only one order: return the order that was already saved for this request.
    const clientRequestId = typeof req.body.clientRequestId === 'string' ? req.body.clientRequestId.trim().slice(0, 100) : '';
    if (clientRequestId) {
      const existing: any = isDbConnected()
        ? await Order.findOne({ clientRequestId }).lean()
        : memoryStore.getAllOrders().find((o: any) => o.clientRequestId === clientRequestId);
      if (existing) {
        return res.status(200).json({
          message: 'Order created successfully.',
          order: existing,
          orderId: existing.orderId,
          customerId: existing.customerId || '',
          duplicate: true,
          ...existing
        });
      }
    }

    // The USD->IQD rate in force when the order was saved (the form's rate, else the site rate)
    const exchangeRateUsed = await resolveExchangeRate(req.body.exchangeRate);
    const fallbackRate = exchangeRateUsed > 0 ? exchangeRateUsed : 1500;

    // Normalize items[] (multi-product or single-product) through one unified path
    const itemsToValidate = hasItemsArray
      ? rawItems
      : [
          {
            productName,
            productUrl,
            productImage,
            quantity,
            productPrice,
            shippingWeightKg,
            shippingFee,
            shippingFeeIqd,
            shippingExchangeRate,
            shippingSourceCurrency,
            costShippingFeeUsd,
            costShippingFeeIqd,
            costShippingExchangeRate,
            costShippingSourceCurrency,
            sellShippingFeeUsd,
            sellShippingFeeIqd,
            sellShippingExchangeRate,
            sellShippingSourceCurrency,
            costPriceUsd,
            costPriceIqd,
            costExchangeRate,
            costSourceCurrency,
            sellingPriceUsd: effectiveSellingUsdRaw,
            sellingPriceIqd,
            sellingExchangeRate,
            sellingSourceCurrency,
            discountUsd,
            discountIqd,
            discountExchangeRate,
            discountSourceCurrency,
          },
        ];

    const normalizedResult = normalizeAndSummarizeItems(itemsToValidate, fallbackRate);
    if (!normalizedResult.ok) {
      return res.status(400).json({ message: normalizedResult.message });
    }

    const orderId = await generateUniqueOrderId();
    const initialStatus = status || 'Purchased';
    const now = new Date();

    // Customer ID verified from database, otherwise the single directory customer with this phone or email
    let finalCustomerId = verifiedCustomer ? normId(verifiedCustomer.customerId) : '';
    if (!finalCustomerId) {
      finalCustomerId = await matchCustomerId(effectivePhone, effectiveEmail);
    }

    const statusHistory = [
      {
        status: initialStatus,
        date: now,
        note: 'Order created manually in Admin Dashboard'
      }
    ];

    const finalCustomerNote = typeof customerNote === 'string' ? customerNote.trim() : '';
    const finalInternalNote = typeof internalNote === 'string'
      ? internalNote.trim()
      : (typeof req.body.notes === 'string' ? req.body.notes.trim() : '');

    const parsedTotalIqd = rawTotalPriceIqd !== undefined ? parseNonNegativeNumber(rawTotalPriceIqd) : null;
    const summary = normalizedResult.summary;

    const orderFields = {
      customerId: finalCustomerId,
      customerName: effectiveCustomerName,
      phone: effectivePhone,
      email: effectiveEmail,
      address: effectiveAddress,
      ...summary,
      ...(parsedTotalIqd !== null && !hasItemsArray ? { totalPriceIqd: Math.round(parsedTotalIqd) } : {}),
      currency: currency || 'USD',
      costFullAmount: costFullAmount !== undefined ? Boolean(costFullAmount) : true,
      sellingFullAmount: sellingFullAmount !== undefined ? Boolean(sellingFullAmount) : true,
      discountFullAmount: discountFullAmount !== undefined ? Boolean(discountFullAmount) : true,
      originCountry: typeof originCountry === 'string' ? originCountry.trim() : '',
      destinationCountry: typeof destinationCountry === 'string' ? destinationCountry.trim() : '',
      shippingMethod: typeof shippingMethod === 'string' ? shippingMethod.trim() : '',
      trackingNumber: trackingNumber || '',
      estimatedDelivery: typeof estimatedDelivery === 'string' ? estimatedDelivery.trim() : '',
      approximateDeliveryDate: approximateDeliveryDate || req.body.closeDate || '',
      status: initialStatus,
      statusHistory,
      customerNote: finalCustomerNote,
      internalNote: finalInternalNote,
      notes: finalInternalNote,
      ...(exchangeRateUsed ? { exchangeRate: exchangeRateUsed } : {}),
      ...(clientRequestId ? { clientRequestId } : {})
    };

    let newOrder: any = null;
    let memOrder: any = null;

    if (isDbConnected()) {
      // A failed database write is an error. It used to be swallowed and the order kept only in
      // server memory, so the admin saw "created" but the order was never saved and vanished.
      let saveId = orderId;
      for (let attempt = 0; attempt < 3 && !newOrder; attempt++) {
        try {
          newOrder = await new Order({ orderId: saveId, ...orderFields }).save();
        } catch (dbErr: any) {
          if (dbErr?.code === 11000 && /orderId/.test(dbErr?.message || '') && attempt < 2) {
            saveId = await generateUniqueOrderId(); // Order ID taken by a parallel request: pick another
            continue;
          }
          if (dbErr?.code === 11000 && clientRequestId && /clientRequestId/.test(dbErr?.message || '')) {
            // The same submission was saved by a parallel request: answer with that order
            const existing: any = await Order.findOne({ clientRequestId }).lean();
            if (existing) {
              return res.status(200).json({
                message: 'Order created successfully.',
                order: existing,
                orderId: existing.orderId,
                customerId: existing.customerId || '',
                duplicate: true,
                ...existing
              });
            }
          }
          console.error('MongoDB save failed while creating order:', dbErr?.message || dbErr);
          if (dbErr?.name === 'ValidationError') {
            return res.status(400).json({ message: 'Order could not be saved: ' + Object.values(dbErr.errors || {}).map((e: any) => e.message).join(' ') });
          }
          if (/too large|BSONObjectTooLarge|exceeds maximum/i.test(dbErr?.message || '')) {
            return res.status(413).json({ message: 'The product photo is too large to save. Please use a smaller photo or a photo link.' });
          }
          return res.status(500).json({ message: 'The order could not be saved to the database. Nothing was created; please try again.' });
        }
      }
    } else {
      // Local development without MongoDB only (production refuses requests while the DB is down)
      memOrder = memoryStore.addOrder({ orderId, ...orderFields });
    }

    const finalCreated = newOrder ? (newOrder.toObject ? newOrder.toObject() : newOrder) : memOrder;
    realtimeHub.broadcast({
      type: 'ORDER_CREATED',
      orderId: finalCreated.orderId || orderId,
      trackingNumber: finalCreated.trackingNumber,
      status: finalCreated.status,
      order: finalCreated
    });

    return res.status(201).json({
      message: 'Order created successfully.',
      order: finalCreated,
      orderId: finalCreated.orderId || orderId,
      customerId: finalCustomerId,
      ...finalCreated
    });
  } catch (err: any) {
    console.error('Error creating order:', err);
    return res.status(500).json({ message: 'Failed to create order.' });
  }
});

// Live customer details are filled in by Customer ID only. A name match is never used: different
// people share names, and the Edit Order form would save the guessed Customer ID onto the order.
// Customer views are also filtered by the ownership rule on the RAW orders first.
async function hydrateOrdersWithLiveCustomers(list: any[], allowNameMatch = false): Promise<any[]> {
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

    return list.map((ord) => {
      if (!ord) return ord;
      const ordCid = String(ord.customerId || '').trim().toLowerCase();
      let cust = ordCid ? byCid.get(ordCid) : null;
      if (!cust && !ordCid && allowNameMatch) {
        const nk = String(ord.customerName || '').trim().toLowerCase();
        if (nk && byNameCount.get(nk) === 1) {
          cust = byName.get(nk);
        }
      }
      if (!cust) return ord;
      return {
        ...ord,
        customerId: cust.customerId || ord.customerId,
        customerName: cust.name || ord.customerName,
        phone: cust.phone || ord.phone,
        email: cust.email !== undefined && cust.email !== '' ? cust.email : ord.email,
        address: cust.address || ord.address,
      };
    });
  } catch {
    return list;
  }
}

// Every order (MongoDB when connected, otherwise the in-memory copy)
async function loadAllOrdersRaw(): Promise<any[]> {
  // With MongoDB connected (production) the in-memory demo orders must never be returned,
  // not even when the database has no orders yet.
  return isDbConnected()
    ? (await Order.find().sort({ createdAt: -1 }).lean()) || []
    : memoryStore.getAllOrders();
}

async function loadAllOrders(): Promise<any[]> {
  return hydrateOrdersWithLiveCustomers(await loadAllOrdersRaw());
}

// Customer view: ownership rule on the stored orders first, then live customer details by Customer ID
async function loadOrdersForAccount(account: any): Promise<any[]> {
  return hydrateOrdersWithLiveCustomers(filterOrdersForAccount(await loadAllOrdersRaw(), account), false);
}

// 2. GET /api/orders (all orders for admins; for customers only the orders the shared ownership
// rule in utils/orderAccess.ts allows: attached to their Customer ID, or added by Order ID)
router.get('/', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const canReadAllOrders =
      isAdminUser(req.user) ||
      (String(req.user?.role || '').toLowerCase() === 'admin_staff' &&
        hasAnyPermission(normalizeAdminStaffPermissions(req.user?.permissions), ['dashboard.view', 'orders.view', 'orders.create', 'orders.edit', 'orders.status', 'tracking.view', 'tracking.update', 'invoices.create', 'invoices.edit']));
    if (canReadAllOrders) {
      // Uploaded photos (data: URLs, often hundreds of KB each) are left out of the list so it
      // loads fast; the details/edit screens fetch the full order from GET /api/orders/:orderId.
      return res.json((await loadAllOrders()).map(forAdminList));
    }
    const account = await loadAccount(req.user);
    // Standard users (no Customer ID connected) have no access to orders
    if (!account || !account.customerId) return res.json([]);
    return res.json((await loadOrdersForAccount(account)).map(forCustomer));
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error retrieving orders.' });
  }
});

// GET /api/orders/mine - The signed-in customer's orders (same rule as GET /api/orders)
router.get('/mine', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const account = await loadAccount(req.user);
    if (!account || !account.customerId) return res.json([]);
    return res.json((await loadOrdersForAccount(account)).map(forCustomer));
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error retrieving your orders.' });
  }
});

// POST /api/orders/claim - "Add order by Order ID": add an order to the signed-in customer's account.
// Tracking numbers are not accepted: they are printed on parcels and are much easier to obtain.
// The order must also match the account's phone or email, and must not be attached to a different
// Customer ID. Unknown and non-matching orders get the same 404, so this cannot be used to find out
// which Order IDs exist.
router.post('/claim', authMiddleware, async (req: AuthRequest, res: Response) => {
  const notFound = () => res.status(404).json({
    code: 'CLAIM_NOT_FOUND',
    message: 'No order with this ID was found for your account. Please check the Order ID, and make sure your account uses the same phone number or email address as the order.'
  });
  try {
    // Switch: Admin -> Settings -> Website sections -> addOrderByOrderId
    if (!(await isFeatureOn('addOrderByOrderId'))) {
      return sendFeatureDisabled(res, 'addOrderByOrderId');
    }
    const raw = req.body?.orderId;
    if (typeof raw !== 'string' || !raw.trim()) {
      return res.status(400).json({ code: 'CLAIM_EMPTY', message: 'Please enter your Order ID.' });
    }
    const code = raw.trim();
    if (code.length > 64) return notFound();

    const account = await loadAccount(req.user);
    if (!account) return notFound();
    if (!account.customerId) {
      const r = refusal('NOT_CUSTOMER');
      return res.status(r.status).json(r.body);
    }

    const limitKey = account.id || account.email;
    const retryAfterMs = claimFailures.retryAfterMs(limitKey);
    if (retryAfterMs > 0) {
      const minutes = Math.ceil(retryAfterMs / 60000);
      res.set('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
      return res.status(429).json({ message: `Too many attempts. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` });
    }

    let matches: any[];
    if (isDbConnected()) {
      const exact = new RegExp(`^${escapeRegex(code)}$`, 'i');
      matches = await Order.find({ orderId: exact }).lean();
    } else {
      const q = code.toLowerCase();
      matches = memoryStore.getAllOrders().filter(o => o.orderId && o.orderId.toLowerCase() === q);
    }

    const owned = matches.filter(o => {
      if (!o.orderId) return false;
      const ordCustId = normId(o.customerId);
      // Already attached to this customer: nothing to prove
      if (ordCustId && ordCustId === account.customerId) return true;
      return !ordCustId && accountOwnsOrder(o, account);
    });
    if (owned.length === 0) {
      claimFailures.hit(limitKey);
      return notFound();
    }

    const ids: string[] = Array.from(new Set(owned.map(o => o.orderId as string)));
    const alreadyClaimed = ids.every(id => account.claimedOrders.some(c => normId(c) === normId(id)));

    if (account.inDb) {
      await User.updateOne({ _id: account.id }, { $addToSet: { claimedOrders: { $each: ids } } });
    }
    // Keep the in-memory copy in step, as the other routes do
    ids.forEach(id => memoryStore.addClaimedOrder(account.email, id));

    return res.json({
      message: alreadyClaimed ? 'This order is already in your account.' : 'Order added to your account.',
      order: forCustomer(owned[0])
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error adding the order to your account.' });
  }
});

// 3. GET /api/orders/:orderId (Get Single Order) - admins: any order; customers: shared ownership rule
router.get('/:orderId', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();
    const admin =
      isAdminUser(req.user) ||
      (String(req.user?.role || '').toLowerCase() === 'admin_staff' &&
        hasAnyPermission(normalizeAdminStaffPermissions(req.user?.permissions), ['dashboard.view', 'orders.view', 'orders.create', 'orders.edit', 'orders.status', 'tracking.view', 'tracking.update', 'invoices.create', 'invoices.edit']));

    let account = null;
    if (!admin) {
      account = await loadAccount(req.user);
      if (!account || !account.customerId) {
        const r = refusal('NOT_CUSTOMER');
        return res.status(r.status).json(r.body);
      }
    }

    const rawOrder = await findOrderByAnyId(rawId);

    if (admin) {
      const [order] = rawOrder ? await hydrateOrdersWithLiveCustomers([rawOrder]) : [null];
      if (!order) return res.status(404).json({ message: 'Order not found.' });
      return res.json(order);
    }

    // Ownership is checked on the stored order, before any live customer details are filled in
    if (!rawOrder || !customerCanViewOrder(rawOrder, account).ok) {
      const r = refusal('ORDER_NOT_LINKED');
      return res.status(r.status).json(r.body);
    }
    const [order] = await hydrateOrdersWithLiveCustomers([rawOrder], false);
    return res.json(forCustomer(order));
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error retrieving order.' });
  }
});

// 4. PUT /api/orders/:orderId (Update Order Details)
router.put('/:orderId', requireAdminOrPermission('orders.edit', 'tracking.update'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();
    const updates = { ...(req.body || {}) };

    // Fields the server owns: never overwritten from the edit form (writing _id or statusHistory
    // together with the $push below made MongoDB reject the whole update)
    for (const key of ['_id', 'id', '__v', 'orderId', 'createdAt', 'updatedAt', 'statusHistory', 'clientRequestId', 'statusEventId', 'additionalExpenses', 'additionalExpensesAudit']) {
      delete updates[key];
    }

    if (updates.status !== undefined) {
      const VALID_STATUSES = ['Purchased', 'Received in Warehouse', 'In Office', 'Dispatched from Warehouse', 'Arrived', 'Done', 'Canceled'];
      if (!VALID_STATUSES.includes(updates.status)) {
        return res.status(400).json({ message: `Unknown order status "${updates.status}".` });
      }
    }

    // A changed phone must be a full number, the same rule as the customer form. An order that
    // already has an older, shorter number can still be saved as long as the phone is not changed.
    if (typeof updates.phone === 'string' && updates.phone.trim()) {
      const digits = updates.phone.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) {
        let existingPhone = '';
        try {
          const existing: any = isDbConnected()
            ? await Order.findOne(orderIdFilter(rawId)).select('phone').lean()
            : memoryStore.findOrder(rawId);
          existingPhone = existing?.phone || '';
        } catch (e) {}
        if (existingPhone.replace(/\D/g, '') !== digits) {
          return res.status(400).json({
            message: 'Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).'
          });
        }
      }
    }

    // Customer ID: the admin picks it from the Customers Directory in Edit Order ('' detaches the order).
    // This is a normal admin edit of one order, never a bulk rewrite.
    if (updates.customerId !== undefined) {
      if (typeof updates.customerId !== 'string') {
        return res.status(400).json({ message: 'Customer ID must be text.' });
      }
      updates.customerId = normId(updates.customerId);
      if (updates.customerId) {
        const existing = await findOrderByAnyId(rawId);
        const unchanged = existing && normId(existing.customerId) === updates.customerId;
        if (!unchanged && !(await customerExists(updates.customerId))) {
          return res.status(400).json({ message: `Customer ID ${updates.customerId} is not in the Customers Directory.` });
        }
      }
    } else if (updates.phone !== undefined || updates.email !== undefined) {
      const existing = await findOrderByAnyId(rawId);
      if (existing && !normId(existing.customerId)) {
        const matched = await matchCustomerId(updates.phone, updates.email);
        if (matched) updates.customerId = matched;
      }
    }

    if (updates.productUrl !== undefined) {
      updates.productUrl = typeof updates.productUrl === 'string' ? updates.productUrl.trim() : '';
    }
    if (updates.productName !== undefined && !updates.productName.trim()) {
      return res.status(400).json({ message: 'Product Name cannot be empty.' });
    }
    if (updates.customerName !== undefined && !updates.customerName.trim()) {
      return res.status(400).json({ message: 'Customer Name cannot be empty.' });
    }
    if (updates.phone !== undefined && !updates.phone.trim()) {
      return res.status(400).json({ message: 'Phone Number cannot be empty.' });
    }
    if (updates.address !== undefined && !updates.address.trim()) {
      return res.status(400).json({ message: 'Delivery Address cannot be empty.' });
    }

    // An uploaded photo that the list left out is never wiped by an edit form that did not load it
    // A form built from the list copy (photo left out) never writes the photo at all
    if (updates.productImageOmitted !== undefined) {
      if (updates.productImageOmitted) delete updates.productImage;
      delete updates.productImageOmitted;
    }
    // An empty productImage never erases a stored photo, unless the request explicitly says
    // { removePhoto: true }. (An edit form whose photo failed to load would otherwise wipe it.)
    const removePhoto = updates.removePhoto === true;
    delete updates.removePhoto;
    if (removePhoto) {
      updates.productImage = '';
    } else if (updates.productImage !== undefined && (typeof updates.productImage !== 'string' || !updates.productImage.trim())) {
      delete updates.productImage;
    }
    if (updates.exchangeRate !== undefined) {
      const n = Number(updates.exchangeRate);
      if (Number.isFinite(n) && n >= 1 && n <= 1000000) updates.exchangeRate = n;
      else delete updates.exchangeRate;
    }

    // Validate independent section exchange rates
    for (const rateKey of [
      'costExchangeRate',
      'sellingExchangeRate',
      'discountExchangeRate',
      'shippingExchangeRate',
      'costShippingExchangeRate',
      'sellShippingExchangeRate',
    ] as const) {
      if (updates[rateKey] !== undefined) {
        const n = Number(updates[rateKey]);
        if (!Number.isFinite(n) || n < 1 || n > 1000000) {
          return res.status(400).json({ message: 'Exchange rates must be valid numbers between 1 and 1,000,000 IQD per USD.' });
        }
        updates[rateKey] = n;
      }
    }

    // Validate shipping weight (kg)
    if (updates.shippingWeightKg !== undefined) {
      const parsedW = parseNonNegativeNumber(updates.shippingWeightKg);
      if (parsedW === null) {
        return res.status(400).json({ message: 'Shipping weight (kg) must be a valid non-negative number.' });
      }
      updates.shippingWeightKg = Math.round(parsedW * 1000) / 1000;
    }

    // Validate monetary fields (prevent negative or NaN)
    const numericMoneyFields = [
      'productPrice',
      'shippingFee',
      'shippingFeeIqd',
      'costShippingFeeUsd',
      'costShippingFeeIqd',
      'sellShippingFeeUsd',
      'sellShippingFeeIqd',
      'costPriceUsd',
      'costPriceIqd',
      'sellingPriceUsd',
      'sellingPriceIqd',
      'discountUsd',
      'discountIqd',
      'totalPriceIqd',
    ] as const;
    for (const field of numericMoneyFields) {
      if (updates[field] !== undefined) {
        const parsed = parseNonNegativeNumber(updates[field]);
        if (parsed === null) {
          return res.status(400).json({ message: 'All monetary amounts must be valid non-negative numbers.' });
        }
        updates[field] = field.endsWith('Iqd') ? Math.round(parsed) : round2(parsed);
      }
    }

    // Keep productPrice and sellingPriceUsd synchronized
    if (updates.sellingPriceUsd !== undefined && updates.productPrice === undefined) {
      updates.productPrice = updates.sellingPriceUsd;
    } else if (updates.productPrice !== undefined && updates.sellingPriceUsd === undefined) {
      updates.sellingPriceUsd = updates.productPrice;
    }

    // Normalize booleans & source currencies
    for (const boolKey of ['costFullAmount', 'sellingFullAmount', 'discountFullAmount'] as const) {
      if (updates[boolKey] !== undefined) updates[boolKey] = Boolean(updates[boolKey]);
    }
    for (const srcKey of [
      'costSourceCurrency',
      'sellingSourceCurrency',
      'discountSourceCurrency',
      'shippingSourceCurrency',
      'costShippingSourceCurrency',
      'sellShippingSourceCurrency',
    ] as const) {
      if (updates[srcKey] !== undefined) updates[srcKey] = updates[srcKey] === 'IQD' ? 'IQD' : 'USD';
    }

    // Keep customerNote and internalNote distinct
    if (updates.customerNote !== undefined) {
      updates.customerNote = typeof updates.customerNote === 'string' ? updates.customerNote.trim() : '';
    }
    if (updates.internalNote !== undefined) {
      updates.internalNote = typeof updates.internalNote === 'string' ? updates.internalNote.trim() : '';
      updates.notes = updates.internalNote;
    } else if (updates.notes !== undefined) {
      updates.notes = typeof updates.notes === 'string' ? updates.notes.trim() : '';
      updates.internalNote = updates.notes;
    }

    const hasItemsUpdate = Array.isArray(updates.items) && updates.items.length > 0;
    if (hasItemsUpdate) {
      const existingRate = await resolveExchangeRate(updates.exchangeRate);
      const normRes = normalizeAndSummarizeItems(updates.items, existingRate > 0 ? existingRate : 1500);
      if (!normRes.ok) {
        return res.status(400).json({ message: normRes.message });
      }
      Object.assign(updates, normRes.summary);
    }

    if (
      !hasItemsUpdate &&
      (updates.quantity !== undefined ||
        updates.productPrice !== undefined ||
        updates.sellingPriceUsd !== undefined ||
        updates.shippingWeightKg !== undefined ||
        updates.shippingFee !== undefined ||
        updates.sellShippingFeeUsd !== undefined ||
        updates.discountUsd !== undefined)
    ) {
      const existingOrderForCalc = await findOrderByAnyId(rawId);
      const qty = Number(updates.quantity ?? existingOrderForCalc?.quantity ?? 1) || 1;
      const price = Number(updates.sellingPriceUsd ?? updates.productPrice ?? existingOrderForCalc?.sellingPriceUsd ?? existingOrderForCalc?.productPrice ?? 0) || 0;
      const weightKg = Number(updates.shippingWeightKg ?? existingOrderForCalc?.shippingWeightKg ?? 0) || 0;
      const weightMult = weightKg > 0 ? weightKg : 1;
      const sellShipUnitUsd = updates.sellShippingFeeUsd !== undefined
        ? Number(updates.sellShippingFeeUsd)
        : (existingOrderForCalc?.sellShippingFeeUsd !== undefined ? Number(existingOrderForCalc.sellShippingFeeUsd) : null);
      const fee = sellShipUnitUsd !== null
        ? round2(weightMult * sellShipUnitUsd)
        : (Number(updates.shippingFee ?? existingOrderForCalc?.shippingFee ?? 0) || 0);
      if (updates.sellShippingFeeUsd !== undefined || updates.shippingWeightKg !== undefined) {
        updates.shippingFee = fee;
      }
      const disc = Number(updates.discountUsd ?? existingOrderForCalc?.discountUsd ?? 0) || 0;
      const gross = round2(qty * price + fee);
      if (disc > gross + 0.01) {
        return res.status(400).json({ message: 'Discount cannot exceed the order total.' });
      }
      updates.totalPrice = Math.max(0, round2(gross - disc));
      if (updates.totalPriceIqd === undefined) {
        const rate = Number(updates.sellingExchangeRate ?? updates.exchangeRate ?? existingOrderForCalc?.sellingExchangeRate ?? existingOrderForCalc?.exchangeRate ?? 1500) || 1500;
        const shipRate = Number(updates.sellShippingExchangeRate ?? updates.shippingExchangeRate ?? existingOrderForCalc?.sellShippingExchangeRate ?? existingOrderForCalc?.shippingExchangeRate ?? rate) || rate;
        const sellIqd = Number(updates.sellingPriceIqd ?? existingOrderForCalc?.sellingPriceIqd ?? Math.round(price * rate)) || 0;
        const sellShipUnitIqd = updates.sellShippingFeeIqd !== undefined
          ? Number(updates.sellShippingFeeIqd)
          : (existingOrderForCalc?.sellShippingFeeIqd !== undefined ? Number(existingOrderForCalc.sellShippingFeeIqd) : null);
        const shipIqd = sellShipUnitIqd !== null
          ? Math.round(weightMult * sellShipUnitIqd)
          : (Number(updates.shippingFeeIqd ?? existingOrderForCalc?.shippingFeeIqd ?? Math.round(fee * shipRate)) || 0);
        if (updates.sellShippingFeeIqd !== undefined || updates.shippingWeightKg !== undefined) {
          updates.shippingFeeIqd = shipIqd;
        }
        const discIqd = Number(updates.discountIqd ?? existingOrderForCalc?.discountIqd ?? Math.round(disc * rate)) || 0;
        updates.totalPriceIqd = Math.max(0, Math.round(qty * sellIqd + shipIqd - discIqd));
      }
    }

    let previousStatus = '';
    const statusUpdateTimestamp = new Date();
    let finalUpdated: any = null;
    if (isDbConnected()) {
      try {
        const existingOrder: any = await Order.findOne(orderIdFilter(rawId)).select('_id orderId status').lean();
        if (!existingOrder) {
          return res.status(404).json({ message: 'Order not found.' });
        }
        previousStatus = String(existingOrder.status || '');
        const updateDoc: any = { $set: updates };
        if (
          updates.status &&
          normalizeOrderNotificationStatus(previousStatus) !== normalizeOrderNotificationStatus(updates.status)
        ) {
          updateDoc.$push = {
            statusHistory: {
              status: updates.status,
              date: statusUpdateTimestamp,
              note: `Status updated to ${updates.status}`
            }
          };
        }
        // Always update strictly by the original record's _id with upsert: false so no duplicate can ever be created
        finalUpdated = await Order.findOneAndUpdate(
          { _id: existingOrder._id },
          updateDoc,
          { new: true, runValidators: true, upsert: false }
        ).lean();
      } catch (e: any) {
        // A database error must not be reported as "Order not found" (or silently ignored)
        console.error('Order update failed:', e?.message || e);
        if (e?.name === 'ValidationError' || e?.name === 'CastError') {
          return res.status(400).json({ message: 'Order could not be saved: ' + (e?.errors ? Object.values(e.errors).map((x: any) => x.message).join(' ') : e.message) });
        }
        return res.status(500).json({ message: 'The order could not be saved. Please try again.' });
      }
    } else {
      // Local development without MongoDB only. With Mongo connected the JSON file is not touched.
      const existingMem = memoryStore.findOrder(rawId);
      if (!existingMem) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      previousStatus = String(existingMem.status || '');
      finalUpdated = memoryStore.updateOrder(existingMem._id || existingMem.orderId, updates);
    }

    if (!finalUpdated) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    realtimeHub.broadcast({
      type: 'ORDER_UPDATED',
      orderId: finalUpdated.orderId || rawId,
      trackingNumber: finalUpdated.trackingNumber,
      status: finalUpdated.status,
      order: finalUpdated
    });

    let whatsappNotification: any = undefined;
    if (
      updates.status &&
      previousStatus &&
      normalizeOrderNotificationStatus(previousStatus) !== normalizeOrderNotificationStatus(finalUpdated.status)
    ) {
      const explicitEventId = String(
        req.body?.statusEventId || req.headers['x-idempotency-key'] || ''
      ).trim();
      const jobKey = `osn_${finalUpdated.orderId}_${previousStatus}_${finalUpdated.status}_${explicitEventId || statusUpdateTimestamp.toISOString()}`;
      const q = enqueueWhatsAppJob({
        key: jobKey,
        label: `order-status:${finalUpdated.orderId}:${finalUpdated.status}`,
        run: () =>
          notifyCustomerOnOrderStatusChange({
            order: finalUpdated,
            previousStatus,
            newStatus: finalUpdated.status,
            updatedAt: finalUpdated.updatedAt || statusUpdateTimestamp,
            triggeredBy: req.user?.email || req.user?.id || 'admin',
            explicitEventId: explicitEventId || undefined,
          }),
      });
      whatsappNotification = {
        triggered: true,
        status: q.duplicate ? 'duplicate' : 'queued',
      };
    }

    return res.json({
      message: 'Order updated successfully.',
      order: finalUpdated,
      ...(whatsappNotification ? { whatsappNotification } : {}),
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error updating order.' });
  }
});

// 5. PUT /api/orders/:orderId/status (Update Order Status)
router.put('/:orderId/status', requireAdminOrPermission('orders.status', 'tracking.update'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();
    const { status, note } = req.body;

    if (!status) {
      return res.status(400).json({ message: 'Status is required.' });
    }

    const VALID_STATUSES = ['Purchased', 'Received in Warehouse', 'In Office', 'Dispatched from Warehouse', 'Arrived', 'Done', 'Canceled'];
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ message: `Unknown order status "${status}".` });
    }

    const now = new Date();
    const historyItem = { status, date: now, note: note || `Status updated to ${status}` };

    let previousStatus = '';
    let finalStatusOrder: any = null;
    if (isDbConnected()) {
      try {
        const existingBefore: any = await Order.findOne(orderIdFilter(rawId)).select('_id orderId status').lean();
        if (!existingBefore) {
          return res.status(404).json({ message: 'Order not found.' });
        }
        previousStatus = String(existingBefore.status || '');
        const statusChanged =
          normalizeOrderNotificationStatus(previousStatus) !== normalizeOrderNotificationStatus(status);
        const hasCustomNote = typeof note === 'string' && note.trim().length > 0;
        const updatePayload: any = { $set: { status } };
        if (statusChanged || hasCustomNote) {
          updatePayload.$push = { statusHistory: historyItem };
        }
        // Always update strictly by the original record's _id with upsert: false
        finalStatusOrder = await Order.findOneAndUpdate(
          { _id: existingBefore._id },
          updatePayload,
          { new: true, runValidators: true, upsert: false }
        ).lean();
      } catch (e: any) {
        console.error('Order status update failed:', e?.message || e);
        return res.status(500).json({ message: 'The status could not be saved. Please try again.' });
      }
    } else {
      const existingMem = memoryStore.findOrder(rawId);
      if (!existingMem) {
        return res.status(404).json({ message: 'Order not found.' });
      }
      previousStatus = String(existingMem.status || '');
      finalStatusOrder = memoryStore.updateOrderStatus(existingMem._id || existingMem.orderId, status, note);
    }

    if (!finalStatusOrder) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    realtimeHub.broadcast({
      type: 'ORDER_STATUS_UPDATED',
      orderId: finalStatusOrder.orderId || rawId,
      trackingNumber: finalStatusOrder.trackingNumber,
      status,
      order: finalStatusOrder
    });

    let whatsappNotification: any = undefined;
    if (
      previousStatus &&
      normalizeOrderNotificationStatus(previousStatus) !== normalizeOrderNotificationStatus(finalStatusOrder.status)
    ) {
      const explicitEventId = String(
        req.body?.statusEventId || req.headers['x-idempotency-key'] || ''
      ).trim();
      const jobKey = `osn_${finalStatusOrder.orderId}_${previousStatus}_${finalStatusOrder.status}_${explicitEventId || now.toISOString()}`;
      const q = enqueueWhatsAppJob({
        key: jobKey,
        label: `order-status:${finalStatusOrder.orderId}:${finalStatusOrder.status}`,
        run: () =>
          notifyCustomerOnOrderStatusChange({
            order: finalStatusOrder,
            previousStatus,
            newStatus: finalStatusOrder.status,
            updatedAt: now,
            triggeredBy: req.user?.email || req.user?.id || 'admin',
            explicitEventId: explicitEventId || undefined,
          }),
      });
      whatsappNotification = {
        triggered: true,
        status: q.duplicate ? 'duplicate' : 'queued',
      };
    }

    return res.json({
      message: `Order status updated to ${status}`,
      order: finalStatusOrder,
      ...(whatsappNotification ? { whatsappNotification } : {}),
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error updating status.' });
  }
});

// 6. DELETE /api/orders/:orderId (Delete Order)
router.delete('/:orderId', requireAdminOrPermission('orders.delete'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();

    if (isDbConnected()) {
      let deletedCount = 0;
      try {
        deletedCount = (await Order.deleteOne(orderIdFilter(rawId))).deletedCount || 0;
      } catch (e: any) {
        console.error('Order delete failed:', e?.message || e);
        return res.status(500).json({ message: 'The order could not be deleted. Please try again.' });
      }
      if (deletedCount === 0) {
        return res.status(404).json({ message: 'Order not found.' });
      }
    } else {
      const existed = !!memoryStore.findOrder(rawId);
      if (!existed) return res.status(404).json({ message: 'Order not found.' });
      memoryStore.deleteOrder(rawId);
    }

    realtimeHub.broadcast({
      type: 'ORDER_DELETED',
      orderId: rawId
    });

    return res.json({ message: 'Order deleted successfully.' });
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error deleting order.' });
  }
});

// ─── INTERNAL ADMIN ONLY: Order Additional Expenses (Dual-Currency + Independent Manual Rate) ───
// Completely excluded from customer invoices, customer PDFs, WhatsApp attachments, and customer APIs.

const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

function computeExpenseTotals(expenses: IOrderAdditionalExpense[]) {
  const totalUsd = round6(expenses.reduce((s, e) => s + (Number(e.amountUsd) || 0), 0));
  const totalIqd = Math.round(expenses.reduce((s, e) => s + (Number(e.amountIqd) || 0), 0));
  return {
    totalUsd,
    totalUsdDisplay: round2(totalUsd),
    totalIqd,
    count: expenses.length,
  };
}

function validateAndNormalizeExpensePayload(body: any):
  | {
      ok: true;
      amountUsd: number;
      amountIqd: number;
      exchangeRate: number;
      sourceCurrency: 'USD' | 'IQD';
      note: string;
    }
  | { ok: false; message: string } {
  const rawRate = body?.exchangeRate;
  const exchangeRate = Number(rawRate);
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0 || exchangeRate > 1_000_000) {
    return {
      ok: false,
      message: 'Please enter a valid positive exchange rate (between 1 and 1,000,000 IQD per USD).',
    };
  }

  const sourceCurrency: 'USD' | 'IQD' =
    String(body?.sourceCurrency || 'USD').toUpperCase() === 'IQD' ? 'IQD' : 'USD';

  const hasUsd = body?.amountUsd !== undefined && body?.amountUsd !== null && String(body.amountUsd).trim() !== '';
  const hasIqd = body?.amountIqd !== undefined && body?.amountIqd !== null && String(body.amountIqd).trim() !== '';

  const parsedUsd = hasUsd ? Number(body.amountUsd) : NaN;
  const parsedIqd = hasIqd ? Number(body.amountIqd) : NaN;

  if (hasUsd && (!Number.isFinite(parsedUsd) || parsedUsd < 0)) {
    return { ok: false, message: 'Expense ($) must be a valid non-negative number.' };
  }
  if (hasIqd && (!Number.isFinite(parsedIqd) || parsedIqd < 0)) {
    return { ok: false, message: 'Expense (IQD) must be a valid non-negative number.' };
  }

  let amountUsd = 0;
  let amountIqd = 0;

  // Authoritative derivation based on last manually entered currency so USD and IQD always represent
  // the exact same expense at this expense's independent manual exchange rate (never double-counted).
  if (sourceCurrency === 'IQD' && hasIqd && parsedIqd > 0) {
    amountIqd = Math.round(parsedIqd);
    amountUsd = round6(amountIqd / exchangeRate);
  } else if (hasUsd && parsedUsd > 0) {
    amountUsd = round6(parsedUsd);
    amountIqd = Math.round(amountUsd * exchangeRate);
  } else if (hasIqd && parsedIqd > 0) {
    amountIqd = Math.round(parsedIqd);
    amountUsd = round6(amountIqd / exchangeRate);
  }

  if (amountUsd <= 0 && amountIqd <= 0) {
    return { ok: false, message: 'Please enter a valid expense amount greater than 0 in USD or IQD.' };
  }

  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 500) : '';
  return {
    ok: true,
    amountUsd,
    amountIqd,
    exchangeRate,
    sourceCurrency,
    note,
  };
}

async function persistOrderExpenses(
  order: any,
  nextExpenses: IOrderAdditionalExpense[],
  nextAudit: IOrderExpenseAuditEntry[]
): Promise<any> {
  if (isDbConnected()) {
    const updated = await Order.findOneAndUpdate(
      orderIdFilter(order.orderId || String(order._id)),
      {
        $set: {
          additionalExpenses: nextExpenses,
          additionalExpensesAudit: nextAudit,
        },
      },
      { new: true }
    ).lean();
    return updated;
  }
  return memoryStore.updateOrder(order.orderId || order._id, {
    additionalExpenses: nextExpenses,
    additionalExpensesAudit: nextAudit,
  });
}

// GET /api/orders/:orderId/expenses (Admin-only)
router.get('/:orderId/expenses', requireAdminOrPermission('accounting.view', 'accounting.expenses'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();
    const order = await findOrderByAnyId(rawId);
    if (!order) {
      return res.status(404).json({ message: 'Order not found.' });
    }
    const expenses: IOrderAdditionalExpense[] = Array.isArray(order.additionalExpenses)
      ? order.additionalExpenses
      : [];
    const auditHistory: IOrderExpenseAuditEntry[] = Array.isArray(order.additionalExpensesAudit)
      ? order.additionalExpensesAudit
      : [];
    return res.json({
      orderId: order.orderId,
      expenses,
      auditHistory,
      totals: computeExpenseTotals(expenses),
    });
  } catch (err: any) {
    console.error('Error loading order additional expenses:', err);
    return res.status(500).json({ message: 'Failed to load additional expenses.' });
  }
});

// POST /api/orders/:orderId/expenses (Admin-only; idempotent via clientRequestId)
router.post('/:orderId/expenses', requireAdminOrPermission('accounting.expenses'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();
    const order = await findOrderByAnyId(rawId);
    if (!order) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    const existingExpenses: IOrderAdditionalExpense[] = Array.isArray(order.additionalExpenses)
      ? [...order.additionalExpenses]
      : [];
    const existingAudit: IOrderExpenseAuditEntry[] = Array.isArray(order.additionalExpensesAudit)
      ? [...order.additionalExpensesAudit]
      : [];

    // Idempotency guard: prevent duplicate expense records on double-clicks / retries
    const clientRequestId =
      typeof req.body?.clientRequestId === 'string' ? req.body.clientRequestId.trim().slice(0, 120) : '';
    if (clientRequestId) {
      const dup = existingExpenses.find((e) => e.clientRequestId && e.clientRequestId === clientRequestId);
      if (dup) {
        return res.status(200).json({
          message: 'Expense already recorded.',
          duplicate: true,
          expense: dup,
          order,
          expenses: existingExpenses,
          auditHistory: existingAudit,
          totals: computeExpenseTotals(existingExpenses),
        });
      }
    }

    const validated = validateAndNormalizeExpensePayload(req.body || {});
    if (!validated.ok) {
      return res.status(400).json({ message: validated.message });
    }

    const nowIso = new Date().toISOString();
    const actor = req.user?.email || req.user?.name || req.user?.id || 'admin';
    const expenseId = `EXP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const newExpense: IOrderAdditionalExpense = {
      id: expenseId,
      orderId: order.orderId,
      amountUsd: validated.amountUsd,
      amountIqd: validated.amountIqd,
      exchangeRate: validated.exchangeRate,
      sourceCurrency: validated.sourceCurrency,
      note: validated.note,
      ...(clientRequestId ? { clientRequestId } : {}),
      createdBy: actor,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const auditEntry: IOrderExpenseAuditEntry = {
      id: `EXPAUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      action: 'created',
      expenseId,
      orderId: order.orderId,
      amountUsd: newExpense.amountUsd,
      amountIqd: newExpense.amountIqd,
      exchangeRate: newExpense.exchangeRate,
      sourceCurrency: newExpense.sourceCurrency,
      note: newExpense.note,
      performedBy: actor,
      performedAt: nowIso,
    };

    const nextExpenses = [...existingExpenses, newExpense];
    const nextAudit = [auditEntry, ...existingAudit].slice(0, 200);
    const updatedOrder = await persistOrderExpenses(order, nextExpenses, nextAudit);

    realtimeHub.broadcast({
      type: 'ORDER_UPDATED',
      orderId: order.orderId,
      status: updatedOrder?.status || order.status,
    });

    return res.status(201).json({
      message: 'Additional expense saved.',
      duplicate: false,
      expense: newExpense,
      order: updatedOrder,
      expenses: nextExpenses,
      auditHistory: nextAudit,
      totals: computeExpenseTotals(nextExpenses),
    });
  } catch (err: any) {
    console.error('Error creating additional expense:', err);
    return res.status(500).json({ message: 'Failed to save additional expense.' });
  }
});

// PUT /api/orders/:orderId/expenses/:expenseId (Admin-only; updates only that independent expense)
router.put('/:orderId/expenses/:expenseId', requireAdminOrPermission('accounting.expenses'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();
    const expenseId = req.params.expenseId.trim();
    const order = await findOrderByAnyId(rawId);
    if (!order) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    const existingExpenses: IOrderAdditionalExpense[] = Array.isArray(order.additionalExpenses)
      ? [...order.additionalExpenses]
      : [];
    const existingAudit: IOrderExpenseAuditEntry[] = Array.isArray(order.additionalExpensesAudit)
      ? [...order.additionalExpensesAudit]
      : [];

    const idx = existingExpenses.findIndex((e) => e.id === expenseId);
    if (idx === -1) {
      return res.status(404).json({ message: 'Additional expense not found.' });
    }

    const validated = validateAndNormalizeExpensePayload(req.body || {});
    if (!validated.ok) {
      return res.status(400).json({ message: validated.message });
    }

    const nowIso = new Date().toISOString();
    const actor = req.user?.email || req.user?.name || req.user?.id || 'admin';
    const updatedExpense: IOrderAdditionalExpense = {
      ...existingExpenses[idx],
      amountUsd: validated.amountUsd,
      amountIqd: validated.amountIqd,
      exchangeRate: validated.exchangeRate,
      sourceCurrency: validated.sourceCurrency,
      note: validated.note,
      updatedAt: nowIso,
    };

    const nextExpenses = existingExpenses.map((e, i) => (i === idx ? updatedExpense : e));
    const auditEntry: IOrderExpenseAuditEntry = {
      id: `EXPAUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      action: 'updated',
      expenseId,
      orderId: order.orderId,
      amountUsd: updatedExpense.amountUsd,
      amountIqd: updatedExpense.amountIqd,
      exchangeRate: updatedExpense.exchangeRate,
      sourceCurrency: updatedExpense.sourceCurrency,
      note: updatedExpense.note,
      performedBy: actor,
      performedAt: nowIso,
    };
    const nextAudit = [auditEntry, ...existingAudit].slice(0, 200);
    const updatedOrder = await persistOrderExpenses(order, nextExpenses, nextAudit);

    realtimeHub.broadcast({
      type: 'ORDER_UPDATED',
      orderId: order.orderId,
      status: updatedOrder?.status || order.status,
    });

    return res.json({
      message: 'Additional expense updated.',
      expense: updatedExpense,
      order: updatedOrder,
      expenses: nextExpenses,
      auditHistory: nextAudit,
      totals: computeExpenseTotals(nextExpenses),
    });
  } catch (err: any) {
    console.error('Error updating additional expense:', err);
    return res.status(500).json({ message: 'Failed to update additional expense.' });
  }
});

// DELETE /api/orders/:orderId/expenses/:expenseId (Admin-only; preserves audit trail)
router.delete('/:orderId/expenses/:expenseId', requireAdminOrPermission('accounting.expenses'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();
    const expenseId = req.params.expenseId.trim();
    const order = await findOrderByAnyId(rawId);
    if (!order) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    const existingExpenses: IOrderAdditionalExpense[] = Array.isArray(order.additionalExpenses)
      ? [...order.additionalExpenses]
      : [];
    const existingAudit: IOrderExpenseAuditEntry[] = Array.isArray(order.additionalExpensesAudit)
      ? [...order.additionalExpensesAudit]
      : [];

    const target = existingExpenses.find((e) => e.id === expenseId);
    if (!target) {
      return res.status(404).json({ message: 'Additional expense not found.' });
    }

    const nowIso = new Date().toISOString();
    const actor = req.user?.email || req.user?.name || req.user?.id || 'admin';
    const nextExpenses = existingExpenses.filter((e) => e.id !== expenseId);
    const auditEntry: IOrderExpenseAuditEntry = {
      id: `EXPAUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      action: 'deleted',
      expenseId,
      orderId: order.orderId,
      amountUsd: target.amountUsd,
      amountIqd: target.amountIqd,
      exchangeRate: target.exchangeRate,
      sourceCurrency: target.sourceCurrency,
      note: target.note || '',
      performedBy: actor,
      performedAt: nowIso,
    };
    const nextAudit = [auditEntry, ...existingAudit].slice(0, 200);
    const updatedOrder = await persistOrderExpenses(order, nextExpenses, nextAudit);

    realtimeHub.broadcast({
      type: 'ORDER_UPDATED',
      orderId: order.orderId,
      status: updatedOrder?.status || order.status,
    });

    return res.json({
      message: 'Additional expense deleted.',
      deletedExpenseId: expenseId,
      order: updatedOrder,
      expenses: nextExpenses,
      auditHistory: nextAudit,
      totals: computeExpenseTotals(nextExpenses),
    });
  } catch (err: any) {
    console.error('Error deleting additional expense:', err);
    return res.status(500).json({ message: 'Failed to delete additional expense.' });
  }
});

export default router;
