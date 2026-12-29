import { Router, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import Customer from '../models/Customer';
import Order from '../models/Order';
import { adminOnly, AuthRequest, requireAdminOrPermission } from '../middleware/auth';
import { memoryStore } from '../memoryStore';
import User from '../models/User';
import LinkRequest from '../models/LinkRequest';
import RetiredCustomerId from '../models/RetiredCustomerId';
import Invoice from '../models/Invoice';
import {
  broadcastInvoiceEvent,
  readLocalInvoices,
  syncCustomerAcrossInvoices,
  writeLocalInvoices,
} from './invoices';
import { hasAnyPermission, normalizeAdminStaffPermissions } from '../constants/adminStaffPermissions';
import { newCustomerIdCandidate, isDuplicateKeyError } from '../utils/customerId';
import { phoneKey } from '../utils/orderAccess';
import { formatCustomerWhatsAppPhone } from '../services/whatsappCloudService';
import {
  buildCustomerWelcomeWhatsAppMessage,
  getLinkedWhatsAppStatus,
  isLinkedWhatsAppConnected,
  sendTextMessageViaLinkedWhatsApp,
} from '../services/whatsappWebService';
import { decryptCustomerPassword, encryptCustomerPassword } from '../utils/passwordVault';
import { isFeatureOn, sendFeatureDisabled } from '../utils/featureFlags';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;
const inFlightCustomerWaSends = new Set<string>();
const recentCustomerWaSendAt = new Map<string, number>();
const CUSTOMER_WA_COOLDOWN_MS = 5000;

// Match a customer by Customer ID, or by database _id when the value is a valid ObjectId
// (a non-ObjectId string as _id makes MongoDB reject the whole query, so nothing was updated or deleted).
const customerIdFilter = (id: string) => {
  const clauses: any[] = [{ customerId: id }];
  if (mongoose.Types.ObjectId.isValid(id)) clauses.push({ _id: id });
  return { $or: clauses };
};

// The phone keys (last 10 digits) of a customer's phone and second phone
const customerPhoneKeys = (cust: any): string[] =>
  [phoneKey(cust?.phone), phoneKey(cust?.secondaryPhone)].filter(k => k.length >= 7);

// The orders of a customer: attached by Customer ID, plus orders not attached to any Customer ID
// whose phone matches the customer's phone or second phone (older orders were never attached).
export const ordersOfCustomer = (cust: any, orders: any[]): any[] => {
  const id = String(cust?.customerId || '').trim().toUpperCase();
  const keys = customerPhoneKeys(cust);
  return orders.filter(o => {
    const oid = String(o?.customerId || '').trim().toUpperCase();
    if (oid) return !!id && oid === id;
    return keys.length > 0 && keys.includes(phoneKey(o?.phone));
  });
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactCi = (value: string) => new RegExp(`^${escapeRegex(value)}$`, 'i');

// A Customer ID that is free: not used by any customer (database and memory) and never used
// by a deleted customer. The unique index on customerId still guards against a race (see POST).
async function generateUniqueCustomerId(name?: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = newCustomerIdCandidate(name);
    if (memoryStore.findCustomerById(candidate)) continue;
    if (isDbConnected()) {
      if (await Customer.exists({ customerId: exactCi(candidate) })) continue;
      if (await RetiredCustomerId.exists({ customerId: candidate })) continue;
    }
    return candidate;
  }
  throw new Error('Could not find a free Customer ID');
}

const normCustId = (v?: string) => String(v || '').trim().toUpperCase();

// Generates a readable 8-character password (e.g. OC7K4M9P) without confusing characters (0/O/1/I/l)
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generateCustomerPassword(): string {
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length];
  }
  return `OC${suffix}`;
}

async function findExistingCustomerUser(email?: string, customerId?: string): Promise<any | null> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCid = String(customerId || '').trim();
  const isStaffOrAdmin = (u: any) => ['admin', 'staff', 'member'].includes(String(u?.role || '').toLowerCase());

  if (isDbConnected()) {
    if (cleanEmail) {
      const byEmail: any = await User.findOne({ email: cleanEmail });
      if (byEmail && !isStaffOrAdmin(byEmail)) return byEmail;
    }
    if (cleanCid) {
      const byCid: any = await User.findOne({ customerId: exactCi(cleanCid) });
      if (byCid && !isStaffOrAdmin(byCid)) return byCid;
    }
    return null;
  }

  if (cleanEmail) {
    const byEmail = memoryStore.findUserByEmail(cleanEmail);
    if (byEmail && !isStaffOrAdmin(byEmail)) return byEmail;
  }
  if (cleanCid) {
    const byCid = memoryStore.findUserByCustomerId(cleanCid);
    if (byCid && !isStaffOrAdmin(byCid)) return byCid;
  }
  return null;
}

/**
 * Automatically creates or updates the customer's website login account (User)
 * so the password sent via WhatsApp actually works on /login.
 * Never touches existing admin/staff/member accounts.
 */
