import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { resolvePortalUser } from '../middleware/auth';
import { realtimeHub } from '../realtime';
import { loadAccount, isAdminUser, customerCanViewOrder, findOrderByAnyId, refusal } from '../utils/orderAccess';

const router = Router();
// Read at use time (index.ts refuses to start in production without a real JWT_SECRET)
const jwtSecret = () => process.env.JWT_SECRET || 'supersecretjwtkey';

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

    const order: any = await findOrderByAnyId(rawId);

    if (!order) {
      if (admin) return res.status(404).json({ message: 'Order not found. Please check your Order ID or Tracking Number.' });
      const r = refusal('ORDER_NOT_LINKED');
      return res.status(r.status).json(r.body);
    }

    if (!admin && !customerCanViewOrder(order, account).ok) {
      const r = refusal('ORDER_NOT_LINKED');
      return res.status(r.status).json(r.body);
    }

    // Return customer-safe public view (never includes customerNote, internalNote, notes, or cost price fields)
    const publicData = {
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
      updatedAt: order.updatedAt || order.createdAt || new Date().toISOString()
    };

    return res.json(publicData);
  } catch (err: any) {
    console.error('Tracking endpoint error:', err);
    return res.status(500).json({ message: 'Server error retrieving tracking info' });
  }
});

export default router;
