import { Router, Response } from 'express';
import mongoose from 'mongoose';
import Order from '../models/Order';
import User from '../models/User';
import Customer from '../models/Customer';
import { authMiddleware, adminOnly, AuthRequest } from '../middleware/auth';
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

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;

// Match an order by its Order ID, or by its database _id when the value is a valid ObjectId
// (passing a non-ObjectId string as _id makes MongoDB reject the whole query).
const orderIdFilter = (rawId: string) => {
  const clauses: any[] = [{ orderId: rawId }];
  if (mongoose.Types.ObjectId.isValid(rawId)) clauses.push({ _id: rawId });
  return { $or: clauses };
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Admin-only fields that customers never receive (all notes & cost prices)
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
    ...rest
  } = order;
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

// Admin order list: photo links stay (small), uploaded photo data is replaced by a marker
const forAdminList = (order: any) => {
  const img = typeof order.productImage === 'string' ? order.productImage : '';
  if (img.startsWith('data:')) {
    return { ...order, productImage: '', productImageOmitted: true };
  }
  return order;
};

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

async function customerExists(customerId: string): Promise<boolean> {
  if (isDbConnected()) {
    const exact = new RegExp(`^${escapeRegex(customerId)}$`, 'i');
    if (await Customer.exists({ customerId: exact })) return true;
  }
  return !!memoryStore.findCustomerById(customerId);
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
router.get('/next-id', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const orderId = await generateUniqueOrderId();
    res.json({ orderId });
  } catch (err: any) {
    console.error('Error generating order ID:', err); res.status(500).json({ message: 'Error generating order ID' });
  }
});