async function provisionCustomerLoginAccount(params: {
  customerId: string;
  name: string;
  phone: string;
  email?: string;
  plainPassword: string;
  createdBy?: string;
  forcePasswordUpdate?: boolean;
}): Promise<{ provisioned: boolean; email: string }> {
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  if (!cleanEmail || !params.plainPassword) {
    return { provisioned: false, email: cleanEmail };
  }

  try {
    const hashedPassword = await bcrypt.hash(params.plainPassword, 10);
    const savedPasswordEnc = encryptCustomerPassword(params.plainPassword);

    if (isDbConnected()) {
      const existingByEmail: any = await User.findOne({ email: cleanEmail });
      if (existingByEmail) {
        if (['admin', 'staff', 'member'].includes(String(existingByEmail.role || '').toLowerCase())) {
          return { provisioned: false, email: cleanEmail };
        }
        existingByEmail.name = params.name;
        existingByEmail.phone = params.phone;
        existingByEmail.isCustomer = true;
        existingByEmail.customerId = params.customerId;
        existingByEmail.role = 'customer';
        if (params.forcePasswordUpdate || !existingByEmail.password) {
          existingByEmail.password = hashedPassword;
          existingByEmail.savedPasswordEnc = savedPasswordEnc;
        }
        await existingByEmail.save();
        return { provisioned: true, email: cleanEmail };
      }

      const existingByCustId: any = params.customerId
        ? await User.findOne({ customerId: exactCi(params.customerId) })
        : null;
      if (existingByCustId && !['admin', 'staff', 'member'].includes(String(existingByCustId.role || '').toLowerCase())) {
        existingByCustId.name = params.name;
        existingByCustId.email = cleanEmail;
        existingByCustId.phone = params.phone;
        existingByCustId.isCustomer = true;
        existingByCustId.role = 'customer';
        if (params.forcePasswordUpdate || !existingByCustId.password) {
          existingByCustId.password = hashedPassword;
          existingByCustId.savedPasswordEnc = savedPasswordEnc;
        }
        await existingByCustId.save();
        return { provisioned: true, email: cleanEmail };
      }

      await new User({
        name: params.name,
        email: cleanEmail,
        password: hashedPassword,
        savedPasswordEnc,
        phone: params.phone,
        role: 'customer',
        isActive: true,
        createdBy: params.createdBy || 'admin',
        isCustomer: true,
        customerId: params.customerId,
      }).save();
      return { provisioned: true, email: cleanEmail };
    } else {
      const existing =
        memoryStore.findUserByEmail(cleanEmail) ||
        (params.customerId ? memoryStore.findUserByCustomerId(params.customerId) : null);
      if (existing) {
        if (['admin', 'staff', 'member'].includes(String(existing.role || '').toLowerCase())) {
          return { provisioned: false, email: cleanEmail };
        }
        memoryStore.updateUser(existing._id, {
          name: params.name,
          email: cleanEmail,
          phone: params.phone,
          isCustomer: true,
          customerId: params.customerId,
          role: 'customer',
          ...(params.forcePasswordUpdate || !existing.password
            ? { password: hashedPassword, savedPasswordEnc }
            : {}),
        });
        return { provisioned: true, email: cleanEmail };
      }

      memoryStore.addUser({
        name: params.name,
        email: cleanEmail,
        password: hashedPassword,
        savedPasswordEnc,
        phone: params.phone,
        role: 'customer',
        isActive: true,
        createdBy: params.createdBy || 'admin',
        isCustomer: true,
        customerId: params.customerId,
      });
      return { provisioned: true, email: cleanEmail };
    }
  } catch (err) {
    console.error('Failed to provision customer login account:', err);
    return { provisioned: false, email: cleanEmail };
  }
}

// 1. GET /api/customers - List all customers with aggregate order stats
router.get('/', requireAdminOrPermission('customers.view', 'customers.create', 'customers.edit', 'orders.create', 'orders.edit', 'invoices.create', 'invoices.edit'), async (req: AuthRequest, res: Response) => {
  try {
    // The database is the source of truth when connected; demo data only when it is offline
    let customersList: any[] = isDbConnected()
      ? await Customer.find().sort({ createdAt: -1 }).lean()
      : memoryStore.getAllCustomers();

    // Deduplicate by customerId / _id
    const seenCust = new Set<string>();
    customersList = customersList.filter(c => {
      const key = c.customerId || c._id;
      if (seenCust.has(key)) return false;
      seenCust.add(key);
      return true;
    });

    // Fetch order statistics
    const ordersList: any[] = isDbConnected()
      ? await Order.find().lean()
      : memoryStore.getAllOrders();

    // Orders attached to the customer's ID, plus unattached orders with the customer's phone
    // (never orders attached to another Customer ID). Canceled orders are counted as orders but
    // not in the total spent.
    const byCustomerId = new Map<string, any[]>();
    const byPhone = new Map<string, any[]>();
    for (const o of ordersList) {
      const key = normCustId(o.customerId);
      if (key) {
        if (!byCustomerId.has(key)) byCustomerId.set(key, []);
        byCustomerId.get(key)!.push(o);
      } else {
        const pk = phoneKey(o.phone);
        if (pk.length < 7) continue;
        if (!byPhone.has(pk)) byPhone.set(pk, []);
        byPhone.get(pk)!.push(o);
      }
    }
    const result = customersList.map(cust => {
      const attached = byCustomerId.get(normCustId(cust.customerId)) || [];
      const byPhoneOrders = new Set<any>();
      for (const k of customerPhoneKeys(cust)) for (const o of byPhone.get(k) || []) byPhoneOrders.add(o);
      const custOrders = [...attached, ...byPhoneOrders];
      const totalOrders = custOrders.length;
      const totalSpent = custOrders
        .filter(o => o.status !== 'Canceled')
        .reduce((sum, o) => sum + (Number(o.totalPrice) || 0), 0);

      return {
        ...cust,
        totalOrders,
        totalSpent
      };
    });

    res.json(result);
  } catch (err: any) {
    console.error('Error fetching customers:', err); res.status(500).json({ message: 'Error fetching customers' });
  }
});

// 1b. GET /api/customers/:id - Retrieve & validate a single customer by unique customerId or _id
router.get('/:id', requireAdminOrPermission('customers.view', 'customers.edit'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = decodeURIComponent(String(req.params.id || '')).trim();
    if (!rawId) {
      return res.status(400).json({ code: 'INVALID_CUSTOMER_ID', message: 'Customer ID is required.' });
    }

    let customer: any = null;
    if (isDbConnected()) {
      const escaped = rawId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const exactRegex = new RegExp(`^${escaped}$`, 'i');
      const orClauses: any[] = [{ customerId: exactRegex }];
      if (mongoose.Types.ObjectId.isValid(rawId)) {
        orClauses.push({ _id: rawId });
      }
      customer = await Customer.findOne({ $or: orClauses }).lean();
    } else {
      const all = memoryStore.getAllCustomers();
      const targetLower = rawId.toLowerCase();
      customer =
        all.find(
          (c: any) =>
            String(c.customerId || '').trim().toLowerCase() === targetLower ||
            String(c._id || '').trim().toLowerCase() === targetLower
        ) || null;
    }

    if (!customer) {
      return res.status(404).json({
        code: 'CUSTOMER_NOT_FOUND',
        message: `Customer "${rawId}" was not found or has been deleted.`,
      });
    }

    // Compute live order count and total spent using the same rule as GET /api/customers
    const ordersList: any[] = isDbConnected()
      ? await Order.find().lean()
      : memoryStore.getAllOrders();
    const custKey = normCustId(customer.customerId);
    const custPhones = customerPhoneKeys(customer);
    const custOrders = ordersList.filter((o: any) => {
      const oCustKey = normCustId(o.customerId);
      if (oCustKey) return oCustKey === custKey;
      const op = phoneKey(o.phone);
      return op.length >= 7 && custPhones.includes(op);
    });
    const totalOrders = custOrders.length;
    const totalSpent = custOrders
      .filter((o: any) => o.status !== 'Canceled')
      .reduce((sum: number, o: any) => sum + (Number(o.totalPrice) || 0), 0);

    return res.json({
      ...customer,
      totalOrders,
      totalSpent,
    });
  } catch (err: any) {
    console.error('Error fetching single customer:', err);
    return res.status(500).json({ message: 'Error fetching customer record.' });
  }
});

