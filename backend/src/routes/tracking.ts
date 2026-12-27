import { Router } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { resolvePortalUser } from '../middleware/auth';
import { realtimeHub } from '../realtime';
import {
  loadAccount,
  isAdminUser,
  customerCanViewOrder,
  findOrderByAnyId,
  refusal,
  normId,
  phoneKey,
  Account,
} from '../utils/orderAccess';
import { findInvoiceByInvoiceId } from './invoices';
import Order from '../models/Order';
import { memoryStore } from '../memoryStore';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;
// Read at use time (index.ts refuses to start in production without a real JWT_SECRET)
const jwtSecret = () => process.env.JWT_SECRET || 'supersecretjwtkey';

// Return customer-safe public view (never includes customerNote, internalNote, notes, or cost price fields)
const toPublicTrackingData = (order: any) => ({
  orderId: order.orderId,
  customerId: order.customerId,
  customerName: order.customerName,
  productName: order.productName,
  productImage: order.productImage,
  quantity: order.quantity,
  currency: order.currency,
  totalPrice: order.totalPrice,
  totalPriceIqd: order.totalPriceIqd,
  discountUsd: order.discountUsd || 0,
  discountIqd: order.discountIqd || 0,
  originCountry: order.originCountry,
  destinationCountry: order.destinationCountry,
  shippingMethod: order.shippingMethod,
  trackingNumber: order.trackingNumber,
  estimatedDelivery: order.estimatedDelivery,
  approximateDeliveryDate: order.approximateDeliveryDate,
  status: order.status,
  statusHistory: order.statusHistory || [],
  createdAt: order.createdAt || (Array.isArray(order.statusHistory) && order.statusHistory[0]?.date) || undefined,
  updatedAt: order.updatedAt || order.createdAt || new Date().toISOString(),
});

const invoiceBelongsToAccount = (invoice: any, account: Account | null): boolean => {
  if (!account || !account.customerId) return false;
  const invCustId = normId(invoice?.customerId);
  if (invCustId) return invCustId === account.customerId;
  const acctPhone = phoneKey(account.phone);
  return acctPhone.length >= 7 && phoneKey(invoice?.customerPhone) === acctPhone;
};

