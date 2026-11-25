import mongoose from 'mongoose';
import User from '../models/User';
import Order from '../models/Order';
import { memoryStore } from '../memoryStore';
import { RESERVED_ADMIN_EMAILS } from '../middleware/auth';

// ONE ownership rule for every customer-facing order route
// (GET /api/orders, GET /api/orders/mine, GET /api/orders/:orderId, GET /api/tracking/:orderId).
//
// A customer may see an order when:
//   (a) the order's Customer ID is not empty and equals the Customer ID on the customer's account
//       record (read from the database, never only from the token, so a stale token after linking
//       or unlinking cannot grant or block access), OR
//   (b) the order is in the account's claimedOrders AND still matches the account's phone or email
//       (accountOwnsOrder), AND the order is not attached to a different Customer ID.
// The account must be a verified customer (Customer ID connected); standard users see nothing.
// Admins see everything.

const isDbConnected = () => mongoose.connection.readyState === 1;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Find an order by Order ID or tracking number (any case), or by its database _id
export async function findOrderByAnyId(rawId: string): Promise<any> {
  let order: any = null;
  if (isDbConnected()) {
    try {
      const exact = new RegExp(`^${escapeRegex(rawId)}$`, 'i');
      const orClauses: any[] = [{ orderId: exact }, { trackingNumber: exact }];
      if (mongoose.Types.ObjectId.isValid(rawId)) orClauses.push({ _id: rawId });
      order = await Order.findOne({ $or: orClauses }).lean();
    } catch (e) {}
  }
  if (order) return order;
  // The in-memory demo store is only a stand-in while MongoDB is offline. With MongoDB connected
  // (production), demo orders must never be reachable.
  if (isDbConnected()) return null;
  return memoryStore.findOrder(rawId) || null;
}

// Arabic-Indic (٠-٩) and Persian (۰-۹) digits are common in Iraq; treat them as 0-9
const toAsciiDigits = (value: string) =>
  value
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0));

// Last 10 digits, so 0770..., 964770..., +964 770... and ٠٧٧٠... compare equal
export const phoneKey = (phone?: string) => toAsciiDigits(String(phone || '')).replace(/\D/g, '').slice(-10);

export const normId = (value?: string) => String(value || '').trim().toUpperCase();
const normEmail = (value?: string) => String(value || '').trim().toLowerCase();

// Same admin test as the adminOnly middleware
export const isAdminUser = (user?: { id?: string; role?: string; email?: string } | null) => {
  if (!user) return false;
  const role = (user.role || '').toLowerCase();
  const email = normEmail(user.email);
  return role === 'admin' || user.id === 'admin_1' || RESERVED_ADMIN_EMAILS.includes(email);
};

export interface Account {
  inDb: boolean;
  id: string;
  email: string;
  phone: string;
  customerId: string; // verified Customer ID from the account record, '' when not connected
  claimedOrders: string[];
}

// The signed-in account as stored on the server: the User document when MongoDB is connected,
// the in-memory copy when it is offline (or for accounts that only exist in memory).
export async function loadAccount(user?: { id?: string; email?: string } | null): Promise<Account | null> {
  const id = String(user?.id || '');
  const email = normEmail(user?.email);

  if (isDbConnected() && mongoose.Types.ObjectId.isValid(id)) {
    const dbUser: any = await User.findById(id).lean();
    if (!dbUser) return null;
    return {
      inDb: true,
      id,
      email: normEmail(dbUser.email),
      phone: dbUser.phone || '',
      customerId: normId(dbUser.customerId),
      claimedOrders: dbUser.claimedOrders || []
    };
  }

  const memUser = email ? memoryStore.findUserByEmail(email) : null;
  if (!memUser) return null;
  return {
    inDb: false,
    id,
    email: normEmail(memUser.email),
    phone: memUser.phone || '',
    customerId: normId(memUser.customerId),
    claimedOrders: memUser.claimedOrders || []
  };
}

// An order matches an account when its phone (last 10 digits) or its email matches the account
export const accountOwnsOrder = (order: any, account: Account) => {
  const accountPhone = phoneKey(account.phone);
  const orderEmail = normEmail(order?.email);
  return (
    (accountPhone.length >= 7 && phoneKey(order?.phone) === accountPhone) ||
    (!!account.email && orderEmail === account.email)
  );
};

const hasClaimed = (order: any, account: Account) => {
  const id = normId(order?.orderId);
  return !!id && account.claimedOrders.some(c => normId(c) === id);
};

export type AccessResult =
  | { ok: true }
  | { ok: false; code: 'NOT_CUSTOMER' | 'ORDER_NOT_LINKED' };

// The single rule. `account` must come from loadAccount (the stored record).
export const customerCanViewOrder = (order: any, account: Account | null): AccessResult => {
  if (!account || !account.customerId) return { ok: false, code: 'NOT_CUSTOMER' };
  const orderCustomerId = normId(order?.customerId);

  // (a) attached to this customer by Order Center
  if (orderCustomerId && orderCustomerId === account.customerId) return { ok: true };

  // (b) added with "Add order by Order ID" and still matching the account's phone or email,
  // unless Order Center attached it to a different customer
  if (!orderCustomerId && hasClaimed(order, account) && accountOwnsOrder(order, account)) return { ok: true };

  return { ok: false, code: 'ORDER_NOT_LINKED' };
};

export const filterOrdersForAccount = (orders: any[], account: Account | null) =>
  orders.filter(o => customerCanViewOrder(o, account).ok);

// Customer-facing refusal messages (the website translates them by `code`)
export const ACCESS_MESSAGES = {
  SIGN_IN_REQUIRED: 'Please sign in to track your order. Order tracking is only available to registered customers.',
  NOT_CUSTOMER:
    'Your account is not connected to a Customer ID yet. Open My Account and connect the Customer ID you received from Order Center to view your orders.',
  ORDER_NOT_LINKED:
    'We could not find this order in your account. If it is your order, open My Account and add it with "Add order by Order ID" (it must be an order placed with this account\'s phone number or email), or contact Order Center to attach it to your Customer ID.'
} as const;

export type AccessCode = keyof typeof ACCESS_MESSAGES;

// Not-linked and not-found answer the same, so the routes cannot be used to find out which Order IDs exist
export const refusal = (code: AccessCode) => ({
  status: code === 'SIGN_IN_REQUIRED' ? 401 : code === 'NOT_CUSTOMER' ? 403 : 404,
  body: { code, message: ACCESS_MESSAGES[code] }
});