// 2. POST /api/customers - Create new customer
router.post('/', requireAdminOrPermission('customers.create'), async (req: AuthRequest, res: Response) => {
  try {
    const { name, phone, secondaryPhone, email, address, notes, accountPassword, password } = req.body;

    if (!name || !phone || !address) {
      return res.status(400).json({ message: 'Customer name, phone, and address are required' });
    }

    const rawPasswordInput = typeof accountPassword === 'string'
      ? accountPassword.trim()
      : typeof password === 'string'
        ? password.trim()
        : '';

    if (rawPasswordInput && rawPasswordInput.length < 6) {
      return res.status(400).json({ message: 'Customer password must be at least 6 characters (or leave blank to auto-generate).' });
    }

    // If this customer already signed up on the website with their own password, never replace it
    // unless the admin typed a new password. An earlier admin-issued password (readable copy) is reused.
    const existingSignedUpUser = email ? await findExistingCustomerUser(email, '') : null;
    const existingIssuedPassword = decryptCustomerPassword(existingSignedUpUser?.savedPasswordEnc);
    const userHasOwnPassword = Boolean(existingSignedUpUser?.password && !existingIssuedPassword);
    const keepExistingOwnPassword = Boolean(!rawPasswordInput && (existingIssuedPassword || userHasOwnPassword));
    const finalPassword = rawPasswordInput || existingIssuedPassword || (userHasOwnPassword ? '' : generateCustomerPassword());

    const cleanPhone = (phone || '').replace(/\D/g, '');
    const cleanSecondary = (secondaryPhone || '').replace(/\D/g, '');

    if (cleanPhone.length < 10) {
      return res.status(400).json({
        message: 'Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).'
      });
    }

    if (cleanSecondary && cleanSecondary.length < 10) {
      return res.status(400).json({
        message: 'Secondary phone number must be a full phone number (at least 10-11 digits).'
      });
    }

    if (cleanSecondary && cleanPhone && cleanPhone === cleanSecondary) {
      return res.status(400).json({ message: 'Primary and secondary phone numbers cannot be the same' });
    }

    const fields = {
      name,
      phone,
      secondaryPhone: secondaryPhone || '',
      email: email || '',
      address,
      notes: notes || '',
      accountPassword: finalPassword,
    };

    let customerId = '';
    let createdCustomer: any = null;
    if (isDbConnected()) {
      // Retry with a new ID when another save took the same one at the same moment (E11000).
      // Any other database error is reported as an error: never "saved" into the memory store only.
      for (let attempt = 0; attempt < 5 && !createdCustomer; attempt++) {
        customerId = await generateUniqueCustomerId(name);
        try {
          createdCustomer = await new Customer({ customerId, ...fields }).save();
        } catch (e: any) {
          if (isDuplicateKeyError(e)) continue;
          console.error('Customer save failed:', e);
          return res.status(500).json({ message: 'The customer could not be saved. Please try again.' });
        }
      }
      if (!createdCustomer) {
        return res.status(500).json({ message: 'The customer could not be saved (no free Customer ID). Please try again.' });
      }
      // Keep the memory copy in step (used by other routes as a cache)
      memoryStore.addCustomer({ customerId, ...fields });
    } else {
      // Local development without MongoDB only (production refuses API calls without the database)
      customerId = await generateUniqueCustomerId(name);
      createdCustomer = memoryStore.addCustomer({ customerId, ...fields });
    }

    // Automatically create/link the customer's website login account if an email is provided
    await provisionCustomerLoginAccount({
      customerId,
      name,
      phone,
      email: email || '',
      plainPassword: finalPassword,
      createdBy: req.user?.email || req.user?.id || 'admin',
      forcePasswordUpdate: !keepExistingOwnPassword,
    });

    res.status(201).json({
      message: 'Customer created successfully',
      customer: createdCustomer,
      customerId,
      accountPassword: finalPassword,
    });
  } catch (err: any) {
    console.error('Error creating customer:', err); res.status(500).json({ message: 'Error creating customer' });
  }
});