async function resolveOrdersForInvoice(invoice: any): Promise<any[]> {
  const items: any[] = Array.isArray(invoice?.items) ? invoice.items : [];
  const seenKeys = new Set<string>();
  const resolved: any[] = [];

  const pushUnique = (ord: any) => {
    if (!ord) return;
    const key = String(ord.orderId || ord._id || '').trim().toLowerCase();
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    resolved.push(ord);
  };

  // 1. Primary: orders explicitly linked via item.sourceOrderId (preserving invoice item order)
  for (const item of items) {
    const srcId = String(item?.sourceOrderId || '').trim();
    if (!srcId) continue;
    const found = await findOrderByAnyId(srcId);
    if (found) pushUnique(found);
  }

  // 2. Legacy fallback: for older invoices whose non-manual items have no sourceOrderId
  const unlinkedNames = items
    .filter((it) => !String(it?.sourceOrderId || '').trim() && !it?.isManualPricing)
    .map((it) => String(it?.productName || '').trim().toLowerCase())
    .filter(Boolean);

  if (unlinkedNames.length > 0) {
    const invCustId = normId(invoice?.customerId);
    const invPhone = phoneKey(invoice?.customerPhone);
    const invName = String(invoice?.customerName || '').trim().toLowerCase();

    let candidateOrders: any[] = [];
    if (isDbConnected()) {
      const orClauses: any[] = [];
      if (invCustId) orClauses.push({ customerId: new RegExp(`^${invCustId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
      if (invName) orClauses.push({ customerName: new RegExp(`^${invName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
      if (orClauses.length > 0) {
        candidateOrders = await Order.find({ $or: orClauses }).lean();
      }
    } else {
      candidateOrders = memoryStore.getAllOrders().filter((o) => {
        if (invCustId && normId(o.customerId) === invCustId) return true;
        if (invPhone.length >= 7 && phoneKey(o.phone) === invPhone) return true;
        if (invName && String(o.customerName || '').trim().toLowerCase() === invName) return true;
        return false;
      });
    }

    for (const pName of unlinkedNames) {
      const match = candidateOrders.find((o) => {
        const key = String(o.orderId || o._id || '').trim().toLowerCase();
        if (seenKeys.has(key)) return false;
        const orderMainName = String(o.productName || '').trim().toLowerCase();
        if (orderMainName === pName) return true;
        if (Array.isArray(o.items)) {
          return o.items.some((sub: any) => String(sub?.productName || '').trim().toLowerCase() === pName);
        }
        return false;
      });
      if (match) pushUnique(match);
    }
  }

  return resolved;
}

// GET /api/tracking/events (Real-time SSE event stream for live tracking updates)
router.get('/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'X-Accel-Buffering': 'no'
  });

  const clientId = realtimeHub.addClient(res);

  req.on('close', () => {
    realtimeHub.removeClient(clientId);
  });
});

// GET /api/tracking/:orderId (Scoped: customers can ONLY see their own orders; users cannot see any orders)
router.get('/:orderId', async (req, res) => {
  try {
    const rawId = req.params.orderId.trim();

    // 1. Authenticate user from Bearer token
    const authHeader = req.header('Authorization');
    let currentUser: any = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const token = authHeader.split(' ')[1];
        currentUser = jwt.verify(token, jwtSecret());
        // Members-portal accounts: live role (null when removed or deactivated)
        currentUser = await resolvePortalUser(currentUser);
      } catch (e) {
        currentUser = null;
      }
    }

    // Require sign-in to track orders
    if (!currentUser) {
      const r = refusal('SIGN_IN_REQUIRED');
      return res.status(r.status).json(r.body);
    }

    // One ownership rule for every route (utils/orderAccess.ts). The Customer ID is read from the
    // stored account, not from the token, so a token issued before linking still works.
    const admin = isAdminUser(currentUser);
    let account = null;
    if (!admin) {
      account = await loadAccount(currentUser);
      if (!account || !account.customerId) {
        const r = refusal('NOT_CUSTOMER');
        return res.status(r.status).json(r.body);
      }
    }

    // 1. Direct lookup by Order ID or Tracking Number (preserves existing behavior)
    const order: any = await findOrderByAnyId(rawId);

    if (order) {
      if (!admin && !customerCanViewOrder(order, account).ok) {
        const r = refusal('ORDER_NOT_LINKED');
        return res.status(r.status).json(r.body);
      }
      return res.json(toPublicTrackingData(order));
    }

    // 2. Fallback lookup by Invoice ID (e.g. 261201 or #261201)
    const invoice: any = await findInvoiceByInvoiceId(rawId);
    if (invoice) {
      const ownsInvoice = admin || invoiceBelongsToAccount(invoice, account);
      const linkedOrders = await resolveOrdersForInvoice(invoice);
      // Non-admins only ever see orders the shared ownership rule allows (the legacy product-name
      // fallback can match orders of other customers with the same name)
      const authorizedOrders = admin
        ? linkedOrders
        : linkedOrders.filter((ord) => customerCanViewOrder(ord, account).ok);

      if (authorizedOrders.length > 0) {
        const shipments = authorizedOrders.map(toPublicTrackingData);
        return res.json({
          ...shipments[0],
          matchedBy: 'invoice',
          invoiceId: String(invoice.invoiceId || '').replace(/^#+/, ''),
          shipments,
        });
      }

      if (ownsInvoice) {
        const displayInvId = String(invoice.invoiceId || rawId).replace(/^#+/, '');
        return res.status(404).json({
          code: 'INVOICE_NO_SHIPMENTS',
          invoiceId: displayInvId,
          message: `Invoice #${displayInvId} does not have any linked shipments to track yet.`,
        });
      }
    }

    if (admin) {
      return res.status(404).json({
        message: 'Order or invoice not found. Please check your Order ID, Tracking Number, or Invoice ID.',
      });
    }
    const r = refusal('ORDER_NOT_LINKED');
    return res.status(r.status).json(r.body);
  } catch (err: any) {
    console.error('Tracking endpoint error:', err);
    return res.status(500).json({ message: 'Server error retrieving tracking info' });
  }
});

export default router;
