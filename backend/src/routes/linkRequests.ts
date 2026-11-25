import { Router, Response } from 'express';
import mongoose from 'mongoose';
import LinkRequest from '../models/LinkRequest';
import User from '../models/User';
import Customer from '../models/Customer';
import { adminOnly, authMiddleware, AuthRequest } from '../middleware/auth';
import { RateLimiter, getClientIp, sendTooManyRequests } from '../middleware/rateLimit';
import { isFeatureOn, FLAGS } from '../utils/featureFlags';
import { phoneKey } from '../utils/orderAccess';

// Customer ID link requests (switch: featureFlags.customerLinkApproval, default ON).
// A signed-in user asks to connect a Customer ID; an admin approves (the account gets the
// Customer ID, exactly as the old direct link did) or rejects it. The phone / email match with the
// customer record is shown to the admin as a signal only.

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactCi = (value: string) => new RegExp(`^${escapeRegex(value)}$`, 'i');
const normEmail = (v?: string) => String(v || '').trim().toLowerCase();

// New requests: 5 per account per day, 20 per IP per hour (one pending at a time on top of that)
const requestsByUser = new RateLimiter(5, 24 * 60 * 60 * 1000);
const requestsByIp = new RateLimiter(20, 60 * 60 * 1000);

// Rejected requests stay visible to the customer for 30 days
const SHOW_DECIDED_MS = 30 * 24 * 60 * 60 * 1000;

export const linkApprovalEnabled = async () => isDbConnected() && (await isFeatureOn(FLAGS.customerLinkApproval, true));

// What the customer may see of their own request (no match signals, no admin names)
const publicRequest = (r: any) => r ? {
  id: String(r._id),
  requestedCustomerId: r.requestedCustomerId,
  status: r.status,
  createdAt: r.createdAt,
  decidedAt: r.decidedAt || null,
  note: r.status === 'rejected' ? (r.note || '') : ''
} : null;

const matchSignals = (account: any, customer: any) => {
  if (!account || !customer) return { phoneMatches: false, emailMatches: false };
  const accountPhone = phoneKey(account.phone);
  const customerPhones = [customer.phone, customer.secondaryPhone].map(phoneKey).filter(p => p.length >= 7);
  const accountEmail = normEmail(account.email);
  const customerEmail = normEmail(customer.email);
  return {
    phoneMatches: accountPhone.length >= 7 && customerPhones.includes(accountPhone),
    emailMatches: !!accountEmail && !!customerEmail && accountEmail === customerEmail
  };
};

// Called by POST /api/auth/link-customer while the switch is ON (non-admin accounts, database connected).
// Known and unknown Customer IDs get the same answer, so this cannot be used to find out which IDs exist.
export async function createLinkRequest(req: any, res: Response, decoded: any, cleanCustomerId: string) {
  const userId = String(decoded.id || '');
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ message: 'Please sign in again.' });
  }
  const account: any = await User.findById(userId).lean();
  if (!account) return res.status(404).json({ message: 'Account not found. Please sign in again.' });

  if (account.customerId && String(account.customerId).toUpperCase() === cleanCustomerId) {
    return res.status(400).json({ code: 'LINK_ALREADY_CONNECTED', message: 'This Customer ID is already connected to your account.' });
  }

  const existing = await LinkRequest.findOne({ userId, status: 'pending' }).lean();
  if (existing) {
    return res.status(409).json({
      code: 'LINK_REQUEST_PENDING',
      message: 'You already have a request waiting for Order Center. Cancel it first if you want to send a different Customer ID.',
      request: publicRequest(existing)
    });
  }

  const ip = getClientIp(req);
  const retry = Math.max(requestsByUser.retryAfterMs(userId), requestsByIp.retryAfterMs(ip));
  if (retry > 0) return sendTooManyRequests(res, retry, 'Customer ID request');

  let customer: any = null;
  try {
    customer = await Customer.findOne({ customerId: exactCi(cleanCustomerId) }).lean();
  } catch (e) {}
  const signals = matchSignals(account, customer);

  let created: any;
  try {
    created = await new LinkRequest({
      userId,
      email: account.email || '',
      name: account.name || '',
      phone: account.phone || '',
      requestedCustomerId: customer?.customerId || cleanCustomerId,
      phoneMatches: signals.phoneMatches,
      emailMatches: signals.emailMatches,
      status: 'pending'
    }).save();
  } catch (e: any) {
    if (e?.code === 11000) {
      const pending = await LinkRequest.findOne({ userId, status: 'pending' }).lean();
      return res.status(409).json({
        code: 'LINK_REQUEST_PENDING',
        message: 'You already have a request waiting for Order Center.',
        request: publicRequest(pending)
      });
    }
    throw e;
  }
  requestsByUser.hit(userId);
  requestsByIp.hit(ip);

  return res.status(202).json({
    code: 'LINK_REQUEST_SENT',
    message: 'Request sent. Order Center will confirm it soon.',
    request: publicRequest(created)
  });
}