// 3. PUT /api/customers/:id - Update customer details
router.put('/:id', requireAdminOrPermission('customers.edit'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { name, phone, secondaryPhone, email, address, notes, accountPassword, password } = req.body;

    const rawPasswordInput = typeof accountPassword === 'string'
      ? accountPassword.trim()
      : typeof password === 'string'
        ? password.trim()
        : '';

    if (rawPasswordInput && rawPasswordInput.length < 6) {
      return res.status(400).json({
        message: 'Customer password must be at least 6 characters (or leave blank to keep the existing password).'
      });
    }

    const cleanPhone = (phone || '').replace(/\D/g, '');
    const cleanSecondary = (secondaryPhone || '').replace(/\D/g, '');

    if (cleanPhone.length < 10) {
      return res.status(400).json({
        message: 'Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).'
      });
    }

    if (cleanSecondary && cleanSecondary.length < 10) {
      return res.status(400).json({
        message: 'Secondary phone number must be a full phone number (at least 10-11 digits).'
      });
    }

    if (cleanSecondary && cleanPhone && cleanPhone === cleanSecondary) {
      return res.status(400).json({ message: 'Primary and secondary phone numbers cannot be the same' });
    }

    // Capture previous customer record BEFORE updating so we can propagate changes to all linked records
    let prevCust: any = null;
    if (isDbConnected()) {
      try {
        prevCust = await Customer.findOne(customerIdFilter(id)).lean();
      } catch {}
    } else {
      prevCust = memoryStore.findCustomerById(id);
    }

    const updateDoc: Record<string, any> = {
      name,
      phone,
      secondaryPhone: secondaryPhone || '',
      email,
      address,
      notes,
    };
    if (rawPasswordInput) {
      updateDoc.accountPassword = rawPasswordInput;
    }

    let updatedCust: any = null;
    try {
      updatedCust = await Customer.findOneAndUpdate(
        customerIdFilter(id),
        updateDoc,
        { new: true }
      ).lean();
    } catch (e: any) {
      // A database error must not be reported as "saved" or as "not found"
      if (isDbConnected()) {
        console.error('Customer update failed:', e);
        return res.status(500).json({ message: 'The customer could not be saved. Please try again.' });
      }
    }

    const memUpdated = memoryStore.updateCustomer(id, updateDoc);
    if (!isDbConnected()) updatedCust = memUpdated;

    if (!updatedCust) {
      return res.status(404).json({ message: 'Customer not found' });
    }

    // Sync website login account if password was updated or email was added
    const effectivePassword = rawPasswordInput || String(updatedCust.accountPassword || '').trim();
    if (effectivePassword && updatedCust.email) {
      await provisionCustomerLoginAccount({
        customerId: updatedCust.customerId,
        name: updatedCust.name,
        phone: updatedCust.phone,
        email: updatedCust.email,
        plainPassword: effectivePassword,
        createdBy: req.user?.email || req.user?.id || 'admin',
        forcePasswordUpdate: Boolean(rawPasswordInput),
      });
    }

    // Propagate updated customer information everywhere it appears:
    // 1. All Orders belonging to this customer (by Customer ID or matching previous phone/name when unattached)
    // 2. All Invoices belonging to this customer
    // 3. Linked User accounts & Link Requests
    const syncPayload = {
      customerId: updatedCust.customerId,
      name: updatedCust.name,
      phone: updatedCust.phone,
      email: updatedCust.email || '',
      address: updatedCust.address,
    };

    let updatedOrdersCount = 0;
    let updatedInvoicesCount = 0;

    // Switch: Admin -> Settings -> Website sections -> customerProfileSync.
    // Off: only the customer record changes (orders keep their own delivery contact, as before).
    if (!(await isFeatureOn('customerProfileSync'))) {
      let ordersWithOtherPhone = 0;
      try {
        const newKey = phoneKey(updatedCust.phone);
        const custOrders: any[] = isDbConnected()
          ? await Order.find({ customerId: updatedCust.customerId }).select('phone').lean()
          : memoryStore.getAllOrders().filter(o => (o.customerId || '') === updatedCust.customerId);
        ordersWithOtherPhone = custOrders.filter(o => phoneKey(o.phone) !== newKey).length;
      } catch (e) {}
      return res.json({ message: 'Customer updated successfully', customer: updatedCust, ordersWithOtherPhone });
    }

    try {
      const memOrdersSynced = memoryStore.syncCustomerToOrders(prevCust, syncPayload);
      memoryStore.syncCustomerToUsers(syncPayload);

      if (isDbConnected()) {
        const idSetLower = new Set(
          [updatedCust.customerId, prevCust?.customerId, prevCust?._id]
            .map((v) => String(v || '').trim().toLowerCase())
            .filter(Boolean)
        );
        const oldPhones = new Set(
          [phoneKey(prevCust?.phone), phoneKey(prevCust?.secondaryPhone), phoneKey(updatedCust.phone)]
            .filter((k) => k.length >= 7)
        );
        const allOrders = await Order.find({}, { _id: 1, customerId: 1, phone: 1, customerName: 1 }).lean();
        const matchingOrderIds = allOrders
          .filter((o: any) => {
            const oid = String(o?.customerId || '').trim().toLowerCase();
            if (oid) return idSetLower.has(oid);
            // Orders without a Customer ID are matched by phone only (never by name: different
            // people can share a name)
            const op = phoneKey(o?.phone);
            return op.length >= 7 && oldPhones.has(op);
          })
          .map((o: any) => o._id);

        if (matchingOrderIds.length > 0) {
          const orderRes = await Order.updateMany(
            { _id: { $in: matchingOrderIds } },
            {
              $set: {
                customerId: updatedCust.customerId,
                customerName: updatedCust.name,
                phone: updatedCust.phone,
                email: updatedCust.email || '',
                address: updatedCust.address,
              },
            }
          );
          updatedOrdersCount = orderRes.modifiedCount || matchingOrderIds.length;
        }

        // Sync linked User accounts (name & phone) and LinkRequests
        if (updatedCust.customerId) {
          await User.updateMany(
            { customerId: exactCi(updatedCust.customerId) },
            { $set: { name: updatedCust.name, phone: updatedCust.phone } }
          );
          await LinkRequest.updateMany(
            { requestedCustomerId: exactCi(updatedCust.customerId) },
            { $set: { name: updatedCust.name, phone: updatedCust.phone, email: updatedCust.email || '' } }
          );
        }
      } else {
        updatedOrdersCount = memOrdersSynced;
      }

      updatedInvoicesCount = await syncCustomerAcrossInvoices(prevCust, syncPayload);
    } catch (syncErr) {
      console.error('Error propagating customer updates to orders/invoices:', syncErr);
    }

    res.json({
      message: 'Customer updated successfully across profile, orders, and invoices',
      customer: updatedCust,
      updatedOrdersCount,
      updatedInvoicesCount,
      ordersWithOtherPhone: 0,
    });
  } catch (err: any) {
    console.error('Error updating customer:', err); res.status(500).json({ message: 'Error updating customer' });
  }
});

// 4. DELETE /api/customers/:id            -> delete (refused with 409 while orders are attached)
//    DELETE /api/customers/:id?mode=archive -> archive instead: the customer, its orders and the
//    accounts linked to it all stay; the customer is only marked as archived.
router.delete('/:id', requireAdminOrPermission('customers.delete'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const mode = String(req.query.mode || req.body?.mode || 'delete').toLowerCase();
    const adminName = req.user?.email || req.user?.id || 'admin';

    // Find the customer first: a missing customer is a real 404, not "deleted successfully"
    let customer: any = null;
    if (isDbConnected()) {
      customer = await Customer.findOne(customerIdFilter(id)).lean();
    } else {
      customer = memoryStore.findCustomerById(id);
    }
    if (!customer) {
      return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found. It may already have been deleted.' });
    }
    const custId = normCustId(customer.customerId);

    if (mode === 'archive') {
      const archivedAt = new Date();
      let updated: any = null;
      if (isDbConnected()) {
        updated = await Customer.findByIdAndUpdate(customer._id, { $set: { archived: true, archivedAt } }, { new: true }).lean();
      }
      const memUpdated = memoryStore.updateCustomer(customer.customerId, { archived: true, archivedAt: archivedAt.toISOString() } as any);
      if (!isDbConnected()) updated = memUpdated;
      if (!updated) return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.' });
      return res.json({ message: `Customer ${customer.customerId} archived. Orders and linked accounts are kept.`, customer: updated });
    }

    if (mode === 'unarchive') {
      let updated: any = null;
      if (isDbConnected()) {
        updated = await Customer.findByIdAndUpdate(customer._id, { $set: { archived: false }, $unset: { archivedAt: 1 } }, { new: true }).lean();
      }
      const memUpdated = memoryStore.updateCustomer(customer.customerId, { archived: false } as any);
      if (!isDbConnected()) updated = memUpdated;
      return res.json({ message: `Customer ${customer.customerId} is active again.`, customer: updated });
    }

    if (mode !== 'delete') {
      return res.status(400).json({ message: 'Unknown mode. Use delete or archive.' });
    }

    // Orders of this customer (attached to the Customer ID, or unattached with the customer's
    // phone): refuse, the admin can archive instead
    const candidateOrders: any[] = isDbConnected()
      ? await Order.find({
          $or: [
            { customerId: exactCi(custId) },
            { customerId: { $exists: false } },
            { customerId: null },
            { customerId: { $regex: /^\s*$/ } }
          ]
        }).select('customerId phone').lean()
      : memoryStore.getAllOrders();
    const orderCount = ordersOfCustomer(customer, candidateOrders).length;
    if (orderCount > 0) {
      return res.status(409).json({
        code: 'CUSTOMER_HAS_ORDERS',
        orderCount,
        message: `This customer has ${orderCount} order${orderCount === 1 ? '' : 's'} (by Customer ID or phone number), so it cannot be deleted. Archive the customer instead, or move the orders to another customer first.`
      });
    }

    let unlinkedAccounts = 0;
    if (isDbConnected()) {
      // Remember the ID so it is never given to a new customer
      try {
        await RetiredCustomerId.updateOne(
          { customerId: custId },
          { $setOnInsert: { customerId: custId, name: customer.name || '', deletedBy: adminName } },
          { upsert: true }
        );
      } catch (e: any) {
        if (!isDuplicateKeyError(e)) throw e;
      }
      const deleted = await Customer.deleteOne({ _id: customer._id });
      if (!deleted.deletedCount) {
        return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found. It may already have been deleted.' });
      }
      // Accounts linked to the deleted ID lose access to it (role "customer" goes back to "user")
      const linkedFilter = { customerId: exactCi(custId) };
      const r1 = await User.updateMany({ ...linkedFilter, role: 'customer' }, { $set: { isCustomer: false, customerId: '', role: 'user' } });
      const r2 = await User.updateMany(linkedFilter, { $set: { isCustomer: false, customerId: '' } });
      unlinkedAccounts = (r1.modifiedCount || 0) + (r2.modifiedCount || 0);
    }
    memoryStore.deleteCustomer(customer.customerId);

    res.json({
      message: `Customer ${customer.customerId} deleted.` + (unlinkedAccounts ? ` ${unlinkedAccounts} account${unlinkedAccounts === 1 ? ' was' : 's were'} disconnected from this Customer ID.` : ''),
      unlinkedAccounts
    });
  } catch (err: any) {
    console.error('Error deleting customer:', err);
    res.status(500).json({ message: 'The customer could not be deleted because of a server error. Nothing was changed. Please try again.' });
  }
});