// 1. POST /api/orders (Create Order)
router.post('/', adminOnly, async (req: AuthRequest, res: Response) => {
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
    } = req.body;

    const effectiveSellingUsdRaw = sellingPriceUsd !== undefined ? sellingPriceUsd : productPrice;

    if (
      !customerName?.trim() ||
      !phone?.trim() ||
      !address?.trim() ||
      !productName?.trim() ||
      !quantity ||
      Number(quantity) <= 0
    ) {
      return res.status(400).json({
        message: 'Customer Name, Phone, Address, Product Name, Quantity, and Selling Price are required.'
      });
    }

    // Validate monetary values (no NaN / negative numbers)
    const parsedSellingUsd = parseNonNegativeNumber(effectiveSellingUsdRaw);
    const parsedSellingIqd = sellingPriceIqd !== undefined ? parseNonNegativeNumber(sellingPriceIqd) : null;
    const parsedCostUsd = parseNonNegativeNumber(costPriceUsd);
    const parsedCostIqd = costPriceIqd !== undefined ? parseNonNegativeNumber(costPriceIqd) : null;
    const parsedDiscountUsd = parseNonNegativeNumber(discountUsd);
    const parsedDiscountIqd = discountIqd !== undefined ? parseNonNegativeNumber(discountIqd) : null;
    const parsedShippingWeightKg = parseNonNegativeNumber(shippingWeightKg);
    const parsedShippingFee = parseNonNegativeNumber(shippingFee);
    const parsedShippingFeeIqd = shippingFeeIqd !== undefined ? parseNonNegativeNumber(shippingFeeIqd) : null;
    const parsedCostShippingUsd = parseNonNegativeNumber(costShippingFeeUsd);
    const parsedCostShippingIqd = costShippingFeeIqd !== undefined ? parseNonNegativeNumber(costShippingFeeIqd) : null;
    const parsedSellShippingUsd = sellShippingFeeUsd !== undefined ? parseNonNegativeNumber(sellShippingFeeUsd) : parsedShippingFee;
    const parsedSellShippingIqd = sellShippingFeeIqd !== undefined ? parseNonNegativeNumber(sellShippingFeeIqd) : parsedShippingFeeIqd;

    if (
      parsedSellingUsd === null ||
      (sellingPriceIqd !== undefined && parsedSellingIqd === null) ||
      parsedCostUsd === null ||
      (costPriceIqd !== undefined && parsedCostIqd === null) ||
      parsedDiscountUsd === null ||
      (discountIqd !== undefined && parsedDiscountIqd === null) ||
      parsedShippingWeightKg === null ||
      parsedShippingFee === null ||
      (shippingFeeIqd !== undefined && parsedShippingFeeIqd === null) ||
      parsedCostShippingUsd === null ||
      (costShippingFeeIqd !== undefined && parsedCostShippingIqd === null) ||
      parsedSellShippingUsd === null ||
      (sellShippingFeeIqd !== undefined && parsedSellShippingIqd === null)
    ) {
      return res.status(400).json({
        message: 'All monetary amounts and shipping weight (kg) must be valid non-negative numbers.'
      });
    }

    if (parsedSellingUsd <= 0 && (!parsedSellingIqd || parsedSellingIqd <= 0)) {
      return res.status(400).json({
        message: 'Please enter a valid Product Selling Price greater than 0.'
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

    const finalCostRate = parseValidRate(costExchangeRate, fallbackRate);
    const finalSellingRate = parseValidRate(sellingExchangeRate, fallbackRate);
    const finalDiscountRate = parseValidRate(discountExchangeRate, fallbackRate);
    const finalCostShippingRate = parseValidRate(costShippingExchangeRate, fallbackRate);
    const finalSellShippingRate = parseValidRate(sellShippingExchangeRate ?? shippingExchangeRate, fallbackRate);
    if (
      finalCostRate === null ||
      finalSellingRate === null ||
      finalDiscountRate === null ||
      finalCostShippingRate === null ||
      finalSellShippingRate === null
    ) {
      return res.status(400).json({
        message: 'Exchange rates must be valid numbers between 1 and 1,000,000 IQD per USD.'
      });
    }

    const orderId = await generateUniqueOrderId();
    const qty = Number(quantity) || 1;
    const weightKg = Math.round(parsedShippingWeightKg * 1000) / 1000;
    const weightMultiplier = weightKg > 0 ? weightKg : 1;

    const finalCostFull = costFullAmount !== undefined ? Boolean(costFullAmount) : true;
    const finalSellingFull = sellingFullAmount !== undefined ? Boolean(sellingFullAmount) : true;
    const finalDiscountFull = discountFullAmount !== undefined ? Boolean(discountFullAmount) : true;

    const finalCostUsd = round2(parsedCostUsd);
    const finalCostIqd = parsedCostIqd !== null ? Math.round(parsedCostIqd) : Math.round(finalCostUsd * finalCostRate);
    const finalSellingUsd = round2(parsedSellingUsd);
    const finalSellingIqd = parsedSellingIqd !== null ? Math.round(parsedSellingIqd) : Math.round(finalSellingUsd * finalSellingRate);
    const finalDiscountUsd = round2(parsedDiscountUsd);
    const finalDiscountIqd = parsedDiscountIqd !== null ? Math.round(parsedDiscountIqd) : Math.round(finalDiscountUsd * finalDiscountRate);

    const finalCostShippingUsd = round2(parsedCostShippingUsd);
    const finalCostShippingIqd = parsedCostShippingIqd !== null ? Math.round(parsedCostShippingIqd) : Math.round(finalCostShippingUsd * finalCostShippingRate);
    const finalSellShippingUsd = round2(parsedSellShippingUsd);
    const finalSellShippingIqd = parsedSellShippingIqd !== null ? Math.round(parsedSellShippingIqd) : Math.round(finalSellShippingUsd * finalSellShippingRate);

    // Total customer-facing shipping fee (multiplied by weightKg if > 0, else flat)
    const fee = sellShippingFeeUsd !== undefined
      ? round2(weightMultiplier * finalSellShippingUsd)
      : round2(parsedShippingFee);
    const finalShippingFeeIqd = sellShippingFeeIqd !== undefined
      ? Math.round(weightMultiplier * finalSellShippingIqd)
      : (parsedShippingFeeIqd !== null ? Math.round(parsedShippingFeeIqd) : Math.round(fee * finalSellShippingRate));

    const grossUsd = round2(qty * finalSellingUsd + fee);
    if (finalDiscountUsd > grossUsd + 0.01) {
      return res.status(400).json({ message: 'Discount cannot exceed the order total.' });
    }

    const totalPrice = Math.max(0, round2(grossUsd - finalDiscountUsd));
    const parsedTotalIqd = rawTotalPriceIqd !== undefined ? parseNonNegativeNumber(rawTotalPriceIqd) : null;
    const computedTotalIqd = Math.max(0, Math.round(qty * finalSellingIqd + finalShippingFeeIqd - finalDiscountIqd));
    const totalPriceIqd = parsedTotalIqd !== null ? Math.round(parsedTotalIqd) : computedTotalIqd;

    const initialStatus = status || 'Purchased';
    const now = new Date();

    // Customer ID chosen by the admin, otherwise the one directory customer with this phone or email
    let finalCustomerId = normId(customerId || req.body.selectedCustomerId);
    if (finalCustomerId && !(await customerExists(finalCustomerId))) {
      return res.status(400).json({ message: `Customer ID ${finalCustomerId} is not in the Customers Directory.` });
    }
    if (!finalCustomerId) {
      finalCustomerId = await matchCustomerId(phone, email);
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

    const orderFields = {
      customerId: finalCustomerId,
      customerName,
      phone,
      email: email || '',
      address,
      productName,
      productUrl: typeof productUrl === 'string' ? productUrl.trim() : '',
      productImage: productImage || '',
      quantity: qty,
      productPrice: finalSellingUsd,
      shippingWeightKg: weightKg,
      shippingFee: fee,
      shippingFeeIqd: finalShippingFeeIqd,
      shippingExchangeRate: finalSellShippingRate,
      shippingSourceCurrency: (sellShippingSourceCurrency || shippingSourceCurrency) === 'IQD' ? ('IQD' as const) : ('USD' as const),
      costShippingFeeUsd: finalCostShippingUsd,
      costShippingFeeIqd: finalCostShippingIqd,
      costShippingExchangeRate: finalCostShippingRate,
      costShippingSourceCurrency: costShippingSourceCurrency === 'IQD' ? ('IQD' as const) : ('USD' as const),
      sellShippingFeeUsd: finalSellShippingUsd,
      sellShippingFeeIqd: finalSellShippingIqd,
      sellShippingExchangeRate: finalSellShippingRate,
      sellShippingSourceCurrency: (sellShippingSourceCurrency || shippingSourceCurrency) === 'IQD' ? ('IQD' as const) : ('USD' as const),
      totalPrice,
      totalPriceIqd,
      currency: currency || 'USD',
      costPriceUsd: finalCostUsd,
      costPriceIqd: finalCostIqd,
      costExchangeRate: finalCostRate,
      costFullAmount: finalCostFull,
      costSourceCurrency: costSourceCurrency === 'IQD' ? ('IQD' as const) : ('USD' as const),
      sellingPriceUsd: finalSellingUsd,
      sellingPriceIqd: finalSellingIqd,
      sellingExchangeRate: finalSellingRate,
      sellingFullAmount: finalSellingFull,
      sellingSourceCurrency: sellingSourceCurrency === 'IQD' ? ('IQD' as const) : ('USD' as const),
      discountUsd: finalDiscountUsd,
      discountIqd: finalDiscountIqd,
      discountExchangeRate: finalDiscountRate,
      discountFullAmount: finalDiscountFull,
      discountSourceCurrency: discountSourceCurrency === 'IQD' ? ('IQD' as const) : ('USD' as const),
      originCountry: originCountry || 'China',
      destinationCountry: destinationCountry || 'Iraq',
      shippingMethod: shippingMethod || 'Express Air',
      trackingNumber: trackingNumber || '',
      estimatedDelivery: estimatedDelivery || '',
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

// Every order (MongoDB when connected, otherwise the in-memory copy)
async function loadAllOrders(): Promise<any[]> {
  // With MongoDB connected (production) the in-memory demo orders must never be returned,
  // not even when the database has no orders yet.
  if (isDbConnected()) {
    return (await Order.find().sort({ createdAt: -1 }).lean()) || [];
  }
  return memoryStore.getAllOrders();
}

// 2. GET /api/orders (all orders for admins; for customers only the orders the shared ownership
// rule in utils/orderAccess.ts allows: attached to their Customer ID, or added by Order ID)
router.get('/', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    if (isAdminUser(req.user)) {
      // Uploaded photos (data: URLs, often hundreds of KB each) are left out of the list so it
      // loads fast; the details/edit screens fetch the full order from GET /api/orders/:orderId.
      return res.json((await loadAllOrders()).map(forAdminList));
    }
    const account = await loadAccount(req.user);
    // Standard users (no Customer ID connected) have no access to orders
    if (!account || !account.customerId) return res.json([]);
    return res.json(filterOrdersForAccount(await loadAllOrders(), account).map(forCustomer));
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error retrieving orders.' });
  }
});

// GET /api/orders/mine - The signed-in customer's orders (same rule as GET /api/orders)
router.get('/mine', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const account = await loadAccount(req.user);
    if (!account || !account.customerId) return res.json([]);
    return res.json(filterOrdersForAccount(await loadAllOrders(), account).map(forCustomer));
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
    const admin = isAdminUser(req.user);

    let account = null;
    if (!admin) {
      account = await loadAccount(req.user);
      if (!account || !account.customerId) {
        const r = refusal('NOT_CUSTOMER');
        return res.status(r.status).json(r.body);
      }
    }

    const order = await findOrderByAnyId(rawId);

    if (admin) {
      if (!order) return res.status(404).json({ message: 'Order not found.' });
      return res.json(order);
    }

    if (!order || !customerCanViewOrder(order, account).ok) {
      const r = refusal('ORDER_NOT_LINKED');
      return res.status(r.status).json(r.body);
    }
    return res.json(forCustomer(order));
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error retrieving order.' });
  }
});

// 4. PUT /api/orders/:orderId (Update Order Details)
router.put('/:orderId', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const rawId = req.params.orderId.trim();
    const updates = { ...(req.body || {}) };

    // Fields the server owns: never overwritten from the edit form (writing _id or statusHistory
    // together with the $push below made MongoDB reject the whole update)
    for (const key of ['_id', 'id', '__v', 'orderId', 'createdAt', 'updatedAt', 'statusHistory']) {
      delete updates[key];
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

    if (
      updates.quantity !== undefined ||
      updates.productPrice !== undefined ||
      updates.sellingPriceUsd !== undefined ||
      updates.shippingWeightKg !== undefined ||
      updates.shippingFee !== undefined ||
      updates.sellShippingFeeUsd !== undefined ||
      updates.discountUsd !== undefined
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

    let finalUpdated: any = null;
    if (isDbConnected()) {
      try {
        const updateDoc: any = { $set: updates };
        if (updates.status) {
          const existingOrder = await Order.findOne(orderIdFilter(rawId)).select('status').lean();
          if (existingOrder && (existingOrder as any).status !== updates.status) {
            updateDoc.$push = {
              statusHistory: {
                status: updates.status,
                date: new Date(),
                note: `Status updated to ${updates.status}`
              }
            };
          }
        }
        finalUpdated = await Order.findOneAndUpdate(
          orderIdFilter(rawId),
          updateDoc,
          { new: true, runValidators: true }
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
      finalUpdated = memoryStore.updateOrder(rawId, updates);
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

    return res.json({
      message: 'Order updated successfully.',
      order: finalUpdated
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error updating order.' });
  }
});

// 5. PUT /api/orders/:orderId/status (Update Order Status)
router.put('/:orderId/status', adminOnly, async (req: AuthRequest, res: Response) => {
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

    let finalStatusOrder: any = null;
    if (isDbConnected()) {
      try {
        finalStatusOrder = await Order.findOneAndUpdate(
          orderIdFilter(rawId),
          {
            $set: { status },
            $push: { statusHistory: historyItem }
          },
          { new: true, runValidators: true }
        ).lean();
      } catch (e: any) {
        console.error('Order status update failed:', e?.message || e);
        return res.status(500).json({ message: 'The status could not be saved. Please try again.' });
      }
    } else {
      finalStatusOrder = memoryStore.updateOrderStatus(rawId, status, note);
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

    return res.json({
      message: `Order status updated to ${status}`,
      order: finalStatusOrder
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Server error updating status.' });
  }
});

// 6. DELETE /api/orders/:orderId (Delete Order)
router.delete('/:orderId', adminOnly, async (req: AuthRequest, res: Response) => {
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

export default router;