// ─── Customer: own request ─────────────────────────────────────────────

// GET /api/link-requests/mine - the newest pending request, or the newest decision of the last 30 days
router.get('/mine', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const enabled = await linkApprovalEnabled();
    if (!enabled) return res.json({ enabled: false, request: null });
    const userId = String(req.user?.id || '');
    if (!mongoose.Types.ObjectId.isValid(userId)) return res.json({ enabled, request: null });
    const latest: any = await LinkRequest.findOne({ userId, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).lean();
    if (!latest) return res.json({ enabled, request: null });
    if (latest.status !== 'pending') {
      const decidedAt = latest.decidedAt ? new Date(latest.decidedAt).getTime() : 0;
      if (Date.now() - decidedAt > SHOW_DECIDED_MS) return res.json({ enabled, request: null });
    }
    return res.json({ enabled, request: publicRequest(latest) });
  } catch (err) {
    console.error('Link request (mine) error:', err);
    return res.status(500).json({ message: 'Could not load your Customer ID request.' });
  }
});

// DELETE /api/link-requests/mine - cancel the own pending request
router.delete('/mine', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    if (!(await linkApprovalEnabled())) {
      return res.status(403).json({ code: 'FEATURE_OFF', message: 'Customer ID requests are not available right now.' });
    }
    const userId = String(req.user?.id || '');
    const updated = await LinkRequest.findOneAndUpdate(
      { userId, status: 'pending' },
      { $set: { status: 'cancelled', decidedAt: new Date(), decidedBy: 'customer' } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ code: 'LINK_REQUEST_NONE', message: 'You have no request waiting.' });
    return res.json({ message: 'Your request was cancelled.' });
  } catch (err) {
    console.error('Link request cancel error:', err);
    return res.status(500).json({ message: 'Could not cancel your request. Please try again.' });
  }
});

// ─── Admin ─────────────────────────────────────────────────────────────
// Admin routes keep working while the switch is OFF, so requests that are still open can be handled.

const requireDb = (res: Response) => {
  if (isDbConnected()) return true;
  res.status(503).json({ message: 'Link requests need the database. Please try again in a moment.' });
  return false;
};

// GET /api/link-requests/count - pending requests for the sidebar badge
router.get('/count', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const enabled = await linkApprovalEnabled();
    const pending = isDbConnected() ? await LinkRequest.countDocuments({ status: 'pending' }) : 0;
    return res.json({ enabled, pending });
  } catch (err) {
    console.error('Link request count error:', err);
    return res.status(500).json({ message: 'Could not count link requests.' });
  }
});

// GET /api/link-requests?status=pending|approved|rejected|all
router.get('/', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireDb(res)) return;
    const status = String(req.query.status || 'pending');
    const filter: any = status === 'all' ? { status: { $ne: 'cancelled' } } : { status };
    const list: any[] = await LinkRequest.find(filter).sort({ createdAt: status === 'pending' ? 1 : -1 }).limit(200).lean();

    const userIds = Array.from(new Set(list.map(r => r.userId).filter(id => mongoose.Types.ObjectId.isValid(id))));
    const users: any[] = userIds.length ? await User.find({ _id: { $in: userIds } }).select('name email phone customerId role').lean() : [];
    const usersById = new Map(users.map(u => [String(u._id), u]));

    const custIds = Array.from(new Set(list.map(r => String(r.requestedCustomerId || '').toUpperCase()).filter(Boolean)));
    const customers: any[] = custIds.length
      ? await Customer.find({ customerId: { $in: custIds.map(exactCi) } }).select('customerId name phone secondaryPhone email archived').lean()
      : [];
    const custById = new Map(customers.map(c => [String(c.customerId).toUpperCase(), c]));

    const enabled = await linkApprovalEnabled();
    res.json({
      enabled,
      requests: list.map(r => {
        const user = usersById.get(r.userId) || null;
        const customer = custById.get(String(r.requestedCustomerId).toUpperCase()) || null;
        // Live signals (the account phone may have changed since the request was sent)
        const live = matchSignals(user || r, customer);
        return {
          id: String(r._id),
          status: r.status,
          createdAt: r.createdAt,
          decidedAt: r.decidedAt || null,
          decidedBy: r.decidedBy || '',
          note: r.note || '',
          requestedCustomerId: r.requestedCustomerId,
          user: {
            id: r.userId,
            name: user?.name || r.name,
            email: user?.email || r.email,
            phone: user?.phone || r.phone,
            currentCustomerId: user?.customerId || '',
            exists: !!user
          },
          customer: customer ? {
            customerId: customer.customerId,
            name: customer.name,
            phone: customer.phone,
            secondaryPhone: customer.secondaryPhone || '',
            email: customer.email || '',
            archived: !!customer.archived
          } : null,
          phoneMatches: live.phoneMatches,
          emailMatches: live.emailMatches
        };
      })
    });
  } catch (err) {
    console.error('Link request list error:', err);
    return res.status(500).json({ message: 'Could not load link requests.' });
  }
});