// 5. POST /api/customers/:id/send-whatsapp - Send welcome & account details to customer via linked WhatsApp
router.post('/:id/send-whatsapp', adminOnly, async (req: AuthRequest, res: Response) => {
  // Switch: Admin -> Settings -> Website sections -> whatsappMessaging
  if (!(await isFeatureOn('whatsappMessaging'))) return sendFeatureDisabled(res, 'whatsappMessaging');
  const rawId = String(req.params.id || '').trim();
  if (!rawId) {
    return res.status(400).json({ message: 'Customer ID is required.' });
  }

  let customer: any = null;
  try {
    if (isDbConnected()) {
      customer = await Customer.findOne(customerIdFilter(rawId)).lean();
    } else {
      customer = memoryStore.findCustomerById(rawId);
    }
  } catch (err) {
    console.error('Error loading customer for WhatsApp welcome:', err);
    return res.status(500).json({ message: 'Could not load customer record.' });
  }

  if (!customer) {
    return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.' });
  }

  const lockKey = String(customer._id || customer.customerId || rawId);
  if (inFlightCustomerWaSends.has(lockKey)) {
    return res.status(409).json({
      code: 'SEND_IN_PROGRESS',
      message: `Account details are already being sent to ${customer.name} via WhatsApp. Please wait a moment.`,
    });
  }

  const lastSent = recentCustomerWaSendAt.get(lockKey);
  if (lastSent && Date.now() - lastSent < CUSTOMER_WA_COOLDOWN_MS) {
    const waitSec = Math.ceil((CUSTOMER_WA_COOLDOWN_MS - (Date.now() - lastSent)) / 1000);
    return res.status(429).json({
      code: 'DUPLICATE_PREVENTED',
      message: `Message was just sent to ${customer.name}. Please wait ${waitSec}s before sending again.`,
    });
  }

  const rawPhone = String(customer.phone || customer.secondaryPhone || '').trim();
  const phoneResult = formatCustomerWhatsAppPhone(rawPhone);
  if (!phoneResult.ok) {
    return res.status(400).json({
      code: 'INVALID_CUSTOMER_PHONE',
      message: phoneResult.message,
    });
  }

  if (!isLinkedWhatsAppConnected()) {
    const linkedStatus = getLinkedWhatsAppStatus();
    return res.status(503).json({
      code: 'WHATSAPP_NOT_CONNECTED',
      needsWhatsAppLink: true,
      message: `Your WhatsApp (${linkedStatus.defaultSenderPhone}) is not connected yet. Connect your WhatsApp number first to send customer details.`,
    });
  }

  inFlightCustomerWaSends.add(lockKey);
  try {
    // 1. Check if this customer already has a website User account with their own saved password
    const existingUser = await findExistingCustomerUser(customer.email, customer.customerId);
    const ownSavedPassword = decryptCustomerPassword(existingUser?.savedPasswordEnc);

    let accountPassword = '';
    let shouldForceUpdateHash = false;
    // The customer set their own password (only a hash exists): never replace it, never send it
    const userHasOwnPassword = Boolean(existingUser?.password && !ownSavedPassword);

    if (userHasOwnPassword) {
      accountPassword = '';
    } else if (ownSavedPassword) {
      // Customer already signed up (or set/reset) their own password -> ALWAYS send their own password
      accountPassword = ownSavedPassword;
      // Double-check that the stored bcrypt hash matches their own password; re-sync if ever mismatched
      const hashMatches = existingUser?.password
        ? await bcrypt.compare(ownSavedPassword, existingUser.password).catch(() => false)
        : false;
      shouldForceUpdateHash = !hashMatches;
    } else {
      // No own saved password yet -> use Customer.accountPassword or generate a readable one,
      // and ALWAYS sync it into User.password + User.savedPasswordEnc so /login works 100%.
      accountPassword = String(customer.accountPassword || '').trim() || generateCustomerPassword();
      shouldForceUpdateHash = true;
    }

    // Persist synced accountPassword on the Customer record
    if (!userHasOwnPassword && String(customer.accountPassword || '').trim() !== accountPassword) {
      const custKey = customer.customerId || String(customer._id || rawId);
      if (isDbConnected()) {
        await Customer.findOneAndUpdate(
          customerIdFilter(custKey),
          { $set: { accountPassword } }
        );
      }
      memoryStore.updateCustomer(custKey, { accountPassword });
    }

    // Guarantee the website login account exists and its bcrypt hash matches accountPassword
    if (customer.email && !userHasOwnPassword) {
      await provisionCustomerLoginAccount({
        customerId: customer.customerId,
        name: customer.name,
        phone: customer.phone || customer.secondaryPhone || '',
        email: customer.email,
        plainPassword: accountPassword,
        createdBy: req.user?.email || req.user?.id || 'admin',
        forcePasswordUpdate: shouldForceUpdateHash,
      });
    }

    const messageText = buildCustomerWelcomeWhatsAppMessage({
      name: customer.name,
      customerId: customer.customerId,
      phone: customer.phone || customer.secondaryPhone,
      email: customer.email,
      password: userHasOwnPassword
        ? 'ئەو وشەی نهێنییەی خۆتان دیاریتان کردووە (ئەگەر پێویستتان بوو دەتوانن لە وێبسایتەکە نوێی بکەنەوە)'
        : accountPassword,
    });

    const result = await sendTextMessageViaLinkedWhatsApp({
      recipientPhone: phoneResult.e164Digits,
      text: messageText,
    });

    if (!result.ok) {
      return res.status(result.code === 'RECIPIENT_NOT_ON_WHATSAPP' ? 400 : 502).json({
        code: result.code,
        needsWhatsAppLink: result.code === 'WHATSAPP_NOT_CONNECTED',
        message: result.message,
      });
    }

    recentCustomerWaSendAt.set(lockKey, Date.now());
    return res.json({
      ok: true,
      message: `Customer account details & password sent to ${customer.name} (+${phoneResult.e164Digits}) from ${result.senderPhone}.`,
      senderPhone: result.senderPhone,
      recipientPhone: phoneResult.e164Digits,
      whatsappMessageId: result.whatsappMessageId,
      accountPassword,
      sentMessageText: messageText,
    });
  } catch (err: any) {
    console.error('Unexpected error sending customer WhatsApp welcome:', err);
    return res.status(500).json({
      code: 'INTERNAL_ERROR',
      message: err?.message || 'Unexpected error while sending WhatsApp message.',
    });
  } finally {
    inFlightCustomerWaSends.delete(lockKey);
  }
});

// ─── Customer Management Center Endpoints ────────────────────────────────────

const customerBulkPaymentLocks = new Map<string, Promise<void>>();
async function withCustomerBulkPaymentLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = customerBulkPaymentLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => { release = resolve; });
  const chained = prev.then(() => next);
  customerBulkPaymentLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (customerBulkPaymentLocks.get(key) === chained) customerBulkPaymentLocks.delete(key);
  }
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function invoicesOfCustomer(cust: any, invoices: any[]): any[] {
  const cid = String(cust?.customerId || '').trim().toUpperCase();
  const keys = customerPhoneKeys(cust);
  return invoices.filter((inv) => {
    const icid = String(inv?.customerId || '').trim().toUpperCase();
    if (icid) return Boolean(cid) && icid === cid;
    return keys.length > 0 && keys.includes(phoneKey(inv?.customerPhone));
  });
}

function deriveInvoicePaymentStatus(inv: any): 'paid' | 'partial' | 'unpaid' {
  const netUsd = Math.max(0, r2((Number(inv?.subtotalUsd) || 0) - (Number(inv?.discountUsd) || 0)));
  const netIqd = Math.max(0, Math.round((Number(inv?.subtotalIqd) || 0) - (Number(inv?.discountIqd) || 0)));
  const paidUsd = Math.max(0, r2(Number(inv?.advancePaymentUsd) || 0));
  const paidIqd = Math.max(0, Math.round(Number(inv?.advancePaymentIqd) || 0));
  const remUsd = Math.max(0, r2(Number(inv?.remainingBalanceUsd ?? (netUsd - paidUsd))));
  const remIqd = Math.max(0, Math.round(Number(inv?.remainingBalanceIqd ?? (netIqd - paidIqd))));
  if ((netUsd > 0 && remUsd <= 0.01) || (netUsd === 0 && netIqd > 0 && remIqd <= 1)) return 'paid';
  if (paidUsd > 0.005 || paidIqd > 0) return 'partial';
  return 'unpaid';
}