const cleanNote = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 500) : '');

// POST /api/link-requests/:id/approve - connect the Customer ID to the account
router.post('/:id/approve', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireDb(res)) return;
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(404).json({ message: 'Request not found.' });
    const request: any = await LinkRequest.findById(id).lean();
    if (!request) return res.status(404).json({ message: 'Request not found.' });
    if (request.status !== 'pending') {
      return res.status(409).json({ code: 'LINK_REQUEST_DECIDED', message: `This request was already ${request.status}.` });
    }

    const customer: any = await Customer.findOne({ customerId: exactCi(request.requestedCustomerId) }).lean();
    if (!customer) {
      return res.status(400).json({ code: 'CUSTOMER_NOT_FOUND', message: `There is no customer with the ID ${request.requestedCustomerId}. Reject the request, or create the customer first.` });
    }
    const user: any = mongoose.Types.ObjectId.isValid(request.userId) ? await User.findById(request.userId).lean() : null;
    if (!user) return res.status(404).json({ code: 'USER_NOT_FOUND', message: 'The account that sent this request no longer exists. Reject the request.' });

    const decidedBy = req.user?.email || req.user?.id || 'admin';
    // Claim the request first, so two admins (or approve + reject) cannot both decide it
    const claimed = await LinkRequest.findOneAndUpdate(
      { _id: id, status: 'pending' },
      { $set: { status: 'approved', decidedAt: new Date(), decidedBy, note: cleanNote(req.body?.note) } },
      { new: true }
    ).lean();
    if (!claimed) return res.status(409).json({ code: 'LINK_REQUEST_DECIDED', message: 'This request was already decided.' });

    try {
      // The same fields the direct link (POST /api/auth/link-customer) sets
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            isCustomer: true,
            customerId: customer.customerId,
            role: user.role === 'admin' ? 'admin' : 'customer',
            // Only fill in a missing phone; never replace the account's own number
            ...(customer.phone && !user.phone ? { phone: customer.phone } : {})
          }
        }
      );
    } catch (e) {
      await LinkRequest.updateOne({ _id: id, status: 'approved' }, { $set: { status: 'pending' }, $unset: { decidedAt: 1, decidedBy: 1 } });
      throw e;
    }

    return res.json({ message: `Approved: ${user.email} is now connected to ${customer.customerId}.` });
  } catch (err) {
    console.error('Link request approve error:', err);
    return res.status(500).json({ message: 'The request could not be approved because of a server error. Nothing was changed.' });
  }
});

// POST /api/link-requests/:id/reject - optional note is shown to the customer
router.post('/:id/reject', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireDb(res)) return;
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(404).json({ message: 'Request not found.' });
    const decidedBy = req.user?.email || req.user?.id || 'admin';
    const updated = await LinkRequest.findOneAndUpdate(
      { _id: id, status: 'pending' },
      { $set: { status: 'rejected', decidedAt: new Date(), decidedBy, note: cleanNote(req.body?.note) } },
      { new: true }
    ).lean();
    if (!updated) {
      const exists = await LinkRequest.exists({ _id: id });
      return exists
        ? res.status(409).json({ code: 'LINK_REQUEST_DECIDED', message: 'This request was already decided.' })
        : res.status(404).json({ message: 'Request not found.' });
    }
    return res.json({ message: 'Request rejected.' });
  } catch (err) {
    console.error('Link request reject error:', err);
    return res.status(500).json({ message: 'The request could not be rejected because of a server error.' });
  }
});

export default router;