// GET /api/customers/:id/profile-center - Centralized read view of a single customer's orders, invoices, payments & KPIs
router.get('/:id/profile-center', requireAdminOrPermission('customers.view', 'customers.edit'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    if (!rawId) return res.status(400).json({ message: 'Customer ID is required.' });

    const customer: any = isDbConnected()
      ? await Customer.findOne(customerIdFilter(rawId)).lean()
      : memoryStore.findCustomerById(rawId);
    if (!customer) return res.status(404).json({ message: 'Customer not found.' });

    const role = String(req.user?.role || '').toLowerCase();
    const isAdmin = role === 'admin';
    const perms = normalizeAdminStaffPermissions(req.user?.permissions);
    const canViewOrders = isAdmin || hasAnyPermission(perms, ['orders.view', 'orders.create', 'orders.edit', 'tracking.view']);
    const canViewInvoices = isAdmin || hasAnyPermission(perms, ['invoices.view', 'invoices.create', 'invoices.edit', 'invoices.export', 'payments.view', 'payments.record']);
    const canViewPayments = isAdmin || hasAnyPermission(perms, ['payments.view', 'payments.record', 'payments.refund']);

    const allOrders: any[] = canViewOrders
      ? (isDbConnected() ? await Order.find().sort({ createdAt: -1 }).lean() : memoryStore.getAllOrders())
      : [];
    const customerOrders = canViewOrders
      ? ordersOfCustomer(customer, allOrders).sort(
          (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        )
      : [];

    const allInvoices: any[] = canViewInvoices
      ? (isDbConnected() ? await Invoice.find().sort({ createdAt: -1 }).lean() : readLocalInvoices())
      : [];
    const customerInvoices = canViewInvoices
      ? invoicesOfCustomer(customer, allInvoices)
          .map((inv) => ({
            ...inv,
            netTotalUsd: Math.max(0, r2((Number(inv.subtotalUsd) || 0) - (Number(inv.discountUsd) || 0))),
            netTotalIqd: Math.max(0, Math.round((Number(inv.subtotalIqd) || 0) - (Number(inv.discountIqd) || 0))),
            paymentStatus: deriveInvoicePaymentStatus(inv),
          }))
          .sort((a, b) => {
            const da = new Date(a.invoiceDate || a.createdAt || 0).getTime();
            const db = new Date(b.invoiceDate || b.createdAt || 0).getTime();
            if (db !== da) return db - da;
            return String(b.invoiceId || '').localeCompare(String(a.invoiceId || ''));
          })
      : [];

    // Flatten existing payment records across this customer's invoices (NO duplicate payment DB!)
    const payments: any[] = [];
    if (canViewPayments) {
      for (const inv of customerInvoices) {
        for (const p of Array.isArray(inv.payments) ? inv.payments : []) {
          payments.push({
            paymentId: String(p.id || ''),
            invoiceDbId: String(inv._id || inv.invoiceId),
            invoiceId: String(inv.invoiceId || ''),
            paidAt: p.paidAt || inv.createdAt || '',
            amountUsd: r2(Number(p.amountUsd) || 0),
            amountIqd: Math.round(Number(p.amountIqd) || 0),
            exchangeRate: Number(p.exchangeRate || inv.exchangeRate || 1500),
            paymentType: p.paymentType || inv.paymentMode || 'partial',
            paymentMethod: p.paymentMethod || 'Manual',
            recordedBy: p.recordedBy || '',
            adminNote: p.adminNote || '',
          });
        }
      }
      payments.sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());
    }

    // Authoritative totals directly from existing invoice fields (USD and IQD kept strictly separate!)
    const totalInvoiceUsd = r2(customerInvoices.reduce((s, inv) => s + (Number(inv.netTotalUsd) || 0), 0));
    const totalInvoiceIqd = Math.round(customerInvoices.reduce((s, inv) => s + (Number(inv.netTotalIqd) || 0), 0));
    const totalPaidUsd = r2(customerInvoices.reduce((s, inv) => s + (Number(inv.advancePaymentUsd) || 0), 0));
    const totalPaidIqd = Math.round(customerInvoices.reduce((s, inv) => s + (Number(inv.advancePaymentIqd) || 0), 0));
    const outstandingUsd = r2(customerInvoices.reduce((s, inv) => s + Math.max(0, Number(inv.remainingBalanceUsd) || 0), 0));
    const outstandingIqd = Math.round(customerInvoices.reduce((s, inv) => s + Math.max(0, Number(inv.remainingBalanceIqd) || 0), 0));

    const arrivedOrders = customerOrders.filter((o) => String(o.status || '') === 'Arrived').length;
    const inTransitOrders = customerOrders.filter((o) => {
      const st = String(o.status || '');
      return st === 'Received in Warehouse' || st === 'Dispatched from Warehouse';
    }).length;

    const { accountPassword: _hidden, ...safeCust } = customer;

    return res.json({
      customer: {
        ...safeCust,
        accountPassword: safeCust.savedPasswordEnc ? decryptCustomerPassword(safeCust.savedPasswordEnc) : undefined,
      },
      permissions: {
        canViewOrders,
        canViewInvoices,
        canViewPayments,
        canRecordPayments: isAdmin || hasAnyPermission(perms, ['payments.record']),
        canCreateOrders: isAdmin || hasAnyPermission(perms, ['orders.create']),
        canCreateInvoices: isAdmin || hasAnyPermission(perms, ['invoices.create']),
        canEditCustomers: isAdmin || hasAnyPermission(perms, ['customers.edit']),
      },
      summary: {
        totalOrders: customerOrders.length,
        totalInvoices: customerInvoices.length,
        totalInvoiceUsd,
        totalInvoiceIqd,
        totalPaidUsd,
        totalPaidIqd,
        outstandingUsd,
        outstandingIqd,
        arrivedOrders,
        inTransitOrders,
      },
      orders: customerOrders,
      invoices: customerInvoices,
      payments,
    });
  } catch (err: any) {
    console.error('Error loading customer profile center:', err);
    return res.status(500).json({ message: 'Failed to load customer profile center.' });
  }
});

// POST /api/customers/:id/bulk-payment - Atomic bulk payment across multiple invoices belonging to the SAME customer
router.post('/:id/bulk-payment', requireAdminOrPermission('payments.record'), async (req: AuthRequest, res: Response) => {
  const rawId = String(req.params.id || '').trim();
  const actorName = String(req.user?.name || req.user?.email || 'Admin');

  try {
    const result = await withCustomerBulkPaymentLock(rawId.toUpperCase(), async () => {
      const customer: any = isDbConnected()
        ? await Customer.findOne(customerIdFilter(rawId)).lean()
        : memoryStore.findCustomerById(rawId);
      if (!customer) return { statusCode: 404, error: 'Customer not found.' };

      const allocationsRaw = Array.isArray(req.body?.allocations) ? req.body.allocations : [];
      if (allocationsRaw.length === 0) {
        return { statusCode: 400, error: 'Please select at least one invoice allocation.' };
      }

      const clientRequestId = String(req.body?.clientRequestId || '').trim();
      const defaultMethod = String(req.body?.paymentMethod || 'Manual').trim().slice(0, 60);
      const defaultNote = String(req.body?.adminNote || '').trim().slice(0, 400);
      const paidAtRaw = String(req.body?.paidAt || '').trim();
      const paidAtIso = paidAtRaw && !isNaN(new Date(paidAtRaw).getTime())
        ? new Date(paidAtRaw).toISOString()
        : new Date().toISOString();

      const seenInvIds = new Set<string>();
      for (const a of allocationsRaw) {
        const key = String(a?.invoiceId || '').trim();
        if (!key) return { statusCode: 400, error: 'Every allocation requires an invoiceId.' };
        if (seenInvIds.has(key)) return { statusCode: 400, error: `Duplicate invoice ${key} in bulk payment request.` };
        seenInvIds.add(key);
      }

      const reqHash = clientRequestId
        ? crypto.createHash('sha256').update(`${customer.customerId}|${clientRequestId}`).digest('hex').slice(0, 10)
        : '';

      const allInvoices: any[] = isDbConnected()
        ? await Invoice.find({ invoiceId: { $in: [...seenInvIds] } }).lean()
        : readLocalInvoices();

      const customerKeys = customerPhoneKeys(customer);
      const canonicalCustId = normCustId(customer.customerId);

      // Phase 1: Pre-validate ALL allocations before writing a single record (atomic guarantee)
      const prepared: Array<{
        existing: any;
        paymentId: string;
        duplicate: boolean;
        newEntry: any;
        updateFields: any;
      }> = [];

      for (const alloc of allocationsRaw) {
        const invKey = String(alloc.invoiceId).trim();
        const existing = allInvoices.find(
          (i) => String(i.invoiceId) === invKey || String(i._id) === invKey
        );
        if (!existing) {
          return { statusCode: 404, error: `Invoice #${invKey} not found.` };
        }

        // Strict customer ownership validation
        const invCid = normCustId(existing.customerId);
        const belongsToCustomer = invCid
          ? Boolean(canonicalCustId) && invCid === canonicalCustId
          : customerKeys.length > 0 && customerKeys.includes(phoneKey(existing.customerPhone));
        if (!belongsToCustomer) {
          return { statusCode: 403, error: `Invoice #${existing.invoiceId} does not belong to customer ${customer.name}.` };
        }

        const paymentId = reqHash
          ? `bpay_${reqHash}_${String(existing.invoiceId)}`
          : `pay_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

        const currentPayments = Array.isArray(existing.payments) ? existing.payments : [];
        if (reqHash && currentPayments.some((p: any) => String(p.id) === paymentId)) {
          prepared.push({ existing, paymentId, duplicate: true, newEntry: null, updateFields: null });
          continue;
        }

        const rate = Number(existing.exchangeRate) >= 1 ? Number(existing.exchangeRate) : 1500;
        const subtotalUsd = Number(existing.subtotalUsd) || 0;
        const subtotalIqd = Number(existing.subtotalIqd) || 0;
        const discountUsd = Number(existing.discountUsd) || 0;
        const discountIqd = Number(existing.discountIqd) || 0;
        const curPaidUsd = r2(currentPayments.reduce((s: number, p: any) => s + (Number(p.amountUsd) || 0), 0));
        const curPaidIqd = Math.round(currentPayments.reduce((s: number, p: any) => s + (Number(p.amountIqd) || 0), 0));
        const remUsd = Math.max(0, r2(subtotalUsd - discountUsd - curPaidUsd));
        const remIqd = Math.max(0, Math.round(subtotalIqd - discountIqd - curPaidIqd));

        let addUsd = alloc.amountUsd !== undefined && alloc.amountUsd !== '' ? Number(alloc.amountUsd) : 0;
        let addIqd = alloc.amountIqd !== undefined && alloc.amountIqd !== '' ? Number(alloc.amountIqd) : 0;
        if (!Number.isFinite(addUsd) || addUsd < 0 || !Number.isFinite(addIqd) || addIqd < 0) {
          return { statusCode: 400, error: `Invalid payment amount for Invoice #${existing.invoiceId}.` };
        }
        if (addUsd > 0 && addIqd === 0) addIqd = Math.round(addUsd * rate);
        else if (addIqd > 0 && addUsd === 0) addUsd = r2(addIqd / rate);
        else {
          addUsd = r2(addUsd);
          addIqd = Math.round(addIqd);
        }

        if (addUsd <= 0 && addIqd <= 0) {
          return { statusCode: 400, error: `Payment amount for Invoice #${existing.invoiceId} must be greater than zero.` };
        }
        if (addUsd > remUsd + 0.01) {
          return {
            statusCode: 400,
            error: `Overpayment blocked on Invoice #${existing.invoiceId}: $${addUsd.toFixed(2)} exceeds remaining $${remUsd.toFixed(2)}.`,
          };
        }
        if (addIqd > remIqd + Math.max(50, Math.round(rate * 0.05))) {
          return {
            statusCode: 400,
            error: `Overpayment blocked on Invoice #${existing.invoiceId}: ${addIqd.toLocaleString()} IQD exceeds remaining ${remIqd.toLocaleString()} IQD.`,
          };
        }

        const nextPaidUsd = Math.min(r2(subtotalUsd - discountUsd), r2(curPaidUsd + addUsd));
        const nextPaidIqd = Math.min(Math.round(subtotalIqd - discountIqd), Math.round(curPaidIqd + addIqd));
        const nextRemUsd = Math.max(0, r2(subtotalUsd - discountUsd - nextPaidUsd));
        const nextRemIqd = Math.max(0, Math.round(subtotalIqd - discountIqd - nextPaidIqd));
        const isFullSettlement = nextRemUsd <= 0.01 && nextRemIqd <= 5;

        const newEntry = {
          id: paymentId,
          paymentType: isFullSettlement ? 'full' : 'partial',
          amountUsd: addUsd,
          amountIqd: addIqd,
          exchangeRate: rate,
          paidAt: paidAtIso,
          paymentMethod: String(alloc.paymentMethod || defaultMethod || 'Manual').slice(0, 60),
          recordedBy: actorName,
          adminNote: String(alloc.adminNote ?? defaultNote).slice(0, 400),
        };

        const nextPayments = [...currentPayments, newEntry];
        const updateFields = {
          paymentMode: isFullSettlement ? 'full' : 'partial',
          payments: nextPayments,
          advancePaymentUsd: nextPaidUsd,
          advancePaymentIqd: nextPaidIqd,
          remainingBalanceUsd: nextRemUsd,
          remainingBalanceIqd: nextRemIqd,
        };

        prepared.push({ existing, paymentId, duplicate: false, newEntry, updateFields });
      }

      const toApply = prepared.filter((p) => !p.duplicate);
      if (toApply.length === 0) {
        return {
          statusCode: 200,
          duplicate: true,
          message: 'This bulk payment was already recorded.',
          updatedInvoices: [],
          totalAppliedUsd: 0,
          totalAppliedIqd: 0,
        };
      }

      // Phase 2: Commit atomically
      const updatedInvoices: any[] = [];
      if (isDbConnected()) {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            for (const item of toApply) {
              const doc = await Invoice.findByIdAndUpdate(
                item.existing._id,
                { $set: item.updateFields },
                { new: true, runValidators: true, session }
              ).lean();
              if (doc) updatedInvoices.push(doc);
            }
          });
        } finally {
          await session.endSession();
        }
      } else {
        const list = readLocalInvoices();
        const backup = JSON.parse(JSON.stringify(list));
        try {
          const nextList = [...list];
          const now = new Date().toISOString();
          for (const item of toApply) {
            const idx = nextList.findIndex(
              (i) => String(i._id) === String(item.existing._id) || String(i.invoiceId) === String(item.existing.invoiceId)
            );
            if (idx === -1) throw new Error(`Invoice #${item.existing.invoiceId} vanished during commit.`);
            const upd = { ...nextList[idx], ...item.updateFields, updatedAt: now };
            nextList[idx] = upd;
            updatedInvoices.push(upd);
          }
          writeLocalInvoices(nextList);
        } catch (err) {
          writeLocalInvoices(backup);
          throw err;
        }
      }

      for (const upd of updatedInvoices) {
        broadcastInvoiceEvent('INVOICE_UPDATED', upd?.invoiceId);
      }

      return {
        statusCode: 200,
        duplicate: false,
        message: `Bulk payment recorded across ${updatedInvoices.length} invoice${updatedInvoices.length === 1 ? '' : 's'}.`,
        updatedInvoices,
        totalAppliedUsd: r2(toApply.reduce((s, x) => s + x.newEntry.amountUsd, 0)),
        totalAppliedIqd: Math.round(toApply.reduce((s, x) => s + x.newEntry.amountIqd, 0)),
      };
    });

    if ('error' in result && result.error) {
      return res.status(result.statusCode).json({ message: result.error });
    }
    return res.status(result.statusCode).json(result);
  } catch (err: any) {
    console.error('Error recording bulk payment:', err);
    return res.status(500).json({ message: 'Failed to record bulk payment: ' + (err?.message || 'Unknown error') });
  }
});

export default router;
